//! Native Claude Code authentication. Never read or copy its credential files.
use crate::harness_models::HarnessModel;
use crate::known::Known;
use crate::provider_install::ensure;
use crate::provider_login::{Attempt, BROWSER_LIMIT, Login, Progress, Step, finish};
use crate::provider_runtime::{ACCOUNT_FRESH, MODELS_FRESH, Provider};
use serde::Serialize;
use serde_json::{Value, json};
use std::{path::PathBuf, process::Stdio, time::Duration};
use tauri::{Manager, State};
use tokio::{io::{AsyncBufReadExt, AsyncWriteExt, BufReader}, process::Command, time::sleep};

pub struct ClaudeAuth {
    login: Login,
    account: Known<Status>,
    pub(crate) models: Known<Vec<HarnessModel>>,
}

impl Default for ClaudeAuth {
    fn default() -> Self {
        Self { login: Login::default(), account: Known::new(ACCOUNT_FRESH), models: Known::new(MODELS_FRESH) }
    }
}

impl ClaudeAuth {
    /// The only place that asks Claude Code who is signed in.
    async fn status(&self, app: &tauri::AppHandle, again: bool) -> Result<Status, String> {
        if executable(app)?.is_none() { return Ok(Status::default()); }
        if crate::profile::claude_disabled(app)? { return Ok(Status { installed: true, ..Status::default() }); }
        let status = self.account.read(again, || read_status(app), || self.changed(app)).await?;
        Ok(Status { checked_at: self.account.checked_at(), ..status })
    }
    pub(crate) fn updated(&self, app: &tauri::AppHandle) {
        self.account.forget();
        self.changed(app);
    }
    fn changed(&self, app: &tauri::AppHandle) {
        self.models.forget();
        Provider::Claude.account_changed(app);
    }
    pub(crate) async fn connected_for_usage(&self, app: &tauri::AppHandle) -> bool {
        self.login.progress().is_none() && self.status(app, false).await.is_ok_and(|status| status.connected)
    }
    /// Tells our helper what Build already knows, so it does not ask Claude Code as well.
    pub(crate) async fn share(&self, app: &tauri::AppHandle, command: &mut Command) -> Result<(), String> {
        let status = self.status(app, false).await?;
        command.env("BUILD_CLAUDE_ACCOUNT", json!({
            "loggedIn": status.connected, "authMethod": status.auth_method, "subscriptionType": status.subscription_type,
        }).to_string());
        Ok(())
    }
}

const UNREADABLE: &str = "The Claude Code on this computer is too old or damaged. Connect it again to install the current version.";

#[derive(Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    connected: bool,
    pending: bool,
    progress: Option<Progress>,
    installed: bool,
    outdated: bool,
    runtime: Option<String>,
    email: Option<String>,
    auth_method: Option<String>,
    subscription_type: Option<String>,
    error: Option<String>,
    checked_at: Option<u64>,
}

// Preserve Build's existing native history. Login, metadata and agent execution
// all use this directory; only the official CLI manages credentials inside it.
pub(crate) fn configure(app: &tauri::AppHandle, command: &mut Command) -> Result<(), String> {
    let home = app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("claude");
    std::fs::create_dir_all(&home).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&home, std::fs::Permissions::from_mode(0o700)).map_err(|e| e.to_string())?;
    }
    command.env("CLAUDE_CONFIG_DIR", &home)
        .env("CLAUDE_AGENT_SDK_CLIENT_APP", "oneminute-build")
        .env_remove("CLAUDECODE").env_remove("CLAUDE_CODE_SESSION_ID")
        .env_remove("CLAUDE_CODE_PARENT_SESSION_ID");
    Ok(())
}

pub(crate) fn executable(app: &tauri::AppHandle) -> Result<Option<PathBuf>, String> {
    let base = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    Ok(Provider::Claude.executable(&base))
}

fn command(app: &tauri::AppHandle, args: &[&str]) -> Result<Command, String> {
    let base = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    let mut command = Provider::Claude.command(&base)?;
    configure(app, &mut command)?;
    command.args(args).stdin(Stdio::null()).stderr(Stdio::null());
    Ok(command)
}

/// Claude Code's own sign-in ignores a closed input. This helper ends it when Build
/// goes away, and stops only Claude Code: it may have started the user's browser. It also
/// passes on the sign-in link and the code from that page.
fn attached(app: &tauri::AppHandle, command: &Command) -> Result<Command, String> {
    let command = command.as_std();
    let mut helper = crate::provider_runtime::node()?;
    helper.arg(crate::provider_runtime::script(app, "run-attached.mjs")?).arg(command.get_program()).args(command.get_args());
    for (name, value) in command.get_envs() {
        match value { Some(value) => helper.env(name, value), None => helper.env_remove(name) };
    }
    helper.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true);
    Ok(helper)
}

fn status_from_json(value: &Value, success: bool) -> Status {
    Status {
        installed: true, connected: success && value["loggedIn"] == true,
        email: value["email"].as_str().map(str::to_owned),
        auth_method: value["authMethod"].as_str().map(str::to_owned),
        subscription_type: value["subscriptionType"].as_str().map(str::to_owned),
        ..Status::default()
    }
}

// Older programs can sign in successfully but resolve Opus and Sonnet to 5.5.
// https://code.claude.com/docs/en/model-config requires 2.1.354 for 5.6.
fn outdated(version: &str) -> bool {
    crate::provider_runtime::release(version).is_some_and(|value| value < [2, 1, 354])
}

async fn read_status(app: &tauri::AppHandle) -> Result<Status, String> {
    let auth = command(app, &["auth", "status", "--json"])?;
    let base = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    let program = std::path::Path::new(auth.as_std().get_program());
    let managed = program.starts_with(base.join("providers"));
    let runtime = crate::provider_runtime::runtime_id(program.as_os_str());
    let output = crate::background::output(auth, Duration::from_secs(15)).await.map_err(|error| match error.kind() {
        std::io::ErrorKind::TimedOut => "Claude Code authentication status timed out.",
        _ => UNREADABLE,
    })?;
    let value: Value = serde_json::from_slice(&output.stdout).map_err(|_| UNREADABLE)?;
    let mut status = status_from_json(&value, output.status.success());
    status.runtime = Some(runtime);
    if !managed {
        // Only check external installations, as part of the shared account lookup.
        // An unrecognized version must not displace a working installation.
        let version = command(app, &["--version"])?;
        status.outdated = crate::background::output(version, Duration::from_secs(5)).await
            .is_ok_and(|output| output.status.success() && outdated(&String::from_utf8_lossy(&output.stdout)));
    }
    Ok(status)
}

#[tauri::command]
pub async fn claude_auth_status(app: tauri::AppHandle, state: State<'_, ClaudeAuth>, again: Option<bool>) -> Result<Status, String> {
    // Never wait for a download or the browser here: every window asks this.
    if let Some(progress) = state.login.progress() {
        return Ok(Status { pending: true, progress: Some(progress), installed: executable(&app)?.is_some(), ..Status::default() });
    }
    let error = state.login.error();
    match state.status(&app, again.unwrap_or_default()).await {
        Ok(status) => Ok(Status { error, ..status }),
        // The reason why signing in failed says more than a second failure.
        Err(_) if error.is_some() => Ok(Status { error, ..Status::default() }),
        Err(error) => Err(error),
    }
}

/// A page that Claude Code asks the user to open. Everything else it prints stays here.
fn sign_in_link(line: &str) -> Option<String> {
    line.split_whitespace().find_map(|word| {
        let url = tauri::Url::parse(word).ok()?;
        let host = url.host_str()?;
        let trusted = ["claude.ai", "claude.com", "anthropic.com"].iter()
            .any(|domain| host == *domain || host.strip_suffix(domain).is_some_and(|rest| rest.ends_with('.')));
        (url.scheme() == "https" && trusted && url.username().is_empty() && url.password().is_none()
            && url.port().is_none()).then(|| word.to_owned())
    })
}

/// Find or install a Claude Code that works, then wait until its own sign-in ends.
async fn sign_in(app: &tauri::AppHandle, state: &ClaudeAuth, attempt: Attempt) -> Result<(), String> {
    let base = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    let status = ensure(Provider::Claude, app, &base, &attempt, || async {
        let status = state.status(app, true).await?;
        if status.outdated { return Err(UNREADABLE.to_owned()); }
        Ok(status)
    }).await.map_err(|error| if error == UNREADABLE {
        "Claude Code is installed, but it couldn’t start. Check that your antivirus software allows it, then try again.".into()
    } else { error })?;
    if status.connected && status.auth_method.as_deref() == Some("claude.ai") { return Ok(()); }
    let mut child = attached(app, &command(app, &["auth", "login"])?)?.spawn().map_err(|e| format!("Unable to open Claude Code sign-in: {e}"))?;
    // Waiting closes the input of a child that still owns it, which would end the sign-in.
    let mut input = child.stdin.take().ok_or("Unable to connect to Claude Code.")?;
    let mut lines = BufReader::new(child.stdout.take().ok_or("Unable to connect to Claude Code.")?).lines();
    let mut codes = attempt.codes();
    attempt.report(Step::Browser);
    let mut reading = true;
    let mut verifying = false;
    let expired = sleep(BROWSER_LIMIT);
    tokio::pin!(expired);
    let result = loop {
        tokio::select! {
            line = lines.next_line(), if reading => match line {
                Ok(Some(line)) => if let Some(link) = sign_in_link(&line).filter(|_| !verifying) {
                    attempt.report(Progress { link: Some(link), ..Step::Browser.into() });
                },
                _ => reading = false,
            },
            Some(code) = codes.recv() => {
                verifying = true;
                attempt.report(Step::Verifying);
                // If this fails, Claude Code has ended, which is handled below.
                let _ = input.write_all(format!("{code}\n").as_bytes()).await;
            }
            exit = child.wait() => break match exit {
                Ok(exit) if exit.success() => Ok(()),
                _ if verifying => Err("Claude Code didn’t accept the code. Try again, then copy the new code from the sign-in page.".into()),
                _ => Err("The Claude Code sign-in didn’t finish. Try again and complete it in your browser.".into()),
            },
            _ = &mut expired => break Err("The Claude Code sign-in wasn’t finished within 10 minutes. Try again.".into()),
            _ = attempt.stopped() => break Err(String::new()),
        }
    };
    drop(input);
    finish(&mut child).await;
    result?;
    attempt.report(Step::Verifying);
    tokio::select! {
        status = state.status(app, true) => if status?.connected { Ok(()) } else {
            Err("Claude Code finished, but it isn’t signed in. Try again.".into())
        },
        _ = attempt.stopped() => Err(String::new()),
    }
}

#[tauri::command]
pub async fn claude_login(app: tauri::AppHandle, state: State<'_, ClaudeAuth>) -> Result<Status, String> {
    crate::profile::set_claude_enabled(app.clone(), true)?;
    let installed = executable(&app)?.is_some();
    let handle = app.clone();
    state.login.begin(|attempt| async move {
        let state = handle.state::<ClaudeAuth>();
        let result = sign_in(&handle, &state, attempt).await;
        // It may have tried several programs. Only the last answer after a success counts.
        if result.is_err() { state.account.forget(); }
        state.changed(&handle);
        result
    }).await;
    Provider::Claude.account_changed(&app);
    Ok(Status { pending: true, progress: state.login.progress(), installed, ..Status::default() })
}

#[tauri::command]
pub async fn claude_login_code(state: State<'_, ClaudeAuth>, code: String) -> Result<(), String> {
    state.login.submit(&code)
}

#[tauri::command]
pub async fn claude_cancel_login(state: State<'_, ClaudeAuth>) -> Result<(), String> {
    state.login.cancel().await;
    Ok(())
}

#[tauri::command]
pub async fn claude_disconnect(app: tauri::AppHandle, state: State<'_, ClaudeAuth>) -> Result<(), String> {
    state.login.cancel().await;
    let result = sign_out(&app).await;
    state.account.forget();
    state.changed(&app);
    result
}

async fn sign_out(app: &tauri::AppHandle) -> Result<(), String> {
    if executable(app)?.is_some() {
        let output = crate::background::output(command(app, &["auth", "logout"])?, Duration::from_secs(15)).await.map_err(|error| match error.kind() {
            std::io::ErrorKind::TimedOut => "Claude Code sign-out timed out.".into(),
            _ => error.to_string(),
        })?;
        if !output.status.success() { return Err("Claude Code could not sign out. Please retry.".into()); }
    }
    // Also disable any separately configured API credentials in Build, without
    // editing them. The CLI alone removes its own native login.
    crate::profile::set_claude_enabled(app.clone(), false)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn claude_code_supports_the_opus_5_6_alias_from_2_1_354() {
        assert!(outdated("2.1.353 (Claude Code)\n"));
        assert!(outdated("2.1.99"));
        assert!(!outdated("2.1.354 (Claude Code)"));
        assert!(!outdated("2.2.0"));
        assert!(!outdated("unknown"));
        assert!(!outdated(&Provider::Claude.package().version));
    }
}
