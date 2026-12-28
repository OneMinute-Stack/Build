//! Bounded, credential-free downloads for research canvas image assets.
use base64::Engine;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{net::IpAddr, time::Duration};

const MAX_BYTES: usize = 5 * 1024 * 1024;

fn public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => {
            let [a, b, _, _] = ip.octets();
            !ip.is_private() && !ip.is_loopback() && !ip.is_link_local()
                && !ip.is_broadcast() && !ip.is_documentation()
                && a != 0 && a < 224 && !(a == 100 && (64..=127).contains(&b))
                && !(a == 198 && (18..=19).contains(&b))
                && !(a == 192 && b == 0)
        }
        IpAddr::V6(ip) => {
            // Public global unicast only; exclude transition/tunnel and documentation ranges.
            let s = ip.segments();
            (s[0] & 0xe000) == 0x2000 && s[0] != 0x2002
                && !(s[0] == 0x2001 && (s[1] < 0x200 || s[1] == 0xdb8))
        }
    }
}

fn image_url(input: &str) -> Result<reqwest::Url, String> {
    if input.len() > 2000 { return Err("Image URL is too long.".into()); }
    let url = reqwest::Url::parse(input).map_err(|_| "Use a public HTTPS image URL.")?;
    if url.scheme() != "https" || !url.username().is_empty() || url.password().is_some()
        || url.port().is_some_and(|port| port != 443) || url.host_str().is_none()
    { return Err("Use a public HTTPS image URL without credentials or a custom port.".into()); }
    Ok(url)
}

fn mime(bytes: &[u8], header: &str) -> Result<&'static str, String> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") { return Ok("image/png"); }
    if bytes.starts_with(b"\xff\xd8\xff") { return Ok("image/jpeg"); }
    if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") { return Ok("image/gif"); }
    if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") { return Ok("image/webp"); }
    if header.split(';').next() == Some("image/svg+xml") && std::str::from_utf8(bytes).is_ok() {
        return Ok("image/svg+xml");
    }
    Err("The URL did not return a PNG, JPEG, WebP, GIF or SVG image. Use the actual image asset URL, not its webpage.".into())
}

pub(crate) async fn download_asset(input: &str, detect_mime: fn(&[u8], &str) -> Result<&'static str, String>) -> Result<Value, String> {
    let mut url = image_url(input)?;
    for _ in 0..5 {
        let host = url.host_str().ok_or("Image host is missing.")?;
        let addresses: Vec<_> = tokio::net::lookup_host((host, 443)).await
            .map_err(|_| "Could not resolve the image host.")?.collect();
        if addresses.is_empty() || addresses.iter().any(|address| !public_ip(address.ip())) {
            return Err("Image downloads require a public internet address.".into());
        }
        // Pin the validated DNS results, including every redirect; never send cookies or credentials.
        let client = reqwest::Client::builder().no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .resolve_to_addrs(host, &addresses)
            .timeout(Duration::from_secs(15)).build().map_err(|error| error.to_string())?;
        let mut response = client.get(url.clone()).send().await.map_err(|_| "Could not download the image.")?;
        if response.status().is_redirection() {
            let target = response.headers().get(reqwest::header::LOCATION)
                .and_then(|value| value.to_str().ok()).ok_or("Image redirect has no destination.")?;
            url = image_url(url.join(target).map_err(|_| "Invalid image redirect.")?.as_str())?;
            continue;
        }
        if !response.status().is_success() { return Err(format!("Image server returned HTTP {}.", response.status().as_u16())); }
        if response.content_length().is_some_and(|size| size > MAX_BYTES as u64) {
            return Err("Image exceeds the 5 MB limit.".into());
        }
        let header = response.headers().get(reqwest::header::CONTENT_TYPE)
            .and_then(|value| value.to_str().ok()).unwrap_or("").to_owned();
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|_| "Image download was interrupted.")? {
            if bytes.len() + chunk.len() > MAX_BYTES { return Err("Image exceeds the 5 MB limit.".into()); }
            bytes.extend_from_slice(&chunk);
        }
        let mime_type = detect_mime(&bytes, &header)?;
        let id = Sha256::digest(&bytes).iter().map(|byte| format!("{byte:02x}")).collect::<String>();
        let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
        return Ok(json!({"id":id,"url":url.as_str(),"mimeType":mime_type,"dataURL":format!("data:{mime_type};base64,{encoded}")}));
    }
    Err("Image redirected too many times.".into())
}

#[tauri::command]
pub async fn research_fetch_image(url: String) -> Result<Value, String> {
    tokio::time::timeout(Duration::from_secs(25), download_asset(&url, mime)).await
        .map_err(|_| "Image download timed out.".to_string())?
}
