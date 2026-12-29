use std::time::Duration;

const UNAVAILABLE: &str = "Voice transcription unavailable now";
const MAX_BYTES: usize = 10 * 1024 * 1024;

fn public_error(stage: &str) -> String {
    match stage {
        "credential-access" | "credential-store" => "voice-credential-access".to_owned(),
        "credential-signing" if cfg!(debug_assertions) => "voice-development-signing".to_owned(),
        "credential-signing" => "voice-credential-signing".to_owned(),
        "credential-key" => "voice-credential-invalid".to_owned(),
        _ => UNAVAILABLE.to_owned(),
    }
}

#[tauri::command]
pub async fn voice_prepare(webview: tauri::Webview, authorize: bool) -> Result<(), String> {
    if !crate::webview_security::trusted_caller(&webview) {
        return Err(UNAVAILABLE.to_owned());
    }
    crate::installation_auth::prepare(authorize)
        .await
        .map_err(public_error)
}

async fn transcribe(id: &str, mime: &str, bytes: &[u8]) -> Result<Option<String>, &'static str> {
    if id.len() != 36
        || !id.bytes().enumerate().all(|(i, c)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                c == b'-'
            } else {
                c.is_ascii_hexdigit()
            }
        })
    {
        return Err("request-id");
    }
    if bytes.is_empty() || bytes.len() > MAX_BYTES {
        return Err("audio-size");
    }
    if !matches!(mime.split(';').next().unwrap_or("").trim(), "audio/wav") {
        return Err("audio-format");
    }
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(150))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "http-client")?;
    let mut response = crate::installation_auth::post(
        crate::installation_auth::Identity::Voice,
        &client,
        "/v1/voice/transcriptions",
        bytes.to_vec(),
        mime,
        Some(id),
    )
    .await?;
    if !response.status().is_success() {
        return Err("backend-status");
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| "backend-response")? {
        if body.len() + chunk.len() > 1024 * 1024 {
            return Err("backend-response-size");
        }
        body.extend_from_slice(&chunk);
    }
    let result: serde_json::Value = serde_json::from_slice(&body).map_err(|_| "backend-json")?;
    match result.get("text") {
        Some(serde_json::Value::Null) => Ok(None),
        Some(serde_json::Value::String(text)) => {
            Ok((!text.trim().is_empty()).then(|| text.clone()))
        }
        _ => Err("backend-text"),
    }
}

#[tauri::command]
pub async fn voice_transcribe(
    webview: tauri::Webview,
    request: tauri::ipc::Request<'_>,
) -> Result<Option<String>, String> {
    let result = async {
        if !crate::webview_security::trusted_caller(&webview) {
            return Err("untrusted-caller");
        }
        let id = request
            .headers()
            .get("x-voice-request-id")
            .and_then(|v| v.to_str().ok())
            .ok_or("request-id")?;
        let mime = request
            .headers()
            .get("x-voice-mime")
            .and_then(|v| v.to_str().ok())
            .ok_or("mime")?;
        let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
            return Err("body");
        };
        transcribe(id, mime, bytes).await
    }
    .await;
    result.map_err(|stage| {
        eprintln!("voice transcription failed: {stage}");
        public_error(stage)
    })
}
