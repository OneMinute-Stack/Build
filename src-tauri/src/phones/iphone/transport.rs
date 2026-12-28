use super::{
    Result,
    pair::{self, TRUST},
    records::{Phone, REPAIR},
};
use async_dnssd::{BrowsedFlags, ResolvedHostFlags, TxtRecord};
use futures_util::StreamExt;
use idevice::{
    IdeviceService,
    core_device_proxy::CoreDeviceProxy,
    remote_pairing::{
        PeerDevice, RemotePairingClient, RpPairingFile, RpPairingSocket,
        connect_tls_psk_tunnel_native,
    },
    rsd::RsdHandshake,
    tcp::{adapter::Adapter, handle::AdapterHandle},
    usbmuxd::UsbmuxdAddr,
};
use std::{net::SocketAddr, path::Path, process::Stdio, time::Duration};
use tokio::{net::TcpStream, process::Command, time::timeout};

pub const LOST: &str = "The iPhone disconnected. Unlock it and check Wi-Fi or reconnect the cable.";
const NOT_FOUND: &str = "Build couldn’t find the iPhone on Wi-Fi. Check Local Network access on your Mac and that both devices are on the same network, or connect with a cable.";
const PREPARE: &str =
    "Open Xcode’s Device Hub on this Mac to prepare your unlocked iPhone, then try again.";
pub const DISPLAY: &str = "com.apple.coredevice.displayservice";
const SERVICE: &str = "_remotepairing._tcp";

pub struct Tunnel {
    pub adapter: AdapterHandle,
    pub rsd: RsdHandshake,
    pub wireless: bool,
}

async fn discover(key: &[u8]) -> Result<TcpStream> {
    let mut browse = async_dnssd::browse_extended(
        SERVICE,
        async_dnssd::BrowseData {
            domain: Some("local."),
            ..Default::default()
        },
    );
    while let Some(Ok(service)) = browse.next().await {
        if !service.flags.contains(BrowsedFlags::ADD) || service.domain != "local." {
            continue;
        }
        let Ok(Some(Ok(info))) = timeout(Duration::from_secs(2), service.resolve().next()).await
        else {
            continue;
        };
        let Some(txt) = TxtRecord::parse(&info.txt) else {
            continue;
        };
        let field = |key| std::str::from_utf8(txt.get(key)??).ok();
        let Some(tag) = field(b"authTag") else {
            continue;
        };
        let identifier = field(b"identifier").unwrap_or(&service.service_name);
        if !PeerDevice::validate_auth_tag(key, identifier, tag) {
            continue;
        }
        let mut addresses = info.resolve_socket_address();
        while let Ok(Some(Ok(candidate))) = timeout(Duration::from_secs(2), addresses.next()).await
        {
            let addr = SocketAddr::from(candidate.address);
            if !candidate.flags.contains(ResolvedHostFlags::ADD) || addr.ip().is_loopback() {
                continue;
            }
            if let Ok(Ok(stream)) = timeout(Duration::from_secs(2), TcpStream::connect(addr)).await
            {
                return Ok(stream);
            }
        }
    }
    Err(NOT_FOUND.into())
}

async fn wireless(mut record: RpPairingFile) -> Result<(AdapterHandle, u16)> {
    let socket = timeout(
        Duration::from_secs(15),
        discover(record.alt_irk().ok_or(REPAIR)?),
    )
    .await
    .map_err(|_| NOT_FOUND)??;
    let mut addr = socket.peer_addr().map_err(|_| LOST)?;
    let mut peer = RemotePairingClient::new(RpPairingSocket::new(socket), &pair::hostname());
    peer.attempt_pair_verify().await.map_err(|_| LOST)?;
    // A reconnect must never initiate a new pairing or replace the saved credentials.
    peer.validate_pairing(&mut record)
        .await
        .map_err(|_| REPAIR)?;
    addr.set_port(peer.create_tcp_listener().await.map_err(|_| LOST)?);
    let socket = TcpStream::connect(addr).await.map_err(|_| LOST)?;
    let tunnel = connect_tls_psk_tunnel_native(socket, peer.encryption_key())
        .await
        .map_err(|_| LOST)?;
    let port = tunnel.info.server_rsd_port;
    let host = tunnel.info.client_address.parse().map_err(|_| LOST)?;
    let device = tunnel.info.server_address.parse().map_err(|_| LOST)?;
    let mtu = tunnel.info.mtu;
    let mut adapter = Adapter::new(Box::new(tunnel.into_inner()), host, device);
    adapter.set_mss(usize::from(mtu.clamp(1280, 8192)) - 60);
    Ok((adapter.to_async_handle(), port))
}

async fn open(root: &Path, phone: &Phone) -> Result<Tunnel> {
    let cable = pair::attached()
        .await
        .unwrap_or_default()
        .into_iter()
        .find(|d| d.udid == phone.udid);
    let (mut adapter, port, wireless) = if let Some(device) = cable {
        let provider = device.to_provider(UsbmuxdAddr::default(), pair::LABEL);
        let proxy = CoreDeviceProxy::connect(&provider)
            .await
            .map_err(|_| TRUST)?;
        let port = proxy.tunnel_info().server_rsd_port;
        (
            proxy
                .create_software_tunnel()
                .map_err(|_| TRUST)?
                .to_async_handle(),
            port,
            false,
        )
    } else {
        let (adapter, port) = wireless(phone.credentials(root).await?).await?;
        (adapter, port, true)
    };
    let stream = adapter.connect(port).await.map_err(|_| LOST)?;
    let rsd = RsdHandshake::new(stream).await.map_err(|_| LOST)?;
    if rsd
        .properties
        .get("UniqueDeviceID")
        .and_then(|v| v.as_string())
        != Some(&phone.udid)
    {
        return Err("The connected iPhone does not match the selected phone.".into());
    }
    if rsd
        .properties
        .get("ProductVersion")
        .and_then(|v| v.as_string())
        .and_then(|s| s.split('.').next()?.parse::<u16>().ok())
        .is_some_and(|v| v < 27)
    {
        return Err("Showing an iPhone screen requires iOS 27 or later.".into());
    }
    Ok(Tunnel {
        adapter,
        rsd,
        wireless,
    })
}

pub async fn connect(root: &Path, phone: &Phone) -> Result<Tunnel> {
    let first = open(root, phone).await?;
    if first.rsd.services.contains_key(DISPLAY) {
        return Ok(first);
    }
    drop(first);
    // Let the installed Apple tool select, sign and mount its own image. Refresh RSD afterwards.
    let status = Command::new("/usr/bin/xcrun")
        .args([
            "devicectl",
            "device",
            "info",
            "ddiServices",
            "--device",
            &phone.udid,
            "--auto-mount-ddis",
            "--timeout",
            "45",
            "--quiet",
        ])
        .kill_on_drop(true)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .await
        .map_err(|_| PREPARE)?;
    if !status.success() {
        return Err(PREPARE.into());
    }
    let prepared = open(root, phone).await?;
    if !prepared.rsd.services.contains_key(DISPLAY) {
        return Err(PREPARE.into());
    }
    Ok(prepared)
}
