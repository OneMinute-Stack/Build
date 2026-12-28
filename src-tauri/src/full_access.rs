//! Full access is a local trust decision. Project files and chat history must
//! never be able to restore it or opt a different provider into it.
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::ErrorKind,
    path::{Path, PathBuf},
};
use tauri::{Emitter, Manager};
use crate::native_ui::{Question, confirm};

fn directory(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let mut dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    if cfg!(debug_assertions) {
        dir.push("development");
    }
    Ok(dir.join("coding-full-access"))
}

fn marker(dir: &Path, root: &str, provider: &str) -> PathBuf {
    let key = Sha256::digest(format!("{provider}\0{root}").as_bytes());
    dir.join(
        key.iter()
            .map(|byte| format!("{byte:02x}"))
            .collect::<String>(),
    )
}

fn granted(path: &Path) -> Result<bool, String> {
    match fs::read(path) {
        Ok(bytes) => Ok(bytes == b"approved-v1"),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(false),
        Err(e) => Err(format!("Could not read full access permission: {e}")),
    }
}

fn save(path: &Path, enabled: bool) -> Result<(), String> {
    if enabled {
        fs::create_dir_all(path.parent().unwrap()).and_then(|_| fs::write(path, b"approved-v1"))
    } else {
        match fs::remove_file(path) {
            Err(e) if e.kind() == ErrorKind::NotFound => Ok(()),
            result => result,
        }
    }
    .map_err(|e| format!("Could not change full access permission: {e}"))
}

pub fn require(app: &tauri::AppHandle, root: &str, provider: &str) -> Result<(), String> {
    if !granted(&marker(&directory(app)?, root, provider))? {
        return Err("Full access is off for this project. Check the Permissions menu.".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn coding_full_access(
    app: tauri::AppHandle,
    window: tauri::Window,
    workspace_state: crate::window_state::WindowState<crate::workspace::Workspace>,
    workspace: String,
    provider: String,
    enabled: Option<bool>,
) -> Result<bool, String> {
    let name = match provider.as_str() {
        "claude" => "Claude Code",
        "codex" => "Codex",
        _ => return Err("Unknown coding provider.".into()),
    };
    let root = crate::agents::project_root(&workspace, &workspace_state)?;
    let path = marker(&directory(&app)?, &root, &provider);
    let Some(enabled) = enabled else {
        return granted(&path);
    };
    if enabled {
        let question = Question {
            title: &format!("Give {name} full access?"),
            message: format!(
                "{name} can run commands, install software, access the network, and read or change files outside this project without asking. Only enable this for projects you trust.\n\nBuild will approve pending and future access requests in all active Agent chats with {name} in this project. New turns start with full access. Read-only tests stay restricted.\n\nThis setting stays on across restarts until you change Permissions.\n\n{root}"
            ),
            accept: "Enable full access",
            warning: true,
        };
        if !confirm(&app, &window, question).await {
            return Ok(false);
        }
        if crate::agents::project_root(&workspace, &workspace_state)? != root {
            return Err("The project changed. Please check Permissions again.".into());
        }
    }
    save(&path, enabled)?;
    let _ = app.emit("coding-full-access-changed", ());
    Ok(enabled)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn access_is_opt_in_persistent_scoped_and_revocable() {
        let dir = tempfile::tempdir().unwrap();
        let key = |project, provider| marker(dir.path(), project, provider);
        let path = key("/a", "codex");
        assert!(!granted(&path).unwrap());
        save(&path, true).unwrap();
        assert!(granted(&key("/a", "codex")).unwrap());
        assert!(!granted(&key("/b", "codex")).unwrap());
        assert!(!granted(&key("/a", "claude")).unwrap());
        save(&path, false).unwrap();
        assert!(!granted(&path).unwrap());
        fs::write(&path, "invalid").unwrap();
        assert!(!granted(&path).unwrap());
    }
}
