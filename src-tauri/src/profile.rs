mod records;
mod sync;
use std::{fs, sync::Mutex};
use tauri::Manager;

pub type TokenIndex = Mutex<sync::Index>;

#[tauri::command]
pub async fn project_tokens(
    app: tauri::AppHandle,
    workspace_state: crate::window_state::WindowState<crate::workspace::Workspace>,
    index: crate::window_state::WindowState<TokenIndex>,
    workspace: String,
    codex: bool,
    claude: bool,
) -> Result<sync::Report, String> {
    workspace_state.with_root(&workspace, |_| Ok(()))?;
    // The renderer can narrow the report, but cannot authorize a provider.
    let (codex, claude) = tokio::join!(
        async { codex && app.state::<crate::auth::CodexAuth>().connected_for_usage().await },
        async { claude && app.state::<crate::claude_auth::ClaudeAuth>().connected_for_usage(&app).await },
    );
    if !codex && !claude {
        return Err("Connect a provider to view project tokens.".into());
    }
    let base = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    let home = crate::native_ui::home(&app)?;
    tokio::task::spawn_blocking(move || {
        let root = std::path::Path::new(&workspace)
            .canonicalize()
            .map_err(|e| e.to_string())?;
        let mut index = index.lock().map_err(|e| e.to_string())?;
        let mut sources = sync::sources(&home, &base);
        sources.retain(|(_, is_claude)| if *is_claude { claude } else { codex });
        Ok(index.refresh(&root, &sources))
    })
    .await
    .map_err(|e| e.to_string())?
}

pub fn claude_disabled(app: &tauri::AppHandle) -> Result<bool, String> {
    Ok(app
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("claude-disabled")
        .exists())
}

pub fn set_claude_enabled(app: tauri::AppHandle, enabled: bool) -> Result<(), String> {
    let base = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    let marker = base.join("claude-disabled");
    if enabled {
        if marker.exists() {
            fs::remove_file(marker).map_err(|e| e.to_string())?;
        }
    } else {
        fs::create_dir_all(base).map_err(|e| e.to_string())?;
        fs::write(marker, []).map_err(|e| e.to_string())?;
    }
    Ok(())
}
