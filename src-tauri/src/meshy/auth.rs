// Only the native process handles OAuth secrets. The webview gets a connection status.
use super::{RESOURCE, client};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    path::PathBuf,
    sync::OnceLock,
    time::{Duration, SystemTime},
};
use tauri::Manager;
mod store;
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    net::TcpListener,
    sync::Mutex,
    time::timeout,
};

const TOKEN: &str = "https://api.meshy.ai/openapi/oauth/token";
const REGISTER: &str = "https://api.meshy.ai/openapi/oauth/register";
const AUTHORIZE: &str = "https://www.meshy.ai/oauth/authorize";
const RECONNECT: &str = "Connect Meshy to continue.";
static SESSION: Mutex<Option<Session>> = Mutex::const_new(None);
static DIRECTORY: OnceLock<PathBuf> = OnceLock::new();

pub async fn restore(app: &tauri::AppHandle) -> Result<(), String> {
    let mut session = SESSION.lock().await;
    if DIRECTORY.get().is_none() {
        let dir = app
            .path()
            .app_local_data_dir()
            .map_err(|_| "Meshy session folder unavailable.")?
            .join("meshy");
        *session = match store::load(&dir) {
            Ok(saved) => saved,
            Err(error)
                if error.kind() == std::io::ErrorKind::InvalidData
                    || error.kind() == std::io::ErrorKind::NotFound =>
            {
                None
            }
            Err(_) => return Err("Could not read the saved Meshy connection.".into()),
        };
        let _ = DIRECTORY.set(dir);
    }
    Ok(())
}

#[derive(serde::Serialize, serde::Deserialize)]
struct Session {
    client_id: String,
    access_token: String,
    refresh_token: Option<String>,
    expires_at: SystemTime,
}

impl Session {
    fn from_response(
        client_id: String,
        response: &Value,
        previous: Option<&Session>,
    ) -> Result<Self, String> {
        let access_token = response["access_token"]
            .as_str()
            .filter(|s| !s.is_empty())
            .ok_or(RECONNECT)?;
        let refresh_token = response["refresh_token"]
            .as_str()
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
            .or_else(|| previous.and_then(|s| s.refresh_token.clone()));
        let seconds = response["expires_in"].as_u64().unwrap_or(3600).min(86400);
        Ok(Self {
            client_id,
            access_token: access_token.to_owned(),
            refresh_token,
            expires_at: SystemTime::now() + Duration::from_secs(seconds - (seconds / 2).min(30)),
        })
    }
}

fn random() -> Result<String, String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|_| "Secure sign-in unavailable.")?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

async fn login(app: &tauri::AppHandle) -> Result<(String, Vec<(&'static str, String)>), String> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|_| "Cannot start the Meshy sign-in callback.")?;
    let addr = listener
        .local_addr()
        .map_err(|_| "No local callback address.")?;
    let redirect = format!("http://{addr}/callback");
    let registration: Value = client()?
        .post(REGISTER)
        .json(&json!({
            "client_name":"OneMinute Build","redirect_uris":[redirect],
            "token_endpoint_auth_method":"none","response_types":["code"],
            "grant_types":["authorization_code","refresh_token"]
        }))
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|_| "Meshy could not register this device.")?
        .json()
        .await
        .map_err(|_| "Invalid Meshy registration.")?;
    let id = registration["client_id"]
        .as_str()
        .ok_or("Missing Meshy client ID.")?;
    let state = random()?;
    let verifier = random()?;
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let url = reqwest::Url::parse_with_params(
        AUTHORIZE,
        [
            ("client_id", id),
            ("response_type", "code"),
            ("redirect_uri", &redirect),
            ("code_challenge", &challenge),
            ("code_challenge_method", "S256"),
            ("state", &state),
            ("resource", RESOURCE),
        ],
    )
    .map_err(|_| "Could not prepare Meshy sign-in.")?;
    crate::native_ui::open_url(app, url.as_str())
        .map_err(|_| "Cannot open the browser for Meshy.")?;
    loop {
        let (mut socket, _) = listener
            .accept()
            .await
            .map_err(|_| "Meshy sign-in interrupted.")?;
        let mut line = String::new();
        use tokio::io::AsyncReadExt;
        let mut reader = BufReader::new((&mut socket).take(8192));
        if !matches!(
            timeout(Duration::from_secs(3), reader.read_line(&mut line)).await,
            Ok(Ok(_))
        ) {
            continue;
        }
        let Some(path) = line
            .strip_prefix("GET ")
            .and_then(|s| s.split_whitespace().next())
            .filter(|s| s.starts_with("/callback?"))
        else {
            continue;
        };
        let Ok(callback) = reqwest::Url::parse(&format!("http://{addr}{path}")) else {
            continue;
        };
        let param = |name: &str| {
            callback
                .query_pairs()
                .find(|(k, _)| k == name)
                .map(|(_, v)| v.into_owned())
        };
        if param("state").as_deref() != Some(&state)
            || param("iss").is_some_and(|s| s != "https://api.meshy.ai")
        {
            continue;
        }
        let _ = socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nCache-Control: no-store\r\nConnection: close\r\n\r\nReturn to OneMinute Build to continue. You can close this tab.").await;
        let code = param("code").ok_or("Meshy sign-in cancelled.")?;
        return Ok((
            id.to_owned(),
            vec![
                ("grant_type", "authorization_code".into()),
                ("code", code),
                ("redirect_uri", redirect),
                ("code_verifier", verifier),
            ],
        ));
    }
}

pub async fn token(app: Option<&tauri::AppHandle>) -> Result<String, String> {
    let mut session = SESSION.lock().await;
    if let Some(current) = session
        .as_ref()
        .filter(|s| s.expires_at > SystemTime::now())
    {
        return Ok(current.access_token.clone());
    }
    // Even an explicit connection request reuses an existing refresh grant first.
    let previous = session.as_ref().filter(|s| s.refresh_token.is_some());
    let (client_id, mut form) = if let Some(current) = previous {
        (
            current.client_id.clone(),
            vec![
                ("grant_type", "refresh_token".into()),
                ("refresh_token", current.refresh_token.clone().unwrap()),
            ],
        )
    } else {
        let app = app.ok_or(RECONNECT)?;
        timeout(Duration::from_secs(180), login(app))
            .await
            .map_err(|_| "Meshy sign-in timed out.")??
    };
    form.extend([
        ("client_id", client_id.clone()),
        ("resource", RESOURCE.to_owned()),
    ]);
    let response = client()?
        .post(TOKEN)
        .form(&form)
        .send()
        .await
        .map_err(|_| "Cannot reach Meshy.")?;
    let status = response.status();
    let data: Value = response
        .json()
        .await
        .map_err(|_| "Meshy authentication is temporarily unavailable. Retry later.")?;
    if !status.is_success() {
        if status.is_client_error()
            && matches!(
                data["error"].as_str(),
                Some("invalid_grant" | "invalid_client")
            )
        {
            *session = None;
            if let Some(dir) = DIRECTORY.get() {
                store::clear(dir);
            }
            return Err(RECONNECT.into());
        }
        return Err("Meshy authentication is temporarily unavailable. Retry later.".into());
    }
    let next = Session::from_response(client_id, &data, previous)?;
    let key = next.access_token.clone();
    let saved = DIRECTORY.get().map(|dir| store::save(dir, &next));
    *session = Some(next);
    if matches!(saved, Some(Err(_))) {
        return Err(
            "Connected, but the Meshy session could not be saved. Retry to continue this session."
                .into(),
        );
    }
    Ok(key)
}

pub async fn invalidate(rejected: &str) {
    let mut session = SESSION.lock().await;
    if let Some(current) = session.as_mut().filter(|s| s.access_token == rejected) {
        // A rejected access token does not revoke the refresh grant.
        current.expires_at = SystemTime::UNIX_EPOCH;
        if let Some(dir) = DIRECTORY.get() {
            let _ = store::save(dir, current);
        }
    }
}
