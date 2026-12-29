use crate::harness_models::HarnessModel;
use crate::known::Known;
use crate::provider_install::ensure;
use crate::provider_login::{Attempt, BROWSER_LIMIT, Login, Progress, Step, finish};
use crate::provider_runtime::{ACCOUNT_FRESH, MODELS_FRESH, Provider};
use crate::profile_cache::ProfileCache;
use serde::Serialize;
use serde_json::{Value, json};
use std::{path::PathBuf, process::Stdio, sync::Arc, time::Duration};
use tauri::{Manager, State};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader, Lines},
    process::{Child, ChildStdin, ChildStdout, Command},
    sync::Mutex,
    time::{Instant, timeout},
};

type Slot = Arc<Mutex<Option<Client>>>;

const TOO_OLD: &str = "The Codex on this computer is too old. Connect it again to install the current version.";

pub struct CodexAuth {
    client: Slot,
    login: Login,
    account: Known<AuthStatus>,
    models: Known<Vec<HarnessModel>>,
}

impl Default for CodexAuth {
    fn default() -> Self {
        Self { client: Slot::default(), login: Login::default(), account: Known::new(ACCOUNT_FRESH), models: Known::new(MODELS_FRESH) }
    }
}

impl CodexAuth {
    async fn status(&self, app: &tauri::AppHandle, again: bool) -> Result<AuthStatus, String> {
        let ask = || async {
            let mut slot = self.client.lock().await;
            if slot.is_none() && Provider::Codex.executable(&base(app)?).is_none() {
                return Ok(AuthStatus::default());
            }
            let status = match ensure_client(&mut slot, app).await {
                Ok(client) => client.status().await,
                Err(error) => Err(error),
            };
            release(&mut slot).await;
            status
        };
        let status = self.account.read(again, ask, || self.changed(app)).await?;
        Ok(AuthStatus { checked_at: self.account.checked_at(), ..status })
    }
    pub(crate) async fn updated(&self, app: &tauri::AppHandle) {
        // Only retire the account client. Each running conversation owns its own process.
        let mut slot = self.client.lock().await;
        if let Some(client) = slot.as_mut() { client.retired = true; }
        self.account.forget();
        self.changed(app);
    }
    fn changed(&self, app: &tauri::AppHandle) {
        self.models.forget();
        Provider::Codex.account_changed(app);
    }
    // Reading local history must not start a new client or refresh credentials.
    pub(crate) async fn connected_for_usage(&self) -> bool {
        if self.login.progress().is_some() { return false; }
        let mut slot = self.client.lock().await;
        let Some(client) = slot.as_mut() else { return false; };
        client.rpc("account/read", json!({"refreshToken": false})).await
            .is_ok_and(|response| response["account"]["type"] == "chatgpt")
    }
}

async fn stop(slot: &mut Option<Client>) {
    if let Some(Client { mut child, stdin, .. }) = slot.take() {
        // Codex saves its state and leaves when its input closes.
        drop(stdin);
        finish(&mut child).await;
    }
}

/// Codex only stays in the background while someone is signed in.
async fn release(slot: &mut Option<Client>) {
    if slot.as_ref().is_some_and(|client| !client.connected) {
        stop(slot).await;
    }
}

#[derive(Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthStatus {
    runtime: Option<String>,
    connected: bool,
    pending: bool,
    progress: Option<Progress>,
    email: Option<String>,
    name: Option<String>,
    plan: Option<String>,
    error: Option<String>,
    checked_at: Option<u64>,
}

struct Client {
    runtime: String,
    retired: bool,
    child: Child,
    stdin: ChildStdin,
    stdout: Lines<BufReader<ChildStdout>>,
    next_id: u64,
    connected: bool,
    login: Option<String>,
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
        let runtime = crate::provider_runtime::runtime_id(command.as_std().get_program());
        let mut child = command.spawn().map_err(|e| format!("Could not start Codex: {e}"))?;
        let stdin = child.stdin.take().ok_or("Unable to connect to Codex.")?;
        let stdout =
            BufReader::new(child.stdout.take().ok_or("Unable to connect to Codex.")?).lines();
        let mut client = Self {
            runtime, retired: false,
            child,
            stdin,
            stdout,
            next_id: 0,
            connected: false,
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
                .is_some_and(|id| params["loginId"].as_str() == Some(id))
            {
                self.login = None;
                if params["success"] != true {
                    // Never forward raw provider errors: they can contain sensitive context.
                    let declined = params["error"].as_str().is_some_and(|error| error.contains("access_denied"));
                    self.login_error = Some(if declined { "The ChatGPT sign-in was declined in your browser. Try again to connect." }
                        else { "The ChatGPT sign-in failed. If your computer asks whether Build may save the login, allow it, then try again." }.into());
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
                    if let Some(error) = message.get("error") {
                        if error["code"] == -32601 || error["message"].as_str().is_some_and(|text| text.contains("unknown variant")) {
                            return Err(TOO_OLD.into());
                        }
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
        let response = self
            .rpc(
                "account/read",
                json!({"refreshToken": self.login.is_none()}),
            )
            .await?;
        let account = &response["account"];
        let connected = account["type"] == "chatgpt";
        self.connected = connected;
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
            runtime: Some(self.runtime.clone()),
            connected,
            email: email.map(str::to_owned),
            name,
            plan: if connected {
                account["planType"].as_str().map(str::to_owned)
            } else {
                None
            },
            ..AuthStatus::default()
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
    if slot.as_ref().is_some_and(|client| client.retired && client.login.is_none()) { stop(slot).await; }
    let running = slot
        .as_mut()
        .is_some_and(|client| matches!(client.child.try_wait(), Ok(None)));
    if !running {
        *slot = None;
        *slot = Some(Client::start(base(app)?.join("codex")).await?);
    }
    slot.as_mut().ok_or("Codex is unavailable.".into())
}

fn base(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path().app_local_data_dir().map_err(|_| "Unable to locate application storage.".into())
}

async fn list_models(client: &mut Client) -> Result<Vec<HarnessModel>, String> {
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
pub async fn codex_models(app: tauri::AppHandle, state: State<'_, CodexAuth>, again: Option<bool>) -> Result<Vec<HarnessModel>, String> {
    let ask = || async {
        let mut slot = state.client.lock().await;
        let models = list_models(ensure_client(&mut slot, &app).await?).await;
        release(&mut slot).await;
        models
    };
    state.models.read(again.unwrap_or_default(), ask, || {}).await
}

#[tauri::command]
pub async fn codex_plan_limits(app: tauri::AppHandle, state: State<'_, CodexAuth>) -> Result<Value, String> {
    let mut slot = state.client.lock().await;
    let response = ensure_client(&mut slot, &app).await?.rpc("account/rateLimits/read", Value::Null).await;
    release(&mut slot).await;
    Ok(response?["rateLimits"].clone())
}

#[tauri::command]
pub async fn codex_auth_status(
    app: tauri::AppHandle,
    state: State<'_, CodexAuth>,
    again: Option<bool>,
) -> Result<AuthStatus, String> {
    // Never wait for a download or the browser here: every window asks this.
    if let Some(progress) = state.login.progress() {
        return Ok(AuthStatus { pending: true, progress: Some(progress), ..AuthStatus::default() });
    }
    let error = state.login.error();
    match state.status(&app, again.unwrap_or_default()).await {
        Ok(status) => Ok(AuthStatus { error: error.filter(|_| !status.connected), ..status }),
        // The reason why signing in failed says more than a second failure.
        Err(_) if error.is_some() => Ok(AuthStatus { error, ..AuthStatus::default() }),
        Err(error) => Err(error),
    }
}

/// Find or install a Codex that works, then wait until the browser sign-in ends.
async fn sign_in(app: &tauri::AppHandle, slot: &Slot, attempt: Attempt) -> Result<(), String> {
    let base = base(app)?;
    let mut result = ensure(Provider::Codex, app, &base, &attempt, || open_client(app, slot)).await;
    if result.is_ok() {
        result = tokio::select! {
            result = browser_sign_in(app, slot, &attempt) => result,
            _ = attempt.stopped() => Err(String::new()),
        };
    }
    if result.is_err() {
        stop(&mut *slot.lock().await).await;
    }
    result
}

/// Starts Codex. A version that is too old cannot answer what the sign-in asks first.
async fn open_client(app: &tauri::AppHandle, slot: &Slot) -> Result<(), String> {
    let mut slot = slot.lock().await;
    let result = match ensure_client(&mut slot, app).await {
        // Other problems, such as a locked keychain, say nothing about the program.
        Ok(client) => client.status().await.map(|_| ()).or_else(|error| if error == TOO_OLD { Err(error) } else { Ok(()) }),
        Err(error) => Err(error),
    };
    if result.is_err() {
        stop(&mut slot).await;
    }
    result
}

async fn browser_sign_in(app: &tauri::AppHandle, slot: &Slot, attempt: &Attempt) -> Result<(), String> {
    let url = {
        let mut slot = slot.lock().await;
        let client = ensure_client(&mut slot, app).await?;
        if client.status().await?.connected {
            return Ok(());
        }
        client.login_error = None;
        let response = client.rpc("account/login/start", json!({"type":"chatgpt"})).await?;
        client.login = Some(response["loginId"].as_str().ok_or("Codex returned no login identifier.")?.to_owned());
        let url = response["authUrl"]
            .as_str()
            .filter(|url| trusted_auth_url(url))
            .ok_or("Codex returned an untrusted login address.")?;
        // If this fails, the user can still copy the link.
        let _ = crate::native_ui::open_url(app, url);
        url.to_owned()
    };
    attempt.report(Progress { link: Some(url), ..Step::Browser.into() });
    let started = Instant::now();
    while started.elapsed() < BROWSER_LIMIT {
        tokio::time::sleep(Duration::from_secs(1)).await;
        let mut slot = slot.lock().await;
        let client = slot.as_mut().ok_or("Codex stopped before the sign-in finished. Please retry.")?;
        if client.status().await?.connected {
            return Ok(());
        }
        if let Some(error) = client.login_error.take() {
            return Err(error);
        }
    }
    Err("The ChatGPT sign-in wasn’t finished within 10 minutes. Try again.".into())
}

#[tauri::command]
pub async fn codex_login(
    app: tauri::AppHandle,
    state: State<'_, CodexAuth>,
) -> Result<AuthStatus, String> {
    let handle = app.clone();
    state.login.begin(|attempt| async move {
        let state = handle.state::<CodexAuth>();
        let result = sign_in(&handle, &state.client, attempt).await;
        state.account.forget();
        state.changed(&handle);
        result
    }).await;
    Provider::Codex.account_changed(&app);
    Ok(AuthStatus { pending: true, progress: state.login.progress(), ..AuthStatus::default() })
}

#[tauri::command]
pub async fn codex_cancel_login(state: State<'_, CodexAuth>) -> Result<(), String> {
    state.login.cancel().await;
    Ok(())
}

#[tauri::command]
pub async fn codex_logout(
    app: tauri::AppHandle,
    state: State<'_, CodexAuth>,
) -> Result<(), String> {
    state.login.cancel().await;
    let result = sign_out(&app, &state.client).await;
    state.account.forget();
    state.changed(&app);
    result
}

async fn sign_out(app: &tauri::AppHandle, slot: &Slot) -> Result<(), String> {
    let mut slot = slot.lock().await;
    let client = ensure_client(&mut slot, app).await?;
    let result = client.rpc("account/logout", json!({})).await;
    if result.is_ok() {
        client.connected = false;
        client.profile_cache.clear();
    }
    release(&mut slot).await;
    result.map(|_| ())
}
