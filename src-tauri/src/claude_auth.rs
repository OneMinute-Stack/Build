//! Native Claude Code authentication. Never read or copy its credential files.
use crate::provider_runtime::{Installation, Provider};
use serde::Serialize;
use serde_json::Value;
use std::{path::PathBuf, process::Stdio, time::Duration};
use tauri::{Manager, State};
use tokio::{process::{Child, Command}, sync::Mutex, time::{Instant, timeout}};

#[derive(Default)]
pub struct ClaudeAuth(Mutex<Option<Login>>);

impl ClaudeAuth {
    pub(crate) async fn connected_for_usage(&self, app: &tauri::AppHandle) -> bool {
        let slot = self.0.lock().await;
        slot.is_none() && read_status(app).await.is_ok_and(|status| status.connected)
    }
}

struct Login { child: Child, install: Option<Installation>, started: Instant }

impl Drop for Login {
    fn drop(&mut self) {
        #[cfg(unix)]
        if let Some(pid) = self.child.id() { unsafe { libc::kill(-(pid as i32), libc::SIGTERM); } }
        #[cfg(windows)]
        if let Some(pid) = self.child.id() {
            let _ = std::process::Command::new("taskkill").args(["/PID", &pid.to_string(), "/T", "/F"])
                .stdout(Stdio::null()).stderr(Stdio::null()).status();
        }
    }
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    connected: bool,
    pending: bool,
    installing: bool,
    installed: bool,
    email: Option<String>,
    auth_method: Option<String>,
    subscription_type: Option<String>,
    error: Option<String>,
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

fn prepared(mut command: Command) -> Command {
    command.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).kill_on_drop(true);
    #[cfg(unix)]
    command.process_group(0);
    command
}

async fn stop(login: &mut Login) {
    #[cfg(unix)]
    if let Some(pid) = login.child.id() { unsafe { libc::kill(-(pid as i32), libc::SIGTERM); } }
    #[cfg(windows)]
    if let Some(pid) = login.child.id() {
        let _ = Command::new("taskkill").args(["/PID", &pid.to_string(), "/T", "/F"]).output().await;
    }
    let _ = login.child.kill().await;
    let _ = login.child.wait().await;
}

fn start_login(app: &tauri::AppHandle) -> Result<Login, String> {
    let path = executable(app)?.ok_or("Claude Code installation did not produce a native executable. Install it using Anthropic's setup instructions and retry.")?;
    let mut command = Command::new(path);
    configure(app, &mut command)?;
    command.args(["auth", "login"]);
    let child = prepared(command).spawn().map_err(|e| format!("Unable to open Claude Code sign-in: {e}"))?;
    Ok(Login { child, install: None, started: Instant::now() })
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

async fn read_status(app: &tauri::AppHandle) -> Result<Status, String> {
    let Some(path) = executable(app)? else { return Ok(Status::default()); };
    if crate::profile::claude_disabled(app)? { return Ok(Status { installed: true, ..Status::default() }); }
    let mut command = Command::new(path);
    configure(app, &mut command)?;
    command.args(["auth", "status", "--json"]).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true);
    let output = timeout(Duration::from_secs(15), command.output()).await
        .map_err(|_| "Claude Code authentication status timed out.")?.map_err(|e| e.to_string())?;
    let value: Value = serde_json::from_slice(&output.stdout).map_err(|_| "Claude Code returned an unreadable authentication status. Update the official CLI and retry.")?;
    Ok(status_from_json(&value, output.status.success()))
}

#[tauri::command]
pub async fn claude_auth_status(app: tauri::AppHandle, state: State<'_, ClaudeAuth>) -> Result<Status, String> {
    let mut slot = state.0.lock().await;
    if let Some(login) = slot.as_mut() {
        if login.started.elapsed() > Duration::from_secs(600) {
            stop(login).await; *slot = None;
            return Ok(Status { error: Some("Claude Code connection timed out. Please retry.".into()), ..Status::default() });
        }
        match login.child.try_wait().map_err(|e| e.to_string())? {
            None => return Ok(Status { pending: true, installing: login.install.is_some(), installed: login.install.is_none(), ..Status::default() }),
            Some(exit) => {
                let install = login.install.take();
                *slot = None;
                if !exit.success() {
                    return Ok(Status { error: Some(if install.is_some() { "Claude Code installation failed. Check network access and free disk space, then retry Connect." } else { "Claude Code sign-in did not complete. Retry and complete sign-in in your browser." }.into()), ..Status::default() });
                }
                if let Some(install) = install {
                    install.publish()?;
                    *slot = Some(start_login(&app)?);
                    return Ok(Status { installed: true, pending: true, ..Status::default() });
                }
            }
        }
    }
    read_status(&app).await
}

#[tauri::command]
pub async fn claude_login(app: tauri::AppHandle, state: State<'_, ClaudeAuth>) -> Result<Status, String> {
    let mut slot = state.0.lock().await;
    if let Some(login) = slot.as_ref() { return Ok(Status { pending: true, installing: login.install.is_some(), ..Status::default() }); }
    crate::profile::set_claude_enabled(app.clone(), true)?;
    if executable(&app)?.is_some() {
        let status = read_status(&app).await?;
        if status.connected && status.auth_method.as_deref() == Some("claude.ai") { return Ok(status); }
        *slot = Some(start_login(&app)?);
        return Ok(Status { installed: true, pending: true, ..Status::default() });
    }
    let base = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    let (command, install) = Provider::Claude.installer(&app, &base)?;
    let child = prepared(command).spawn().map_err(|e| format!("Unable to start the Claude Code installer: {e}"))?;
    *slot = Some(Login { child, install: Some(install), started: Instant::now() });
    Ok(Status { pending: true, installing: true, ..Status::default() })
}

#[tauri::command]
pub async fn claude_cancel_login(state: State<'_, ClaudeAuth>) -> Result<(), String> {
    if let Some(mut login) = state.0.lock().await.take() { stop(&mut login).await; }
    Ok(())
}

#[tauri::command]
pub async fn claude_disconnect(app: tauri::AppHandle, state: State<'_, ClaudeAuth>) -> Result<(), String> {
    claude_cancel_login(state).await?;
    if let Some(path) = executable(&app)? {
        let mut command = Command::new(path);
        configure(&app, &mut command)?;
        command.args(["auth", "logout"]);
        let status = timeout(Duration::from_secs(15), prepared(command).status()).await
            .map_err(|_| "Claude Code sign-out timed out.")?.map_err(|e| e.to_string())?;
        if !status.success() { return Err("Claude Code could not sign out. Please retry.".into()); }
    }
    // Also disable any separately configured API credentials in Build, without
    // editing them. The CLI alone removes its own native login.
    crate::profile::set_claude_enabled(app, false)
}
