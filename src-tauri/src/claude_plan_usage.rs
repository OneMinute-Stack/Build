use serde_json::Value;
use std::{process::Stdio, time::Duration};
use tokio::time::timeout;

// Run the documented native /usage command in a transient, tool-free session.
// The SDK bridge validates and projects the report; no credentials or endpoints
// are accessed by Build. Keep this independent of active conversation workers.
#[tauri::command]
pub async fn claude_plan_limits(app: tauri::AppHandle) -> Result<Value, String> {
    let directory = tempfile::tempdir().map_err(|_| "Unable to prepare Claude usage check.")?;
    let mut command = crate::agents::claude_command(&app)?;
    command.arg("--plan-usage").current_dir(directory.path())
        .stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true);
    let output = timeout(Duration::from_secs(45), command.output()).await
        .map_err(|_| "Claude Code usage check timed out. Try refreshing later.")?
        .map_err(|_| "Unable to start Claude Code for the usage check.")?;
    if !output.status.success() {
        return Err("Claude Code couldn't report plan usage right now. Try refreshing later.".into());
    }
    serde_json::from_slice(&output.stdout).map_err(|_| "Claude Code returned an unreadable usage report.".into())
}
