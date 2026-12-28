use super::*;
use base64::{Engine as _, engine::general_purpose::STANDARD};
use std::process::Stdio;
use tokio::io::AsyncWriteExt;

const ORIGIN: &str = "tauri://localhost";

fn client() -> reqwest::Client {
    reqwest::Client::builder().no_proxy().build().unwrap()
}

// Test dependency only. No screen content is printed, saved, or transmitted off the Mac.
async fn decode_sample(session: &Value) -> Result<()> {
    let http = client();
    let request = |path: &str| {
        http.get(format!("{}{path}", session["baseUrl"].as_str().unwrap()))
            .header("Origin", ORIGIN)
            .bearer_auth(session["token"].as_str().unwrap())
    };
    let cfg: Value = request("/codec")
        .send()
        .await
        .map_err(|_| "codec")?
        .json()
        .await
        .map_err(|_| "config")?;
    println!("Native codec {} display {}", cfg["codec"], cfg["display"]);
    let description = STANDARD
        .decode(cfg["description"].as_str().ok_or("No description")?)
        .map_err(|_| "bad hvcC")?;
    let mut video = vec![];
    let mut off = 23;
    for _ in 0..description[22] {
        let length = u16::from_be_bytes(description[off + 3..off + 5].try_into().unwrap()) as usize;
        video.extend([0, 0, 0, 1]);
        video.extend(&description[off + 5..off + 5 + length]);
        off += 5 + length;
    }
    let mut stream = request("/stream.bin").send().await.map_err(|_| "stream")?;
    let mut bytes = Vec::new();
    let mut frames = 0;
    let deadline = tokio::time::Instant::now() + Duration::from_secs(7);
    while frames < 10 && tokio::time::Instant::now() < deadline {
        let Ok(part) = timeout(
            Duration::from_secs(if frames == 0 { 6 } else { 2 }),
            stream.chunk(),
        )
        .await
        else {
            break;
        };
        let Some(chunk) = part.map_err(|_| "stream read failed")? else {
            break;
        };
        bytes.extend_from_slice(&chunk);
        while bytes.len() >= 5 {
            let n = u32::from_be_bytes(bytes[..4].try_into().unwrap()) as usize;
            if bytes.len() < 4 + n {
                break;
            }
            if bytes[4] <= 2 {
                if frames == 0 && bytes[4] == 1 {
                    return Err("First picture is a delta".into());
                }
                let mut p = 5;
                while p < 4 + n {
                    let size = u32::from_be_bytes(bytes[p..p + 4].try_into().unwrap()) as usize;
                    p += 4;
                    video.extend([0, 0, 0, 1]);
                    video.extend(&bytes[p..p + size]);
                    p += size;
                }
                frames += 1;
            }
            bytes.drain(..4 + n);
        }
    }
    if frames == 0 {
        return Err("No complete pictures".into());
    }
    let mut ffmpeg = tokio::process::Command::new("ffmpeg")
        .args([
            "-v", "error", "-xerror", "-f", "hevc", "-i", "pipe:0", "-f", "null", "-",
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .map_err(|_| "FFmpeg is needed for this test")?;
    ffmpeg
        .stdin
        .take()
        .unwrap()
        .write_all(&video)
        .await
        .map_err(|_| "decoder closed")?;
    if !ffmpeg.wait().await.map_err(|_| "decoder wait")?.success() {
        return Err("Decode failed".into());
    }
    println!("Decoded {frames} live frames in memory.");
    Ok(())
}

#[test]
#[ignore = "requires one trusted USB test iPhone, iOS 27+ and ffmpeg"]
fn native_usb_mirror() {
    tauri::async_runtime::block_on(async {
        let devices = pair::attached().await.unwrap();
        assert_eq!(devices.len(), 1);
        let phone = Phone::new(devices[0].udid.clone(), "Test".into(), "iPhone".into()).unwrap();
        let root = tempfile::tempdir().unwrap();
        let recent = media::RecentStream::default();
        for _ in 0..2 {
            let session = timeout(
                Duration::from_secs(70),
                connect(root.path(), &phone, ORIGIN.into(), recent.clone()),
            )
            .await
            .unwrap()
            .unwrap();
            let result = timeout(Duration::from_secs(12), decode_sample(&session.state)).await;
            session.stop().await;
            result.unwrap().unwrap();
        }
        let mut t = transport::connect(root.path(), &phone).await.unwrap();
        let mut service =
            idevice::core_device::DisplayServiceClient::connect_rsd(&mut t.adapter, &mut t.rsd)
                .await
                .unwrap();
        let status = service.get_media_stream_server_status().await.unwrap();
        assert_eq!(
            status.as_dictionary().unwrap()["running"].as_boolean(),
            Some(false)
        );
    });
}

use idevice::remote_pairing::{PairableHost, PairableHostInfo, RpPairingFile, RpPairingSocket};

// A simulated phone stops just before the user would enter the code.
async fn begin_pairing(fixture: &mut (impl tokio::io::AsyncWrite + Unpin)) {
    for payload in [
        r#"{"request":{"_0":{"handshake":{"_0":{"hostOptions":{"attemptPairVerify":false}}}}}}"#,
        r#"{"event":{"_0":{"pairingData":{"_0":{"data":"BgEB"}}}}}"#,
    ] {
        let envelope = format!(r#"{{"message":{{"plain":{{"_0":{payload}}}}}}}"#);
        fixture.write_all(b"RPPairing").await.unwrap();
        fixture
            .write_all(&(envelope.len() as u16).to_be_bytes())
            .await
            .unwrap();
        fixture.write_all(envelope.as_bytes()).await.unwrap();
    }
}

#[tokio::test]
async fn six_digits_before_confirmation() {
    let (mut fixture, socket) = tokio::io::duplex(16384);
    let mut host = PairableHost::new(
        RpPairingSocket::new_device(socket),
        PairableHostInfo::generate("Probe", "Test"),
    );
    let mut record = RpPairingFile::generate("Probe");
    begin_pairing(&mut fixture).await;
    let (tx, rx) = tokio::sync::oneshot::channel();
    let accept = host.accept(&mut record, |s| async move { tx.send(s).unwrap() });
    tokio::select! {
        result=accept => panic!("unexpected end before PIN: {:?}",result.err()),
        code=timeout(Duration::from_secs(5),rx) => {
            let code=code.unwrap().unwrap();
            assert_eq!(code.len(),6);
            assert!(code.bytes().all(|b| b.is_ascii_digit()));
        }
    }
}

#[tokio::test]
async fn clean_setup_is_ready_without_a_download() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("iphone");
    let engine = Engine::default();
    for action in [Action::Check, Action::Install, Action::Disconnect] {
        let state = engine
            .execute(
                action,
                None,
                Channel::new(|_| Ok(())),
                root.clone(),
                ORIGIN.into(),
            )
            .await
            .unwrap();
        assert_eq!(state["state"], "ready");
        assert_eq!(state["phones"], json!([]));
        assert!(!root.exists());
    }
    let attempt = engine
        .execute(
            Action::Connect,
            Some("unknown".into()),
            Channel::new(|_| Ok(())),
            root,
            ORIGIN.into(),
        )
        .await;
    assert_eq!(attempt.unwrap_err(), records::REPAIR);
}

#[tokio::test]
async fn old_pairings_can_be_loaded_and_forgotten_individually() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let old = root.join("home/.pymobiledevice3");
    std::fs::create_dir_all(&old).unwrap();
    std::fs::write(root.join("phones.json"),r#"[{"id":"legacy","udid":"ABC-1","name":"First"},{"id":"ABC-2","udid":"ABC-2","name":"Second"}]"#).unwrap();
    let mut record = RpPairingFile::generate("test");
    record.alt_irk = Some(vec![2; 16]);
    let previous = String::from_utf8(record.to_bytes())
        .unwrap()
        .replace("<key>identifier</key>", "<key>host_identifier</key>")
        .replace("<key>alt_irk</key>", "<key>peer_alt_irk</key>");
    std::fs::write(old.join("remote_legacy.plist"), previous).unwrap();
    std::fs::write(old.join("remote_ABC-2.plist"), b"invalid").unwrap();
    let phones = records::list(root).await.unwrap();
    let read = phones[0].credentials(root).await.unwrap();
    assert_eq!(read.identifier(), record.identifier());
    assert_eq!(read.alt_irk(), record.alt_irk());
    assert_eq!(read.public_key_bytes(), record.public_key_bytes());
    assert!(phones[1].credentials(root).await.is_err());
    assert_eq!(public(&phones)[0], json!({"id":"legacy","name":"First"}));
    records::forget(root, phones, "legacy").await.unwrap();
    assert_eq!(records::list(root).await.unwrap()[0].id, "ABC-2");
    assert!(!old.join("remote_legacy.plist").exists());
    assert!(old.join("remote_ABC-2.plist").exists());
    std::fs::write(
        root.join("phones.json"),
        r#"[{"id":"../bad","udid":"device","name":"bad"}]"#,
    )
    .unwrap();
    assert!(records::list(root).await.is_err());
}

#[tokio::test]
async fn viewer_requires_the_correct_origin_host_and_session_and_replays_static_video() {
    let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let (tx, mut commands) = mpsc::channel(4);
    let feed = Feed::new(&listener, ORIGIN.into(), tx).unwrap();
    let address = feed.address();
    let server = tokio::spawn(feed.clone().serve(listener));
    let http = client();
    let uri = |path: &str| format!("{}{path}", address["baseUrl"].as_str().unwrap());
    let token = address["token"].as_str().unwrap();
    let get = |path: &str| {
        http.get(uri(path))
            .header("Origin", ORIGIN)
            .bearer_auth(token)
    };
    let post = |path: &str| {
        http.post(uri(path))
            .header("Origin", ORIGIN)
            .bearer_auth(token)
    };
    let check =
        |q: reqwest::RequestBuilder| async move { q.send().await.unwrap().status().as_u16() };
    assert_eq!(
        check(
            http.get(uri("/codec"))
                .bearer_auth(token)
                .header("Origin", "https://example.com")
        )
        .await,
        403
    );
    assert_eq!(
        check(get("/codec").header("Host", "wrong.invalid")).await,
        403
    );
    assert_eq!(
        check(http.get(uri("/codec")).header("Origin", ORIGIN)).await,
        401
    );
    assert_eq!(check(get("/codec?token=bad")).await, 403);
    assert_eq!(check(get("/codec")).await, 503);
    assert_eq!(
        check(post("/button").json(&json!({"name":"home","state":"press"}))).await,
        409
    );
    assert_eq!(check(post("/touch").body(vec![0u8; 4097])).await, 413);
    assert_eq!(
        check(post("/touch").json(&json!({"type":"contact","x":65536,"y":-1}))).await,
        400
    );
    assert_eq!(
        check(post("/rotate").json(&json!({"direction":"wrong"}))).await,
        400
    );
    assert_eq!(
        check(post("/key").json(&json!({"usages":vec![8;33]}))).await,
        400
    );
    assert!(commands.try_recv().is_err());
    feed.config.send_replace(Some(
        json!({"codec":"test","display":{"width":10,"height":20}}),
    ));
    feed.angle.send_replace(90);
    assert_eq!(
        get("/codec")
            .send()
            .await
            .unwrap()
            .json::<Value>()
            .await
            .unwrap()["display"]["rotation"],
        90
    );
    let key = video::message(0, &[7, 8]);
    let delta = video::message(1, &[9]);
    feed.publish(video::message(1, &[1]));
    feed.publish(key.clone());
    feed.publish(delta.clone());
    let mut stream = get("/stream.bin").send().await.unwrap();
    let mut content = Vec::new();
    timeout(Duration::from_secs(2), async {
        while !content.ends_with(&delta) {
            content.extend_from_slice(&stream.chunk().await.unwrap().unwrap());
        }
    })
    .await
    .unwrap();
    assert_eq!(content[4], 3);
    let offset = u32::from_be_bytes(content[0..4].try_into().unwrap()) as usize + 4;
    assert_eq!(&content[offset..], [key, delta].concat());
    for phase in ["contact", "release"] {
        assert_eq!(
            check(post("/touch").json(&json!({"type":phase,"x":2,"y":65535}))).await,
            204
        );
    }
    assert!(matches!(
        commands.recv().await,
        Some(control::Input::Touch {
            phase: control::Phase::Contact,
            x: 2,
            y: 65535
        })
    ));
    assert!(matches!(
        commands.recv().await,
        Some(control::Input::Touch {
            phase: control::Phase::Release,
            ..
        })
    ));
    drop(stream);
    assert!(matches!(
        timeout(Duration::from_secs(2), commands.recv()).await,
        Ok(Some(control::Input::Release))
    ));
    server.abort();
    let _ = server.await;
    assert!(get("/codec").send().await.is_err());
}

fn packet(
    receiver: &mut video::Receiver,
    seq: u16,
    ts: u32,
    marker: bool,
    data: &[u8],
) -> Vec<video::Picture> {
    let mut buf = vec![0x80, 100 | if marker { 128 } else { 0 }];
    buf.extend(seq.to_be_bytes());
    buf.extend(ts.to_be_bytes());
    buf.extend(1u32.to_be_bytes());
    buf.extend(data);
    receiver.push(idevice::core_device::RtpPacket::parse(&buf).unwrap())
}

#[test]
fn video_reorders_fragments_across_wrap_and_drops_deltas_after_a_gap() {
    let mut video = video::Receiver::default();
    for (index, nal) in [
        &[64, 1, 5][..],
        &[
            66, 1, 1, 1, 0x60, 0, 0, 3, 0, 0xb0, 0, 0, 3, 0, 0, 3, 0, 150,
        ],
        &[68, 1, 9],
    ]
    .iter()
    .enumerate()
    {
        assert!(packet(&mut video, 65532 + index as u16, 10, false, nal).is_empty());
    }
    assert!(packet(&mut video, 0, 10, true, &[98, 1, 0x53, 8]).is_empty());
    let first = packet(&mut video, 65535, 10, false, &[98, 1, 0x93, 7]);
    assert_eq!(first.len(), 1);
    assert_eq!(
        first[0].config.as_ref().unwrap()["codec"],
        "hvc1.1.6.L150.B0"
    );
    assert_eq!(first[0].data[4], 0);
    assert!(first[0].data.ends_with(&[38, 1, 7, 8]));
    assert!(packet(&mut video, 0, 10, true, &[98, 1, 0x53, 8]).is_empty());
    assert_eq!(packet(&mut video, 1, 11, true, &[2, 1, 1])[0].data[4], 1);
    // Packet 2 was lost. No subsequent delta is independently decodable.
    for n in 3..=67 {
        assert!(packet(&mut video, n, n.into(), true, &[2, 1, 2]).is_empty());
    }
    assert!(video.missing);
    assert_eq!(video.lost, 1);
    assert_eq!(packet(&mut video, 68, 68, true, &[38, 1, 9])[0].data[4], 0);
    assert!(!video.missing);
}

#[tokio::test]
#[ignore = "advertises a temporary Bonjour service on the Mac"]
async fn bonjour_pairing_reports_a_six_digit_code_and_closes_the_listener() {
    use async_dnssd::{BrowsedFlags, TxtRecord};
    use futures_util::StreamExt;
    use idevice::remote_pairing::PAIRABLE_HOST_SERVICE_TYPE;
    use std::sync::atomic::{AtomicBool, Ordering};
    use tokio::net::TcpStream;

    let name = format!("Build Test {}", uuid::Uuid::new_v4().simple());
    let shown = AtomicBool::new(false);
    let (tx, mut rx) = mpsc::channel(1);
    let progress = Channel::new(move |msg| {
        if let tauri::ipc::InvokeResponseBody::Json(data) = msg {
            let data: Value = serde_json::from_str(&data).unwrap();
            let is_six_digits = data["pairing"]["code"]
                .as_str()
                .is_some_and(|s| s.len() == 6 && s.bytes().all(|b| b.is_ascii_digit()));
            tx.try_send(is_six_digits).unwrap();
        }
        Ok(())
    });
    let client = async {
        let mut browse =
            async_dnssd::browse(PAIRABLE_HOST_SERVICE_TYPE.trim_end_matches(".local."));
        while let Some(Ok(service)) = browse.next().await {
            if !service.flags.contains(BrowsedFlags::ADD) {
                continue;
            }
            let Some(Ok(resolved)) = service.resolve().next().await else {
                continue;
            };
            let Some(txt) = TxtRecord::parse(&resolved.txt) else {
                continue;
            };
            if txt.get(b"name") != Some(Some(name.as_bytes())) {
                continue;
            }
            let addr = ("127.0.0.1", resolved.port);
            let mut socket = TcpStream::connect(addr).await.unwrap();
            begin_pairing(&mut socket).await;
            assert_eq!(rx.recv().await, Some(true));
            assert!(shown.load(Ordering::Relaxed));
            assert!(TcpStream::connect(addr).await.is_err());
            return;
        }
        panic!("Bonjour browse failed")
    };
    tokio::select! {
        result=pair::advertise(&name,&progress,&shown)=>panic!("Pairing ended early: {:?}",result.err()),
        result=timeout(Duration::from_secs(12),client)=>result.unwrap(),
    }
}
