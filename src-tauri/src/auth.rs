use crate::provider_runtime::Provider;
use crate::profile_cache::ProfileCache;
use serde::Serialize;
use serde_json::{Value, json};
use std::{path::PathBuf, process::Stdio, time::Duration};
use tauri::{Manager, State};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader, Lines},
    process::{Child, ChildStdin, ChildStdout, Command},
    sync::Mutex,
    time::{Instant, timeout},
};

#[derive(Default)]
pub struct CodexAuth(Mutex<Option<Client>>);

impl CodexAuth {
    // Reading local history must not start a new client or refresh credentials.
    pub(crate) async fn connected_for_usage(&self) -> bool {
        let mut slot = self.0.lock().await;
        let Some(client) = slot.as_mut() else { return false; };
        client.login.is_none() && client.rpc("account/read", json!({"refreshToken": false})).await
            .is_ok_and(|response| response["account"]["type"] == "chatgpt")
    }
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthStatus {
    connected: bool,
    pending: bool,
    email: Option<String>,
    name: Option<String>,
    plan: Option<String>,
    error: Option<String>,
}

struct Client {
    child: Child,
    stdin: ChildStdin,
    stdout: Lines<BufReader<ChildStdout>>,
    next_id: u64,
    login: Option<(String, Instant)>,
    login_error: Option<String>,
    profile_cache: ProfileCache,
}

// Both authentication and project sessions use Build's existing native credential store.
pub(crate) fn codex_command(home: &std::path::Path) -> Result<Command, String> {
    let mut command = codex_cli(home)?;
    command.arg("app-server");
    Ok(command)
}

pub(crate) fn codex_cli(home: &std::path::Path) -> Result<Command, String> {
    let mut command = Provider::Codex.command(home.parent().ok_or("Missing provider directory.")?)?;
    command.args(["-c", "cli_auth_credentials_store=\"keyring\"", "-c", "forced_login_method=\"chatgpt\""])
        .env("CODEX_HOME", home)
        .env_remove("OPENAI_API_KEY").env_remove("CODEX_API_KEY")
        .env_remove("CODEX_ACCESS_TOKEN").env_remove("OPENAI_BASE_URL");
    Ok(command)
}

impl Client {
    async fn start(home: PathBuf) -> Result<Self, String> {
        std::fs::create_dir_all(&home).map_err(|_| "Unable to create local Codex storage.")?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&home, std::fs::Permissions::from_mode(0o700))
                .map_err(|_| "Unable to secure local Codex storage.")?;
        }
        let mut command = codex_command(&home)?;
        command
            .current_dir(&home)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true);
        let mut child = command.spawn().map_err(|e| format!("Could not start Codex: {e}"))?;
        let stdin = child.stdin.take().ok_or("Unable to connect to Codex.")?;
        let stdout =
            BufReader::new(child.stdout.take().ok_or("Unable to connect to Codex.")?).lines();
        let mut client = Self {
            child,
            stdin,
            stdout,
            next_id: 0,
            login: None,
            login_error: None,
            profile_cache: ProfileCache::load(home.join("profile.json")),
        };
        client.rpc("initialize", json!({"clientInfo":{"name":"oneminute_build","title":"OneMinute Build","version":env!("CARGO_PKG_VERSION")},"capabilities":{"experimentalApi":true}})).await?;
        client.send(json!({"method":"initialized"})).await?;
        Ok(client)
    }

    async fn send(&mut self, message: Value) -> Result<(), String> {
        let mut bytes =
            serde_json::to_vec(&message).map_err(|_| "Unable to encode Codex request.")?;
        bytes.push(b'\n');
        self.stdin
            .write_all(&bytes)
            .await
            .map_err(|_| "Codex disconnected. Please retry.".to_string())
    }

    fn notification(&mut self, message: &Value) {
        if message["method"] == "account/login/completed" {
            let params = &message["params"];
            if self
                .login
                .as_ref()
                .is_some_and(|(id, _)| params["loginId"].as_str() == Some(id))
            {
                self.login = None;
                if params["success"] != true {
                    // Never forward raw provider errors: they can contain sensitive context.
                    self.login_error = Some("Sign-in failed or secure credential storage was unavailable. Please retry and allow access to your OS keychain.".into());
                }
            }
        }
    }

    async fn rpc(&mut self, method: &str, params: Value) -> Result<Value, String> {
        self.next_id += 1;
        let id = self.next_id;
        let result = timeout(Duration::from_secs(30), async {
            self.send(json!({"id":id,"method":method,"params":params})).await?;
            loop {
                let line = self.stdout.next_line().await.map_err(|_| "Unable to read from Codex.")?
                    .ok_or("Codex disconnected. Please retry.")?;
                let message: Value = serde_json::from_str(&line).map_err(|_| "Invalid response from Codex.")?;
                if message["id"].as_u64() == Some(id) {
                    if message.get("error").is_some() {
                        return Err("Codex could not complete the request. Check that the CLI is up to date and your OS keychain is available.".into());
                    }
                    return message.get("result").cloned().ok_or("Missing Codex response.".into());
                }
                self.notification(&message);
            }
        }).await;
        match result {
            Ok(value) => value,
            Err(_) => {
                let _ = self.child.kill().await;
                Err("Codex timed out. Please retry.".into())
            }
        }
    }

    async fn cancel(&mut self) -> Result<(), String> {
        if let Some((id, _)) = self.login.take() {
            self.rpc("account/login/cancel", json!({"loginId":id}))
                .await?;
        }
        self.login_error = None;
        Ok(())
    }

    async fn display_name(&mut self, email: Option<&str>) -> Option<String> {
        if let Some(name) = self.profile_cache.get(email) {
            return name;
        }
        // Metadata lookup must not delay login indefinitely or terminate the auth process.
        let response = timeout(
            Duration::from_secs(3),
            self.rpc(
                "accountSession/list",
                json!({"refreshWorkspaceMetadata": false}),
            ),
        )
        .await;
        let (name, ttl) = match response {
            Ok(Ok(value)) => {
                let name = active_display_name(&value, email);
                let ttl = if name.is_some() { 24 * 60 * 60 } else { 5 * 60 };
                (name, ttl)
            }
            _ => (None, 5 * 60),
        };
        self.profile_cache.store(email, name.clone(), ttl);
        name
    }

    async fn status(&mut self) -> Result<AuthStatus, String> {
        if self
            .login
            .as_ref()
            .is_some_and(|(_, start)| start.elapsed() > Duration::from_secs(600))
        {
            self.cancel().await?;
            self.login_error = Some("Sign-in expired. Please try again.".into());
        }
        let response = self
            .rpc(
                "account/read",
                json!({"refreshToken": self.login.is_none()}),
            )
            .await?;
        let account = &response["account"];
        let connected = account["type"] == "chatgpt";
        if connected {
            self.login = None;
            self.login_error = None;
        }
        let email = if connected {
            account["email"].as_str()
        } else {
            None
        };
        let name = if connected {
            self.display_name(email).await
        } else {
            self.profile_cache.clear();
            None
        };
        Ok(AuthStatus {
            connected,
            pending: self.login.is_some(),
            email: email.map(str::to_owned),
            name,
            plan: if connected {
                account["planType"].as_str().map(str::to_owned)
            } else {
                None
            },
            error: self.login_error.take(),
        })
    }
}

fn active_display_name(response: &Value, email: Option<&str>) -> Option<String> {
    let active_id = response["activeSessionId"].as_str()?;
    let session = response["sessions"].as_array()?.iter().find(|session| {
        session["sessionId"].as_str() == Some(active_id) && session["email"].as_str() == email
    })?;
    session["displayName"]
        .as_str()
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .map(str::to_owned)
}

fn trusted_auth_url(raw: &str) -> bool {
    let Ok(url) = tauri::Url::parse(raw) else {
        return false;
    };
    url.scheme() == "https"
        && url.username().is_empty()
        && url.password().is_none()
        && url.port_or_known_default() == Some(443)
        && matches!(
            url.host_str(),
            Some("auth.openai.com" | "auth0.openai.com" | "chatgpt.com")
        )
}

async fn ensure_client<'a>(
    slot: &'a mut Option<Client>,
    app: &tauri::AppHandle,
) -> Result<&'a mut Client, String> {
    let running = slot
        .as_mut()
        .is_some_and(|client| matches!(client.child.try_wait(), Ok(None)));
    if !running {
        *slot = None;
        let home = app
            .path()
            .app_local_data_dir()
            .map_err(|_| "Unable to locate application storage.")?
            .join("codex");
        *slot = Some(Client::start(home).await?);
    }
    slot.as_mut().ok_or("Codex is unavailable.".into())
}

#[tauri::command]
pub async fn codex_models(app: tauri::AppHandle, state: State<'_, CodexAuth>) -> Result<Vec<crate::harness_models::HarnessModel>, String> {
    let mut slot = state.0.lock().await;
    let client = ensure_client(&mut slot, &app).await?;
    let mut models = Vec::new();
    let mut cursor = Value::Null;
    let mut seen = std::collections::HashSet::new();
    loop {
        let response = client.rpc("model/list", json!({"limit":100,"cursor":cursor,"includeHidden":false})).await?;
        models.extend(crate::harness_models::normalize_models("codex", &response["data"])?);
        match response["nextCursor"].as_str() {
            Some(next) if seen.insert(next.to_owned()) => cursor = json!(next),
            Some(_) => return Err("Codex returned a repeated model-list cursor.".into()),
            None => return Ok(models),
        }
    }
}

#[tauri::command]
pub async fn codex_plan_limits(app: tauri::AppHandle, state: State<'_, CodexAuth>) -> Result<Value, String> {
    let mut slot = state.0.lock().await;
    let client = ensure_client(&mut slot, &app).await?;
    let response = client.rpc("account/rateLimits/read", Value::Null).await?;
    Ok(response["rateLimits"].clone())
}

#[tauri::command]
pub async fn codex_auth_status(
    app: tauri::AppHandle,
    state: State<'_, CodexAuth>,
) -> Result<AuthStatus, String> {
    let mut slot = state.0.lock().await;
    let base = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    if slot.is_none() && Provider::Codex.executable(&base).is_none() {
        return Ok(AuthStatus::default());
    }
    ensure_client(&mut slot, &app).await?.status().await
}

#[tauri::command]
pub async fn codex_login(
    app: tauri::AppHandle,
    state: State<'_, CodexAuth>,
) -> Result<AuthStatus, String> {
    let mut slot = state.0.lock().await;
    let base = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    Provider::Codex.ensure(&app, &base).await?;
    let client = ensure_client(&mut slot, &app).await?;
    let status = client.status().await?;
    if status.connected || status.pending {
        return Ok(status);
    }
    client.login_error = None;
    let response = client
        .rpc("account/login/start", json!({"type":"chatgpt"}))
        .await?;
    let id = response["loginId"]
        .as_str()
        .ok_or("Codex returned no login identifier.")?
        .to_owned();
    client.login = Some((id, Instant::now()));
    let url = response["authUrl"]
        .as_str()
        .filter(|url| trusted_auth_url(url));
    let Some(url) = url else {
        client.cancel().await?;
        return Err("Codex returned an untrusted login address.".into());
    };
    if crate::native_ui::open_url(&app, url).is_err() {
        client.cancel().await?;
        return Err("Unable to open your default browser. Please retry.".into());
    }
    client.status().await
}

#[tauri::command]
pub async fn codex_cancel_login(state: State<'_, CodexAuth>) -> Result<(), String> {
    let mut slot = state.0.lock().await;
    if let Some(client) = slot.as_mut() {
        client.cancel().await?;
    }
    Ok(())
}

#[tauri::command]
pub async fn codex_logout(
    app: tauri::AppHandle,
    state: State<'_, CodexAuth>,
) -> Result<(), String> {
    let mut slot = state.0.lock().await;
    let client = ensure_client(&mut slot, &app).await?;
    client.cancel().await?;
    client.rpc("account/logout", json!({})).await?;
    client.profile_cache.clear();
    Ok(())
}
