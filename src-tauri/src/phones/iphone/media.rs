use super::{
    Result,
    server::Feed,
    transport::{DISPLAY, LOST, Tunnel},
    video::Receiver,
};
use idevice::{ReadWrite, core_device::*, tcp::handle::UdpSocketHandle};
use serde_json::{Value, json};
use std::{
    process::Stdio,
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::{
    process::Command,
    time::{Instant, MissedTickBehavior, interval, timeout},
};
use uuid::Uuid;

const BUSY: &str =
    "This iPhone is already sharing its screen. Stop the other viewer and try again.";
const OPEN: &str = "Couldn’t start screen sharing. Unlock the iPhone and check Developer Mode.";
const NAME: &str = "OneMinute Build";

#[derive(Clone, Copy)]
pub struct Screen {
    id: i64,
    size: Option<(u64, u64)>,
}
impl Screen {
    pub async fn query(udid: &str) -> Self {
        // The encoded picture may include padding. Prefer the actual LCD bounds when Xcode knows this device.
        let mut screen = Self { id: 1, size: None };
        let task = Command::new("/usr/bin/xcrun")
            .args([
                "devicectl",
                "device",
                "info",
                "displays",
                "--device",
                udid,
                "--timeout",
                "5",
                "--json-output",
                "-",
            ])
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .output();
        let result = timeout(Duration::from_secs(6), task).await;
        if let Ok(Ok(out)) = result
            && out.status.success()
            && let Ok(data) = serde_json::from_slice::<Value>(&out.stdout)
            && let Some(d) = data["result"]["displays"]
                .as_array()
                .and_then(|ds| ds.iter().find(|d| d["primary"] == true))
        {
            screen.id = d["displayId"].as_i64().unwrap_or(1);
            screen.size = d["nativeSize"][0]
                .as_u64()
                .zip(d["nativeSize"][1].as_u64())
                .filter(|&(w, h)| w > 0 && h > 0);
        }
        screen
    }
}

fn field<'a>(value: &'a plist::Value, key: &str) -> Option<&'a plist::Value> {
    value.as_dictionary()?.get(key)
}
fn config(v: &plist::Value) -> Option<&plist::Value> {
    field(field(v, "connection")?, "streamConfig")
}
fn number(v: &plist::Value, name: &str) -> Option<u64> {
    field(v, name)?.as_unsigned_integer()
}
fn sessions(status: &plist::Value) -> Option<&[plist::Value]> {
    field(status, "sessions")?.as_array().map(Vec::as_slice)
}

// A cable pull can strand the stream on the phone. Only recover a session this
// process actually started for the same device, never a different viewer.
#[derive(Clone, PartialEq)]
struct StreamId {
    device: String,
    receiver: u32,
    port: u16,
    source: u32,
}
impl StreamId {
    fn matches(&self, v: &plist::Value) -> bool {
        config(v).is_some_and(|c| {
            number(c, "RemoteSSRC") == Some(self.receiver.into())
                && number(c, "DestPort") == Some(self.port.into())
                && (self.source == 0 || number(c, "LocalSSRC") == Some(self.source.into()))
        })
    }
    fn owns_only_stream(&self, device: &str, status: &plist::Value) -> bool {
        self.device == device
            && self.source != 0
            && matches!(sessions(status),Some([s]) if self.matches(s))
    }
}
#[derive(Default, Clone)]
pub struct RecentStream(Arc<Mutex<Option<StreamId>>>);

pub struct Media {
    device: String,
    recent: RecentStream,
    service: DisplayServiceClient<Box<dyn ReadWrite>>,
    udp: UdpSocketHandle,
    screen: Screen,
    our_ssrc: u32,
    port: u16,
    source: u32,
    payload: u8,
}

impl Media {
    pub async fn open(
        t: &mut Tunnel,
        screen: Screen,
        device: &str,
        recent: RecentStream,
    ) -> Result<Self> {
        let mut service = super::boxed(
            t.rsd
                .connect::<DisplayServiceClient<Box<dyn ReadWrite>>>(&mut t.adapter),
        )
        .await
        .map_err(|_| OPEN)?;
        service.get_media_support_info().await.map_err(|_| OPEN)?;
        let mut status = service
            .get_media_stream_server_status()
            .await
            .map_err(|_| OPEN)?;
        let stranded = recent
            .0
            .lock()
            .unwrap()
            .as_ref()
            .is_some_and(|id| id.owns_only_stream(device, &status));
        if stranded {
            service.stop_media_stream().await.map_err(|_| OPEN)?;
            status = service
                .get_media_stream_server_status()
                .await
                .map_err(|_| OPEN)?;
        }
        if field(&status, "running").and_then(|r| r.as_boolean()) != Some(false)
            || !sessions(&status).is_some_and(<[_]>::is_empty)
        {
            return Err(BUSY.into());
        }
        let udp = t.adapter.bind_udp(0).await.map_err(|_| OPEN)?;
        let our_ssrc = Uuid::new_v4().as_u128() as u32;
        Ok(Self {
            device: device.to_owned(),
            recent,
            service,
            udp,
            screen,
            our_ssrc,
            port: 0,
            source: 0,
            payload: 100,
        })
    }

    pub async fn start(&mut self, t: &Tunnel) -> Result<()> {
        // iOS 27 supports video-only negotiation. Do not request a microphone or system audio.
        let session = Uuid::new_v4();
        let info = CallInfoBlob {
            call_id: 0,
            client_version: 1,
            device_type: "Mac17,7".into(),
            framework_version: "2205.3.1".into(),
            os_version: "25F71".into(),
            device_name: None,
            audio_device_uid: None,
        };
        let offer =
            build_screen_video_offer(&session.to_string().to_uppercase(), &info, self.our_ssrc)
                .map_err(|_| OPEN)?;
        let params = build_start_video_parameters(
            &t.adapter.host_ip().to_string(),
            self.udp.local_port(),
            &t.adapter.peer_ip().to_string(),
            50001,
            offer,
            140,
            self.screen.id,
            session,
        );
        let answer = self
            .service
            .start_media_stream(params)
            .await
            .map_err(|_| OPEN)?;
        let c = config(&answer).ok_or(OPEN)?;
        self.source = number(c, "LocalSSRC").ok_or(OPEN)? as u32;
        *self.recent.0.lock().unwrap() = Some(self.id());
        self.port = number(c, "SourcePort").ok_or(OPEN)? as u16;
        self.payload = number(c, "TxPayloadType").unwrap_or(100) as u8;
        if self.screen.size.is_none() {
            self.screen.size = number(c, "CustomWidth")
                .zip(number(c, "CustomHeight"))
                .filter(|&(w, h)| w > 0 && h > 0);
        }
        Ok(())
    }

    fn id(&self) -> StreamId {
        StreamId {
            device: self.device.clone(),
            receiver: self.our_ssrc,
            port: self.udp.local_port(),
            source: self.source,
        }
    }

    pub async fn stop(&mut self, t: &mut Tunnel) -> Result<()> {
        // A cancelled start can leave a reply pending on the original socket, so use a fresh channel.
        let mut service = super::boxed(
            t.rsd
                .connect::<DisplayServiceClient<Box<dyn ReadWrite>>>(&mut t.adapter),
        )
        .await
        .map_err(|_| LOST)?;
        let status = service
            .get_media_stream_server_status()
            .await
            .map_err(|_| LOST)?;
        let Some(active) = sessions(&status) else {
            return Ok(());
        };
        let stream_id = self.id();
        let Some(ours) = active.iter().find(|s| stream_id.matches(s)) else {
            return Ok(());
        };
        let Some(id) = config(ours).and_then(|c| number(c, "StreamInputID")) else {
            return Err(LOST.into());
        };
        // Use an unsigned XPC identifier. Plist conversion serialises small integers as signed.
        use idevice::xpc::{Dictionary, XPCObject};
        let stream = t
            .adapter
            .connect(t.rsd.services[DISPLAY].port)
            .await
            .map_err(|_| LOST)?;
        let mut client = CoreDeviceServiceClient::new(stream)
            .await
            .map_err(|_| LOST)?;
        let mut input = Dictionary::new();
        input.insert("stopAll".into(), XPCObject::Bool(false));
        input.insert(
            "identifiers".into(),
            XPCObject::Array(vec![XPCObject::UInt64(id)]),
        );
        let _ = client
            .invoke("com.apple.coredevice.feature.stopmediastream", Some(input))
            .await;
        let check = service
            .get_media_stream_server_status()
            .await
            .map_err(|_| LOST)?;
        // Some releases ignore a scoped stop for stream zero. Never issue a global stop
        // unless a fresh status shows exactly one stream with our negotiated fingerprint.
        if let Some([only]) = sessions(&check)
            && stream_id.matches(only)
        {
            service.stop_media_stream().await.map_err(|_| LOST)?;
        }
        let final_status = service
            .get_media_stream_server_status()
            .await
            .map_err(|_| LOST)?;
        if sessions(&final_status).is_some_and(|list| list.iter().any(|s| stream_id.matches(s))) {
            return Err(BUSY.into());
        }
        let mut last = self.recent.0.lock().unwrap();
        if last.as_ref() == Some(&stream_id) {
            *last = None;
        }
        Ok(())
    }

    async fn send(&self, data: Vec<u8>) -> Result<()> {
        self.udp
            .send_to(self.port, data)
            .await
            .map_err(|_| LOST.into())
    }

    pub async fn receive(&self, feed: &Feed) -> Result<()> {
        let mut video = Receiver::default();
        let mut tick = interval(Duration::from_millis(50));
        tick.set_missed_tick_behavior(MissedTickBehavior::Skip);
        let started = Instant::now();
        let mut last = started;
        let mut highest = None::<u32>;
        let mut base = 0u16;
        let mut frames = 0u16;
        let mut report = None;
        let mut ticks = 0u8;
        let mut fir = 0u8;
        let mut refresh = true;
        let mut last_request = None::<Instant>;
        loop {
            let pictures = tokio::select! {
                _=feed.refresh.notified()=>{refresh=true;continue}
                datagram=self.udp.recv()=>{
                    let d=datagram.map_err(|_|LOST)?;
                    if is_rtcp(&d.data){
                        if let Some(sr)=SenderReport::parse_first(&d.data) && sr.ssrc==self.source{
                            report=Some((sr.ntp_middle,Instant::now()));
                            last=Instant::now();
                        }
                        continue
                    }
                    let Some(p)=RtpPacket::parse(&d.data) else{continue};
                    if p.ssrc!=self.source || p.payload_type!=self.payload {continue}
                    last=Instant::now();
                    let seq=p.sequence_number;
                    let high=highest.get_or_insert_with(||{base=seq;seq.into()});
                    let diff=seq.wrapping_sub(*high as u16);
                    if diff<0x8000{*high=high.wrapping_add(diff.into());}
                    video.push(p)
                }
                _=tick.tick()=>{
                    if last.elapsed()>Duration::from_secs(12){return Err(LOST.into());}
                    let Some(high)=highest else{continue};
                    self.send(build_rctl(self.our_ssrc,started.elapsed().as_millis() as u16,frames,(high as u16).wrapping_sub(base))).await?;
                    ticks=(ticks+1)%20;
                    let request=(refresh||video.missing||feed.config.borrow().is_none()) && last_request.is_none_or(|ts|ts.elapsed()>=Duration::from_millis(400));
                    if ticks==0 || request {
                        let (lsr,dlsr)=report.map_or((0,0),|(lsr,sent)|(lsr,(sent.elapsed().as_secs_f64()*65536.) as u32));
                        let reports=[ReportBlock{source_ssrc:self.source,fraction_lost:0,cumulative_lost:video.lost,highest_seq:high,jitter:0,lsr,dlsr}];
                        if request{
                            fir=fir.wrapping_add(1);
                            self.send(build_keyframe_request(self.our_ssrc,NAME,self.source,&reports,fir)).await?;
                            last_request=Some(Instant::now());
                            refresh=false;
                        }else{self.send(build_liveness(self.our_ssrc,NAME,&reports)).await?;}
                    }
                    video.drain()
                }
            };
            for picture in pictures {
                frames = frames.wrapping_add(1);
                self.send(build_frame_ack(self.our_ssrc, picture.timestamp))
                    .await?;
                if let Some(mut cfg) = picture.config {
                    if let Some((width, height)) = self.screen.size {
                        cfg["display"] = json!({"width":width,"height":height});
                    }
                    feed.config.send_if_modified(|old| {
                        if old.as_ref() == Some(&cfg) {
                            false
                        } else {
                            *old = Some(cfg);
                            true
                        }
                    });
                }
                feed.publish(picture.data);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reconnect_can_only_recover_the_same_phones_own_single_stream() {
        let id = StreamId {
            device: "A".into(),
            receiver: 13,
            port: 2100,
            source: 14,
        };
        let stream =
            json!({"connection":{"streamConfig":{"RemoteSSRC":13,"DestPort":2100,"LocalSSRC":14}}});
        let status = |list: Vec<Value>| plist::to_value(&json!({"sessions":list})).unwrap();
        assert!(id.owns_only_stream("A", &status(vec![stream.clone()])));
        assert!(!id.owns_only_stream("B", &status(vec![stream.clone()])));
        assert!(!id.owns_only_stream("A", &status(vec![stream.clone(), stream.clone()])));
        for field in ["RemoteSSRC", "DestPort", "LocalSSRC"] {
            let mut other = stream.clone();
            other["connection"]["streamConfig"][field] = json!(99);
            assert!(!id.owns_only_stream("A", &status(vec![other])));
        }
    }
}
