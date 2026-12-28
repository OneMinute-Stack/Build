// One-off requests never open a project session or inherit its tools.
use crate::{agents::Agents, window_state::WindowState, workspace::Workspace};
use serde_json::Value;
use std::{collections::HashMap, process::Stdio, sync::Mutex, time::Duration};
use tauri::Manager;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    process::Command,
    sync::oneshot,
    time::timeout,
};

#[derive(Default)]
pub(crate) struct Routing(Mutex<HashMap<String, oneshot::Sender<()>>>);

impl Routing {
    // Dropping a sender stops only this window's short-lived request.
    pub fn cancel(&self, id: Option<&str>) {
        let mut pending = self.0.lock().unwrap();
        match id {
            Some(id) => drop(pending.remove(id)),
            None => pending.clear(),
        }
    }
}

struct Task {
    flag: &'static str,
    schema: &'static str,
    output: usize,
    limit: Duration,
}
const ROUTE: Task = Task {
    flag: "--route",
    schema: include_str!("model_route.schema.json"),
    output: 8 * 1024,
    limit: Duration::from_secs(45),
};
const SUMMARY: Task = Task {
    flag: "--summarize",
    schema: include_str!("conversation_summary.schema.json"),
    output: 64 * 1024,
    limit: Duration::from_secs(120),
};

#[tauri::command]
pub fn agent_cancel_route(state: WindowState<Agents>, id: String) {
    state.routing.cancel(Some(&id));
}

fn codex_options(command: &mut Command) {
    command.args([
        "exec",
        "--ephemeral",
        "--ignore-user-config",
        "--ignore-rules",
        "--skip-git-repo-check",
        "--sandbox",
        "read-only",
        "--color",
        "never",
    ]);
    for config in [
        "web_search=\"disabled\"",
        "features.shell_tool=false",
        "features.goals=false",
        "features.view_image=false",
        "features.default_mode_request_user_input=false",
        "features.sleep_tool=false",
        "include_collaboration_mode_instructions=false",
        "agents.enabled=false",
        "features.apps=false",
        "features.plugins=false",
        "features.hooks=false",
        "features.memories=false",
        "features.skill_search=false",
        "skills.include_instructions=false",
        "features.skip_host_skill_discovery=true",
        "features.computer_use=false",
        "features.browser_use=false",
        "features.image_generation=false",
        "features.code_mode=false",
        "features.code_mode_host=false",
        "project_doc_max_bytes=0",
    ] {
        command.args(["-c", config]);
    }
}

async fn ask(mut command: Command, input: String, limit: usize) -> Result<Value, String> {
    command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
    let (mut child, running) = crate::background::spawn(&mut command)
        .map_err(|_| "Could not start the selected harness.")?;
    child
        .stdin
        .take()
        .unwrap()
        .write_all(input.as_bytes())
        .await
        .map_err(|_| "Could not send model request.")?;
    let mut output = Vec::new();
    child
        .stdout
        .take()
        .unwrap()
        .take(limit as u64 + 1)
        .read_to_end(&mut output)
        .await
        .map_err(|_| "Could not read model selection.")?;
    if output.len() > limit || !child.wait().await.is_ok_and(|exit| exit.success()) {
        return Err(
            "Model selection failed. Check the connection or select a model manually.".into(),
        );
    }
    running.finished();
    serde_json::from_slice(&output)
        .map_err(|_| "Invalid model selection. Try again or choose a model manually.".into())
}

#[tauri::command]
pub async fn agent_route(
    app: tauri::AppHandle,
    state: WindowState<Agents>,
    workspace_state: WindowState<Workspace>,
    workspace: String,
    provider: String,
    model: String,
    id: String,
    prompt: String,
) -> Result<Value, String> {
    run(ROUTE, app, state, workspace_state, workspace, provider, model, id, prompt).await
}

// Condense a conversation the user picked. The caller falls back to its messages.
#[tauri::command]
pub async fn agent_summarize(
    app: tauri::AppHandle,
    state: WindowState<Agents>,
    workspace_state: WindowState<Workspace>,
    workspace: String,
    provider: String,
    model: String,
    id: String,
    prompt: String,
) -> Result<String, String> {
    run(SUMMARY, app, state, workspace_state, workspace, provider, model, id, prompt)
        .await
        .ok()
        .and_then(|reply| reply["summary"].as_str().map(|text| text.trim().to_owned()))
        .filter(|text| !text.is_empty())
        .ok_or("Could not summarize this conversation.".into())
}

#[allow(clippy::too_many_arguments)]
async fn run(
    task: Task,
    app: tauri::AppHandle,
    state: WindowState<Agents>,
    workspace_state: WindowState<Workspace>,
    workspace: String,
    provider: String,
    model: String,
    id: String,
    prompt: String,
) -> Result<Value, String> {
    workspace_state.with_root(&workspace, |_| Ok(()))?;
    if prompt.len() > 128 * 1024
        || id.len() > 64
        || model.is_empty()
        || model.len() > 256
        || model.starts_with('-')
    {
        return Err("Cannot route this request. Select the model manually.".into());
    }
    let dir = tempfile::tempdir().map_err(|_| "Could not isolate model selection.")?;
    let mut command = match provider.as_str() {
        "codex" => {
            let home = app
                .path()
                .app_local_data_dir()
                .map_err(|e| e.to_string())?
                .join("codex");
            let mut command = crate::auth::codex_cli(&home)?;
            codex_options(&mut command);
            let schema = dir.path().join("reply.json");
            std::fs::write(&schema, task.schema)
                .map_err(|_| "Could not prepare the model selection schema.")?;
            command
                .arg("--output-schema")
                .arg(schema)
                .args(["--model", &model, "-"]);
            command
        }
        "claude" => {
            let mut command = crate::agents::claude_command(&app)?;
            command.arg(task.flag).env("BUILD_ROUTE_MODEL", model);
            command
        }
        _ => return Err("Unknown routing provider.".into()),
    };
    command.current_dir(dir.path());
    let (cancel, cancelled) = oneshot::channel();
    state.routing.0.lock().unwrap().insert(id.clone(), cancel);
    let result = tokio::select! {
        _ = cancelled => Err("Model selection cancelled.".into()),
        result = timeout(task.limit, ask(command, prompt, task.output)) =>
            result.unwrap_or_else(|_| Err("Model selection timed out. Retry or select a model manually.".into())),
    };
    state.routing.cancel(Some(&id));
    workspace_state.with_root(&workspace, |_| Ok(()))?;
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cancellation_is_scoped_to_the_pending_request() {
        let state = Routing::default();
        let (sender, mut receiver) = oneshot::channel();
        let (other, mut unrelated) = oneshot::channel();
        state.0.lock().unwrap().extend([("new".into(), sender), ("other".into(), other)]);
        state.cancel(Some("old"));
        assert_eq!(
            receiver.try_recv(),
            Err(oneshot::error::TryRecvError::Empty)
        );
        state.cancel(Some("new"));
        assert_eq!(
            receiver.try_recv(),
            Err(oneshot::error::TryRecvError::Closed)
        );
        assert_eq!(
            unrelated.try_recv(),
            Err(oneshot::error::TryRecvError::Empty)
        );
        state.cancel(None);
        assert_eq!(
            unrelated.try_recv(),
            Err(oneshot::error::TryRecvError::Closed)
        );
    }

    #[test]
    fn classifier_is_ephemeral_and_has_no_project_tools() {
        let mut command = Command::new("codex");
        codex_options(&mut command);
        let args: Vec<_> = command
            .as_std()
            .get_args()
            .map(|s| s.to_str().unwrap())
            .collect();
        for flag in [
            "--ephemeral",
            "--ignore-user-config",
            "--ignore-rules",
            "read-only",
            "features.shell_tool=false",
            "features.hooks=false",
            "features.view_image=false",
            "features.code_mode=false",
            "agents.enabled=false",
            "web_search=\"disabled\"",
        ] {
            assert!(args.contains(&flag), "{flag}");
        }
    }
}
