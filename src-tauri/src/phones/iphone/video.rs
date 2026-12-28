//! RTP arrives on an unreliable tunnel. Only hand complete, ordered access units to WebCodecs.
use base64::{Engine, engine::general_purpose::STANDARD};
use hyper::body::Bytes;
use idevice::core_device::{HevcDepacketizer, RtpPacket};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    time::{Duration, Instant},
};

const MAX_FRAME: usize = 8 * 1024 * 1024;
const MAX_PENDING: usize = 64;
const GAP: Duration = Duration::from_millis(50);

struct Packet {
    timestamp: u32,
    end: bool,
    payload: Vec<u8>,
}

#[derive(Default)]
pub struct Receiver {
    pending: HashMap<u16, Packet>,
    next: Option<u16>,
    stalled: Option<Instant>,
    depacketizer: HevcDepacketizer,
    timestamp: Option<u32>,
    bytes: usize,
    parameters: [Vec<u8>; 3],
    pub missing: bool,
    pub lost: u32,
}

pub struct Picture {
    pub timestamp: u32,
    pub data: Bytes,
    pub config: Option<Value>,
}

impl Receiver {
    pub fn push(&mut self, pkt: RtpPacket<'_>) -> Vec<Picture> {
        let seq = pkt.sequence_number;
        let next = *self.next.get_or_insert(seq);
        if seq.wrapping_sub(next) >= 0x8000 || pkt.payload.len() > 65535 {
            return vec![];
        }
        self.pending.entry(seq).or_insert_with(|| Packet {
            timestamp: pkt.timestamp,
            end: pkt.marker,
            payload: pkt.payload.to_vec(),
        });
        self.drain()
    }

    pub fn drain(&mut self) -> Vec<Picture> {
        let mut frames = Vec::new();
        while let Some(next) = self.next {
            if self.pending.is_empty() {
                self.stalled = None;
                break;
            }
            if let Some(packet) = self.pending.remove(&next) {
                self.stalled = None;
                self.next = Some(next.wrapping_add(1));
                if self.timestamp != Some(packet.timestamp) {
                    if let Some(frame) = self.finish() {
                        frames.push(frame);
                    }
                    self.timestamp = Some(packet.timestamp);
                }
                self.bytes += packet.payload.len();
                if self.bytes > MAX_FRAME {
                    self.discard();
                    continue;
                }
                self.depacketizer
                    .push(next, packet.timestamp, &packet.payload);
                if packet.end
                    && let Some(frame) = self.finish()
                {
                    frames.push(frame);
                }
                continue;
            }
            if self.pending.len() < MAX_PENDING
                && self.stalled.get_or_insert_with(Instant::now).elapsed() < GAP
            {
                break;
            }
            // Sequence zero immediately follows 65535. Numeric minimum here would skip valid packets.
            let distance = self
                .pending
                .keys()
                .map(|s| s.wrapping_sub(next))
                .min()
                .unwrap();
            self.lost = self.lost.saturating_add(u32::from(distance));
            self.discard();
            self.next = Some(next.wrapping_add(distance));
        }
        frames
    }

    fn discard(&mut self) {
        self.depacketizer = HevcDepacketizer::new();
        self.bytes = 0;
        self.timestamp = None;
        self.missing = true;
    }

    fn finish(&mut self) -> Option<Picture> {
        let timestamp = self.timestamp.take()?;
        self.bytes = 0;
        let data = std::mem::take(&mut self.depacketizer).take_output();
        if data.is_empty() || data.len() > MAX_FRAME {
            return None;
        }
        let mut sample = Vec::with_capacity(data.len());
        let mut key = false;
        let mut picture = false;
        let mut pos = 4;
        while pos < data.len() {
            let end = data[pos..]
                .windows(4)
                .position(|w| w == [0, 0, 0, 1])
                .map_or(data.len(), |n| pos + n);
            let nal = &data[pos..end];
            pos = end + 4;
            if nal.len() < 2 {
                continue;
            }
            let kind = (nal[0] >> 1) & 63;
            if (32..=34).contains(&kind) {
                if nal.len() <= u16::MAX as usize {
                    self.parameters[(kind - 32) as usize] = nal.to_vec();
                }
                continue;
            }
            if kind <= 31 {
                picture = true;
            }
            key |= (16..=23).contains(&kind);
            sample.extend_from_slice(&(nal.len() as u32).to_be_bytes());
            sample.extend_from_slice(nal);
        }
        if !picture || (self.missing && !key) {
            return None;
        }
        let config = if key {
            let cfg = configuration(&self.parameters)?;
            self.missing = false;
            Some(cfg)
        } else {
            None
        };
        Some(Picture {
            timestamp,
            data: message(if key { 0 } else { 1 }, &sample),
            config,
        })
    }
}

pub fn message(kind: u8, payload: &[u8]) -> Bytes {
    let mut out = Vec::with_capacity(5 + payload.len());
    out.extend_from_slice(&((payload.len() + 1) as u32).to_be_bytes());
    out.push(kind);
    out.extend_from_slice(payload);
    out.into()
}

// ISO/IEC 14496-15 HEVCDecoderConfigurationRecord. The SPS carries the profile, compatibility
// flags, constraints and level. Parameter arrays retain their original escaped representation.
fn configuration(sets: &[Vec<u8>; 3]) -> Option<Value> {
    if sets.iter().any(Vec::is_empty) {
        return None;
    }
    let mut header = Vec::with_capacity(13);
    let mut zeros = 0;
    for &byte in sets[1].get(2..)? {
        if zeros >= 2 && byte == 3 {
            zeros = 0;
            continue;
        }
        zeros = if byte == 0 { zeros + 1 } else { 0 };
        header.push(byte);
        if header.len() == 13 {
            break;
        }
    }
    if header.len() != 13 {
        return None;
    }
    let mut description = vec![1];
    description.extend_from_slice(&header[1..13]);
    let profile = header[1] & 31;
    let depth = if profile == 2 { 2 } else { 0 };
    let layers = ((header[0] >> 1) & 7) + 1;
    description.extend_from_slice(&[
        0xf0,
        0,
        0xfc,
        0xfd,
        0xf8 | depth,
        0xf8 | depth,
        0,
        0,
        (layers << 3) | ((header[0] & 1) << 2) | 3,
        3,
    ]);
    for (index, nal) in sets.iter().enumerate() {
        description.extend_from_slice(&[0x80 | (32 + index as u8), 0, 1]);
        description.extend_from_slice(&(nal.len() as u16).to_be_bytes());
        description.extend_from_slice(nal);
    }
    let compatibility = u32::from_be_bytes(header[2..6].try_into().ok()?).reverse_bits();
    let tier = if header[1] & 32 == 0 { 'L' } else { 'H' };
    let mut codec = format!("hvc1.{profile}.{compatibility:X}.{tier}{}", header[12]);
    let constraints = &header[6..12];
    if let Some(last) = constraints.iter().rposition(|b| *b != 0) {
        for b in &constraints[..=last] {
            codec.push_str(&format!(".{b:02X}"));
        }
    }
    Some(json!({"codec":codec,"description":STANDARD.encode(description)}))
}
