//! Board-owned conversation deletion. A provider failure never deletes the project archive.
use super::*;
use crate::research_conversations as archives;

pub async fn delete_board_conversations(
    app: &tauri::AppHandle,
    root: &str,
    board: &str,
) -> Result<(), String> {
    let ids = archives::list(root)?
        .iter()
        .filter(|thread| thread["boardId"] == board)
        .filter_map(|thread| thread["id"].as_str().map(str::to_owned))
        .collect::<Vec<_>>();
    delete_conversations(app, root, &ids).await?;
    delete_claude_board(app, root, board).await
}

async fn delete_claude_board(app: &tauri::AppHandle, root: &str, board: &str) -> Result<(), String> {
    let data = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    let directory = data.join("claude/build-sessions");
    if !directory.is_dir() { return Ok(()); }
    // Only read Build's routing metadata, never the native credential store.
    let mut ids = Vec::new();
    for entry in std::fs::read_dir(directory).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        if entry.path().extension().and_then(|s| s.to_str()) != Some("json") { continue; }
        let value: Value = serde_json::from_slice(&std::fs::read(entry.path()).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        if same_root(&value["cwd"], root) && value["profile"] == "research" && value["board"] == board {
            if let Some(id) = entry.path().file_stem().and_then(|s| s.to_str()) { ids.push(id.to_owned()); }
        }
    }
    if ids.is_empty() { return Ok(()); }
    let workers = data.join("agent-workers");
    for id in &ids {
        let owner = session_owners().lock().unwrap().get(&("claude".into(), id.clone())).and_then(Weak::upgrade);
        if let Some(owner) = owner { owner.artifact_writes.store(false, Ordering::SeqCst); owner.close(); }
        let base = workers.clone(); let workspace = root.to_owned(); let id = id.clone();
        tokio::task::spawn_blocking(move || crate::agent_worker::shutdown_session(&base, &workspace, "claude", true, &id, true)).await.map_err(|e| e.to_string())??;
    }
    let mut command = claude_maintenance_command(app)?;
    command.env("BUILD_CLAUDE_PROFILE", "research").env("BUILD_CLAUDE_BOARD", board);
    let client = start(command, 0, "claude".into(), root.to_owned(), Channel::new(|_| Ok(()))).await?;
    let result = async {
        for id in ids {
            client.rpc("session/delete", json!({"sessionId":id})).await?;
            crate::agent_worker::forget_session(&workers, root, "claude", true, &id)?;
        }
        Ok(())
    }.await;
    client.close();
    result
}

pub(super) async fn delete_conversations(
    app: &tauri::AppHandle,
    root: &str,
    ids: &[String],
) -> Result<(), String> {
    if ids.is_empty() {
        return Ok(());
    }
    let data = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    let home = data.join("codex");
    let workers = data.join("agent-workers");
    // Stop original workers before using a separate maintenance connection. Deleting
    // through the worker being stopped would disconnect the delete RPC itself.
    for id in ids {
        archives::read(root, id)?;
        let owner = session_owners()
            .lock()
            .unwrap()
            .get(&("codex".into(), id.clone()))
            .and_then(Weak::upgrade);
        if let Some(owner) = &owner {
            owner.artifact_writes.store(false, Ordering::SeqCst);
            owner.close();
        }
        let base = workers.clone();
        let root = root.to_owned();
        let id = id.clone();
        tokio::task::spawn_blocking(move || {
            crate::agent_worker::shutdown_session(&base, &root, "codex", true, &id, true)
        })
        .await
        .map_err(|e| e.to_string())??;
    }
    let client = start(
        crate::auth::codex_command(&home)?,
        0,
        "codex".into(),
        root.to_owned(),
        Channel::new(|_| Ok(())),
    )
    .await?;
    let result = async {
        client.rpc("initialize", json!({"clientInfo":{"name":"oneminute_build","version":env!("CARGO_PKG_VERSION")},"capabilities":{"experimentalApi":true}})).await?;
        client.send(json!({"method":"initialized"})).await?;
        for id in ids {
            delete_native(&client, root, &home, id).await?;
            crate::agent_worker::forget_session(&workers, root, "codex", true, id)?;
            archives::remove(root, id)?;
        }
        Ok::<_, String>(())
    }.await;
    client.close();
    result.map_err(|error| format!("Conversation cleanup did not finish; the board and remaining project history were kept. Retry deletion. {error}"))
}

async fn delete_native(client: &Client, root: &str, home: &Path, id: &str) -> Result<(), String> {
    let archive = archives::read(root, id)?;
    if archive["nativeDeleted"] != true {
        let mut native = match client.rpc("thread/read", json!({"threadId":id})).await {
            Ok(native) => native,
            Err(error) => {
                // A missing provider index can be rebuilt from the saved context. Never
                // interpret an arbitrary read/transport failure as proof of deletion.
                let path = archives::recovery_path(root, home, id).map_err(|_| error)?;
                client.rpc("thread/resume", json!({"threadId":id,"path":path,"cwd":root,"sandbox":"read-only","approvalPolicy":"never"})).await?
            }
        };
        archives::restore_source(&mut native["thread"], home)?;
        if !same_root(&native["thread"]["cwd"], root)
            || !archives::assistant_thread(&native["thread"])
            || native["thread"]["threadSource"] != archive["thread"]["threadSource"]
        {
            return Err("Conversation ownership does not match this project's Research AI.".into());
        }
        client.rpc("thread/delete", json!({"threadId":id})).await?;
        archives::mark_native_deleted(root, id)?;
    }
    // Recovery may leave the original rollout as well as a recovered copy. Remove
    // only identity-checked files beneath Build's private Codex home.
    for path in [
        archive["thread"]["path"]
            .as_str()
            .map(std::path::PathBuf::from),
        Some(
            home.join("sessions/build-recovered")
                .join(format!("rollout-2000-01-01T00-00-00-{id}.jsonl")),
        ),
    ]
    .into_iter()
    .flatten()
    {
        remove_rollout(home, &path, id)?;
    }
    Ok(())
}

fn remove_rollout(home: &Path, path: &Path, id: &str) -> Result<(), String> {
    use std::io::{BufRead, Read};
    if !path.try_exists().map_err(|e| e.to_string())? {
        return Ok(());
    }
    let metadata = std::fs::symlink_metadata(path).map_err(|e| e.to_string())?;
    let actual = path.canonicalize().map_err(|e| e.to_string())?;
    let sessions = home
        .join("sessions")
        .canonicalize()
        .map_err(|e| e.to_string())?;
    if !metadata.is_file() || !actual.starts_with(sessions) {
        return Err("Unexpected Codex rollout location.".into());
    }
    let mut header = String::new();
    std::io::BufReader::new(
        std::fs::File::open(path)
            .map_err(|e| e.to_string())?
            .take(512 * 1024),
    )
    .read_line(&mut header)
    .map_err(|e| e.to_string())?;
    let record: Value = serde_json::from_str(&header).map_err(|e| e.to_string())?;
    if record["type"] != "session_meta" || record["payload"]["id"] != id {
        return Err("Codex rollout identity mismatch.".into());
    }
    std::fs::remove_file(path).map_err(|e| e.to_string())
}
