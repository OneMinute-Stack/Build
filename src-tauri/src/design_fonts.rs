//! Font assets share the bounded, credential-free public download transport.
use serde_json::Value;
use std::time::Duration;

fn font_mime(bytes: &[u8], _header: &str) -> Result<&'static str, String> {
    if bytes.len() >= 48 && bytes.starts_with(b"wOF2") { return Ok("font/woff2"); }
    if bytes.len() >= 44 && bytes.starts_with(b"wOFF") { return Ok("font/woff"); }
    if bytes.len() >= 12 && bytes.starts_with(b"OTTO") { return Ok("font/otf"); }
    if bytes.len() >= 12 && (bytes.starts_with(b"\x00\x01\x00\x00") || bytes.starts_with(b"true")) { return Ok("font/ttf"); }
    Err("The URL did not return a WOFF2, WOFF, TTF or OTF font. Use a direct font-file URL, not a stylesheet or webpage.".into())
}

#[tauri::command]
pub async fn designs_fetch_font(url: String) -> Result<Value, String> {
    tokio::time::timeout(Duration::from_secs(25), crate::research_image_download::download_asset(&url, font_mime)).await
        .map_err(|_| "Font download timed out.".to_string())?
        .map_err(|message| message.replace("Image", "Font").replace("image", "font"))
}
