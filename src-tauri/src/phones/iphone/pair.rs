use super::{Result, records::Phone};
use async_dnssd::{RegisterData, TxtRecord, register_extended};
use idevice::{
    IdeviceService,
    amfi::AmfiClient,
    lockdown::LockdownClient,
    remote_pairing::{
        PAIRABLE_HOST_SERVICE_TYPE, PairableHost, PairableHostInfo, RemotePairingLockdownService,
        RpPairingFile, RpPairingSocket,
    },
    usbmuxd::{Connection, UsbmuxdAddr, UsbmuxdDevice},
};
use serde_json::{Value, json};
use std::time::Duration;
use tauri::ipc::Channel;
use tokio::{
    net::TcpListener,
    time::{sleep, timeout},
};
use uuid::Uuid;

pub const TRUST: &str = "Unlock your iPhone and tap Trust if prompted, then try again.";
const NETWORK: &str =
    "Allow Build to access the local network in System Settings, or plug your iPhone in.";
pub const DEVELOPER: &str =
    "Turn on Developer Mode in Settings › Privacy & Security on your iPhone, then reconnect.";
pub const LABEL: &str = "OneMinute Build";
pub type Paired = (Phone, RpPairingFile, Option<[u8; 16]>);

pub fn hostname() -> String {
    let mut buf = [0u8; 256];
    // gethostname writes at most the supplied buffer length.
    let ok = unsafe { libc::gethostname(buf.as_mut_ptr().cast(), buf.len()) } == 0;
    let end = buf.iter().position(|&b| b == 0).unwrap_or(0);
    let name = std::str::from_utf8(&buf[..end])
        .unwrap_or("")
        .trim_end_matches(".local");
    if ok && !name.is_empty() {
        format!("Build on {name}")
    } else {
        LABEL.into()
    }
}

pub async fn attached() -> Result<Vec<UsbmuxdDevice>> {
    let mut mux = UsbmuxdAddr::default().connect(1).await.map_err(|_| TRUST)?;
    Ok(mux
        .get_devices()
        .await
        .map_err(|_| TRUST)?
        .into_iter()
        .filter(|d| d.connection_type == Connection::Usb)
        .collect())
}

async fn wait_usb() -> Result<UsbmuxdDevice> {
    loop {
        let mut phones = Vec::new();
        for d in attached().await? {
            let provider = d.to_provider(UsbmuxdAddr::default(), LABEL);
            if let Ok(mut l) = LockdownClient::connect(&provider).await
                && let Ok(m) = l.get_value(Some("ProductType"), None).await
                && m.as_string().is_some_and(|m| m.starts_with("iPhone"))
            {
                phones.push(d);
            }
        }
        if phones.len() > 1 {
            return Err("Keep just the iPhone you want to pair plugged in.".into());
        }
        if let Some(d) = phones.pop() {
            return Ok(d);
        }
        sleep(Duration::from_secs(1)).await;
    }
}

// Do not collide with another Build installation's pairing for the same hostname.
fn fresh_record() -> RpPairingFile {
    RpPairingFile::generate(&Uuid::new_v4().to_string())
}

pub async fn trust(device: UsbmuxdDevice, progress: &Channel<Value>) -> Result<Paired> {
    let name = hostname();
    let provider = device.to_provider(UsbmuxdAddr::default(), LABEL);
    let mut mux = UsbmuxdAddr::default().connect(2).await.map_err(|_| TRUST)?;
    let mut lock = LockdownClient::connect(&provider)
        .await
        .map_err(|_| TRUST)?;
    let udid = &device.udid;
    let _ = progress.send(json!({"label":"Unlock your iPhone and tap Trust if asked"}));
    // Reuse macOS's pairing if present. Never replace an existing system record on a transient error.
    match mux.get_pair_record(udid).await {
        Ok(existing) => {
            lock.start_session(&existing).await.map_err(|_| TRUST)?;
        }
        Err(idevice::IdeviceError::UnexpectedResponse(reason))
            if reason.contains("missing PairRecordData") =>
        {
            let buid = mux.get_buid().await.map_err(|_| TRUST)?;
            let mut record = lock
                .pair(Uuid::new_v4().to_string().to_uppercase(), buid, Some(&name))
                .await
                .map_err(|_| TRUST)?;
            lock.start_session(&record).await.map_err(|_| TRUST)?;
            record.udid = Some(udid.clone());
            mux.save_pair_record(udid, record.serialize().map_err(|_| TRUST)?)
                .await
                .map_err(|_| TRUST)?;
        }
        Err(_) => return Err(TRUST.into()),
    }
    let info = lock.get_value(None, None).await.map_err(|_| TRUST)?;
    let field = |key: &str| {
        info.as_dictionary()
            .and_then(|d| d.get(key))
            .and_then(|v| v.as_string())
            .unwrap_or("")
    };
    let phone = Phone::new(
        udid.clone(),
        field("DeviceName").into(),
        field("ProductType").into(),
    )?;
    if field("ProductVersion")
        .split('.')
        .next()
        .and_then(|s| s.parse::<u32>().ok())
        .is_some_and(|v| v < 27)
    {
        return Err("Showing an iPhone screen requires iOS 27 or later.".into());
    }
    drop(lock);
    if let Ok(mut amfi) = AmfiClient::connect(&provider).await
        && matches!(amfi.get_developer_mode_status().await, Ok(false))
    {
        let _ = amfi.reveal_developer_mode_option_in_ui().await;
        return Err(DEVELOPER.into());
    }
    let _ = progress.send(json!({"label":"Pairing your iPhone"}));
    let service = RemotePairingLockdownService::connect(&provider)
        .await
        .map_err(|_| TRUST)?;
    let mut client = service.into_client(&name).map_err(|_| TRUST)?;
    let mut record = fresh_record();
    // This service only runs over a trusted cable. A PIN prompt belongs to the wireless route.
    client
        .connect(&mut record, || async { "000000".to_owned() })
        .await
        .map_err(|_| TRUST)?;
    Ok((phone, record, None))
}

pub(super) async fn advertise(
    name: &str,
    progress: &Channel<Value>,
    shown: &std::sync::atomic::AtomicBool,
) -> Result<Paired> {
    let mut record = fresh_record();
    let info = PairableHostInfo::generate(name, "Mac17,7");
    let irk = info.alt_irk;
    // Bonjour can return link-local IPv6 as well as IPv4 addresses on macOS.
    let listener = match TcpListener::bind(("::", 0)).await {
        Ok(listener) => listener,
        Err(_) => TcpListener::bind(("0.0.0.0", 0))
            .await
            .map_err(|_| NETWORK)?,
    };
    let mut txt = TxtRecord::new();
    for (key, value) in info.mdns_txt_records(record.identifier()) {
        txt.set_value(key.as_bytes(), value.as_bytes())
            .map_err(|_| NETWORK)?;
    }
    let data = RegisterData {
        interface: async_dnssd::Interface::PeerToPeer,
        name: Some(record.identifier()),
        txt: txt.data(),
        domain: Some("local."),
        ..Default::default()
    };
    let register = register_extended(
        PAIRABLE_HOST_SERVICE_TYPE.trim_end_matches(".local."),
        listener.local_addr().map_err(|_| NETWORK)?.port(),
        data,
    )
    .map_err(|_| NETWORK)?;
    let (registration, _) = register.await.map_err(|_| NETWORK)?;
    let (stream, _) = tokio::select! {
        result=listener.accept()=>result.map_err(|_|NETWORK)?,
        _=sleep(Duration::from_secs(15))=>{
            let _=progress.send(json!({"label":"If this Mac isn’t listed, check Local Network access and Wi-Fi, or connect by cable.","pairing":{"name":name}}));
            listener.accept().await.map_err(|_|NETWORK)?
        }
    };
    drop(listener);
    drop(registration);
    let mut host = PairableHost::new(RpPairingSocket::new_device(stream), info);
    let peer=timeout(Duration::from_secs(90),host.accept(&mut record,|code|async move{
        shown.store(true,std::sync::atomic::Ordering::Relaxed);
        let _=progress.send(json!({"label":"Enter the code on your iPhone","pairing":{"name":name,"code":code}}));
    })).await.map_err(|_|"The pairing code expired. Try again.")?.map_err(|_|"Pairing failed. Check the code on your iPhone and try again.")?;
    Ok((
        Phone::new(peer.remotepairing_udid, peer.name, peer.model)?,
        record,
        Some(irk),
    ))
}

pub async fn pair(progress: &Channel<Value>) -> Result<Paired> {
    let name = hostname();
    let _ = progress.send(json!({"label":"Waiting for your iPhone","pairing":{"name":name}}));
    let shown = std::sync::atomic::AtomicBool::new(false);
    let device = {
        let wifi = advertise(&name, progress, &shown);
        tokio::pin!(wifi);
        tokio::select! {
            result=&mut wifi=>match result {
                Err(e) if e==NETWORK => {
                    let _=progress.send(json!({"label":NETWORK,"pairing":{"name":name,"cable":true}}));
                    wait_usb().await?
                }
                other=>return other,
            },
            usb=wait_usb()=>match usb {
                _ if shown.load(std::sync::atomic::Ordering::Relaxed)=>return wifi.await,
                Err(e) if e==TRUST=>return wifi.await,
                other=>other?,
            }
        }
    };
    trust(device, progress).await
}
