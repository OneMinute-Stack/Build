use serde_json::Value;
use std::{io::ErrorKind, process::Stdio, time::Duration};

// Run the documented native /usage command in a transient, tool-free session.
// The SDK bridge validates and projects the report; no credentials or endpoints
// are accessed by Build. Keep this independent of active conversation workers.
#[tauri::command]
pub async fn claude_plan_limits(app: tauri::AppHandle, auth: tauri::State<'_, crate::claude_auth::ClaudeAuth>) -> Result<Value, String> {
    let directory = tempfile::tempdir().map_err(|_| "Unable to prepare Claude usage check.")?;
    let mut command = crate::agents::claude_command(&app)?;
    auth.share(&app, &mut command).await?;
    command.arg("--plan-usage").current_dir(directory.path()).stdin(Stdio::null()).stderr(Stdio::null());
    let output = crate::background::output(command, Duration::from_secs(45)).await.map_err(|error| match error.kind() {
        ErrorKind::TimedOut => "Claude Code usage check timed out. Try refreshing later.",
        _ => "Unable to start Claude Code for the usage check.",
    })?;
    if !output.status.success() {
        return Err("Claude Code couldn't report plan usage right now. Try refreshing later.".into());
    }
    serde_json::from_slice(&output.stdout).map_err(|_| "Claude Code returned an unreadable usage report.".into())
}
