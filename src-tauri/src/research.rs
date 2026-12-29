#[path = "research_layout.rs"]
mod layout;
#[path = "research_assets.rs"]
mod assets;
#[path = "research_templates.rs"]
mod templates;
use crate::workspace::Workspace;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{fs, io::Write, path::PathBuf};
use tauri::Manager;

#[tauri::command]
pub async fn research_download_conversation(
    app: tauri::AppHandle,
    conversation_id: String,
    text: String,
) -> Result<(), String> {
    let directory = crate::native_ui::downloads(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        fs::create_dir_all(&directory).map_err(|e| e.to_string())?;
        let path = directory.join(format!(
            "research-{}-{}.txt",
            slug(&conversation_id),
            chrono::Local::now().format("%Y%m%d-%H%M%S-%3f")
        ));
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(path)
            .map_err(|e| e.to_string())?;
        file.write_all(text.as_bytes()).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

fn hash(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}
fn slug(value: &str) -> String {
    let value = value
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() {
                c.to_ascii_lowercase()
            } else {
                '-'
            }
        })
        .collect::<String>();
    let value = value
        .split('-')
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join("-");
    let value = value.chars().take(80).collect::<String>();
    if value.is_empty() {
        "research".into()
    } else {
        value
    }
}
fn write_marker(path: &std::path::Path) -> Result<(), String> {
    let mut file = tempfile::NamedTempFile::new_in(path.parent().ok_or("Invalid marker path")?)
        .map_err(|e| e.to_string())?;
    file.write_all(b"1").map_err(|e| e.to_string())?;
    crate::saved_file::replace(file, path).map_err(|e| e.to_string())?;
    Ok(())
}
// Read-only lookup used by background loaders. Missing storage is normal.
pub(crate) fn existing_storage(workspace: &str, name: &str) -> Result<Option<PathBuf>, String> {
    let mut path = fs::canonicalize(workspace).map_err(|e| e.to_string())?;
    for part in [".oneminute", name] {
        path.push(part);
        match fs::symlink_metadata(&path) {
            Ok(meta) if meta.is_symlink() || !meta.is_dir() =>
                return Err("Project storage must be a local directory, not a link".into()),
            Ok(_) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(e.to_string()),
        }
    }
    Ok(Some(path))
}

// Preserve migration of existing research without initializing fresh projects.
fn existing_directory(app: &tauri::AppHandle, workspace: &str) -> Result<Option<PathBuf>, String> {
    if existing_storage(workspace, "research")?.is_some() {
        return directory(app, workspace).map(Some);
    }
    let root = fs::canonicalize(workspace).map_err(|e| e.to_string())?;
    let legacy = app.path().app_data_dir().map_err(|e| e.to_string())?
        .join("research").join(hash(root.to_string_lossy().as_bytes()));
    if legacy.is_dir() {
        return directory(app, workspace).map(Some);
    }
    Ok(None)
}

pub(crate) fn safe_directory(parent: &std::path::Path, name: &str) -> Result<PathBuf, String> {
    let path = parent.join(name);
    match fs::symlink_metadata(&path) {
        Ok(meta) if meta.file_type().is_symlink() || !meta.is_dir() => {
            return Err("Research storage must be a local directory, not a link".into());
        }
        Ok(_) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            match fs::create_dir(&path) {
                Ok(()) => {}
                // Another research agent can initialize the same project storage concurrently.
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                    let meta = fs::symlink_metadata(&path).map_err(|e| e.to_string())?;
                    if !meta.is_dir() || meta.file_type().is_symlink() {
                        return Err("Research storage must be a local directory, not a link".into());
                    }
                }
                Err(e) => return Err(e.to_string()),
            }
        }
        Err(e) => return Err(e.to_string()),
    }
    Ok(path)
}
// Board filenames have a SHA-256 suffix. Conversation IDs are at most 64
// characters, so their JSON files can never have this form.
pub(crate) fn is_board_file(path: &std::path::Path) -> bool {
    path.file_stem().and_then(|stem| stem.to_str())
        .and_then(|stem| stem.rsplit_once('-'))
        .is_some_and(|(name, digest)| !name.is_empty() && digest.len() == 64
            && digest.bytes().all(|byte| byte.is_ascii_hexdigit()))
}
fn board_files(dir: &std::path::Path) -> Result<Vec<PathBuf>, String> {
    let flat = layout::ready(dir)?;
    let mut files = Vec::new();
    for entry in fs::read_dir(dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        if entry.path().extension().and_then(|s| s.to_str()) == Some("json")
            && !entry.file_name().to_string_lossy().starts_with('.')
            && (!flat || is_board_file(&entry.path()))
        {
            if !entry.file_type().map_err(|e| e.to_string())?.is_file() {
                return Err("Invalid research board file".into());
            }
            files.push(entry.path());
        }
    }
    Ok(files)
}
fn find_board(dir: &std::path::Path, id: &str) -> Result<Option<PathBuf>, String> {
    valid_id(id)?;
    let suffix = format!("-{}.json", hash(id.as_bytes()));
    let legacy_name = format!("{id}.json");
    for path in board_files(dir)? {
        let name = path.file_name().unwrap_or_default().to_string_lossy();
        if name.ends_with(&suffix) || name == legacy_name {
            return Ok(Some(path));
        }
    }
    Ok(None)
}
fn migrate_storage(legacy: &std::path::Path, dir: &std::path::Path) -> Result<(), String> {
    let marker = dir.join(".storage-v1");
    if marker.exists() {
        return Ok(());
    }
    if legacy.is_dir() {
        for path in board_files(legacy)? {
            let board: Value = serde_json::from_slice(&fs::read(path).map_err(|e| e.to_string())?)
                .map_err(|e| e.to_string())?;
            let id = board["id"].as_str().ok_or("Missing board ID")?;
            if find_board(dir, id)?.is_none() {
                write_board(dir, &board)?;
            }
        }
        let old_images = legacy.join("images");
        if old_images.is_dir() {
            let images = safe_directory(dir, "images")?;
            for entry in fs::read_dir(old_images).map_err(|e| e.to_string())? {
                let entry = entry.map_err(|e| e.to_string())?;
                if !entry.file_type().map_err(|e| e.to_string())?.is_file() {
                    return Err("Invalid research image file".into());
                }
                let name = entry.file_name();
                valid_id(&name.to_string_lossy())?;
                let target = images.join(name);
                if !target.exists() {
                    let mut file =
                        tempfile::NamedTempFile::new_in(&images).map_err(|e| e.to_string())?;
                    file.write_all(&fs::read(entry.path()).map_err(|e| e.to_string())?)
                        .map_err(|e| e.to_string())?;
                    file.persist_noclobber(target).map_err(|e| e.to_string())?;
                }
            }
        }
        for name in [".initialized", ".references-v2"] {
            if legacy.join(name).exists() {
                write_marker(&dir.join(name))?;
            }
        }
    }
    write_marker(&marker)
}
fn directory(app: &tauri::AppHandle, workspace: &str) -> Result<PathBuf, String> {
    let root = fs::canonicalize(workspace).map_err(|e| e.to_string())?;
    let metadata = safe_directory(&root, ".oneminute")?;
    let dir = safe_directory(&metadata, "research")?;
    // Listing boards and restoring the session can run concurrently.
    static INIT: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _guard = INIT.lock().map_err(|e| e.to_string())?;
    layout::flatten(&dir)?;
    let key = hash(root.to_string_lossy().as_bytes());
    let legacy = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("research")
        .join(key);
    migrate_storage(&legacy, &dir)?;
    templates::migrate(&dir)?;
    Ok(dir)
}
fn valid_id(id: &str) -> Result<(), String> {
    if id.is_empty() || id.len() > 64 || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
    {
        return Err("Invalid board ID".into());
    }
    Ok(())
}
// Keep the original ID so saved tabs, board order and conversations still resolve.
const DEFAULT_BOARD_ID: &str = "competitor-analysis";
const DEFAULT_BOARD_NAME: &str = "Default";

fn migrate_default_board_name(dir: &std::path::Path) -> Result<(), String> {
    let marker = dir.join(".default-board-v1");
    if marker.exists() {
        return Ok(());
    }
    if let Some(path) = find_board(dir, DEFAULT_BOARD_ID)? {
        let mut board: Value = serde_json::from_slice(&fs::read(path).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
        if board["id"] == DEFAULT_BOARD_ID && board["name"] == "Competitor analysis" {
            board["name"] = DEFAULT_BOARD_NAME.into();
            write_board(dir, &board)?;
        }
    }
    write_marker(&marker)
}
// One-time migration: retain the old canvas ID/content so open tabs and images survive.
fn migrate_references(dir: &std::path::Path) -> Result<(), String> {
    let marker = dir.join(".references-v2");
    if marker.exists() {
        return Ok(());
    }
    for path in board_files(dir)? {
        let mut board: Value = serde_json::from_slice(&fs::read(&path).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
        let name = board["name"].as_str().unwrap_or("").trim().to_lowercase();
        if name == "design references" && board["kind"] != "references" {
            board["name"] = "Quick Notes".into();
            board["kind"] = "canvas".into();
            write_board(dir, &board)?;
        }
    }
    write_marker(&marker)
}
#[tauri::command]
pub fn research_list(
    app: tauri::AppHandle,
    state: crate::window_state::WindowState<Workspace>,
    workspace: String,
    hydrate_images: Option<bool>,
    templates_only: Option<bool>,
) -> Result<Vec<Value>, String> {
    state.with_root(&workspace, |_| {
        let Some(dir) = existing_directory(&app, &workspace)? else { return Ok(Vec::new()); };
        if templates_only.unwrap_or(false) {
            return templates::list(&dir, hydrate_images.unwrap_or(false));
        }
        migrate_references(&dir)?;
        migrate_default_board_name(&dir)?;
        let mut boards: Vec<Value> = Vec::new();
        for path in board_files(&dir)? {
            if path.extension().and_then(|s| s.to_str()) == Some("json") {
                boards.push(read_board(&dir, &path, hydrate_images.unwrap_or(false))?);
            }
        }
        boards.sort_by(|a, b| {
            let rank = |board: &Value| {
                if board["kind"] == "references" {
                    2
                } else if board["id"] == DEFAULT_BOARD_ID {
                    0
                } else {
                    1
                }
            };
            rank(a)
                .cmp(&rank(b))
                .then_with(|| a["name"].as_str().cmp(&b["name"].as_str()))
        });
        Ok(boards)
    })
}
fn read_board(
    dir: &std::path::Path,
    path: &std::path::Path,
    hydrate_images: bool,
) -> Result<Value, String> {
    let data = fs::read(path).map_err(|e| e.to_string())?;
    let mut board: Value = serde_json::from_slice(&data)
        .map_err(|e| format!("Could not read board {}: {e}", path.display()))?;
    // Commit asset extraction before resolving the UI-only copy.
    if assets::externalize(dir, &mut board)? {
        write_board(dir, &board)?;
    }
    if hydrate_images {
        assets::hydrate(dir, &mut board)?;
    }
    Ok(board)
}

#[tauri::command]
pub async fn research_save(
    app: tauri::AppHandle,
    state: crate::window_state::WindowState<Workspace>,
    workspace: String,
    board: Value,
) -> Result<(), String> {
    state.with_root(&workspace, |_| Ok(()))?;
    let root = fs::canonicalize(&workspace).map_err(|e| e.to_string())?.to_string_lossy().into_owned();
    let _lifecycle = crate::research_conversations::lifecycle(&root).await;
    write_board(&directory(&app, &root)?, &board)
}
fn write_board(dir: &std::path::Path, board: &Value) -> Result<(), String> {
    let id = board["id"].as_str().ok_or("Missing board ID")?;
    valid_id(id)?;
    if dir.join(format!(".deleted-{id}")).exists() { return Err("This research board was deleted.".into()); }
    let mut board = board.clone();
    assets::externalize(dir, &mut board)?;
    let id = board["id"].as_str().ok_or("Missing board ID")?;
    if board["version"] != 1 || !board["nodes"].is_array() || !board["edges"].is_array() {
        return Err("Invalid board format".into());
    }
    let previous = find_board(dir, id)?;
    let filename = format!(
        "{}-{}.json",
        slug(board["name"].as_str().unwrap_or(id)),
        hash(id.as_bytes())
    );
    let destination = dir.join(filename);
    let data = serde_json::to_vec_pretty(&board).map_err(|e| e.to_string())?;
    if data.len() > 25 * 1024 * 1024 {
        return Err("Board exceeds 25 MB".into());
    }
    let mut file = tempfile::NamedTempFile::new_in(&dir).map_err(|e| e.to_string())?;
    file.write_all(&data).map_err(|e| e.to_string())?;
    file.as_file().sync_all().map_err(|e| e.to_string())?;
    crate::saved_file::replace(file, &destination).map_err(|e| e.to_string())?;
    if let Some(previous) = previous {
        if previous != destination {
            fs::remove_file(previous).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}
pub(crate) fn require_board(app: &tauri::AppHandle, workspace: &str, id: &str) -> Result<PathBuf, String> {
    valid_id(id)?;
    let directory = directory(app, workspace)?;
    if directory.join(format!(".deleted-{id}")).exists() { return Err("This research board was deleted.".into()); }
    find_board(&directory, id)?.ok_or("Research board not found.".into())
}

#[tauri::command]
pub async fn research_delete(
    app: tauri::AppHandle,
    state: crate::window_state::WindowState<Workspace>,
    workspace: String,
    id: String,
) -> Result<(), String> {
    state.with_root(&workspace, |_| Ok(()))?;
    let root = fs::canonicalize(&workspace).map_err(|e| e.to_string())?.to_string_lossy().into_owned();
    let _lifecycle = crate::research_conversations::lifecycle(&root).await;
    valid_id(&id)?;
    let directory = directory(&app, &root)?;
    let path = find_board(&directory, &id)?.ok_or("Research board not found.")?;
    crate::agents::delete_board_conversations(&app, &root, &id).await?;
    write_marker(&directory.join(format!(".deleted-{id}")))?;
    fs::remove_file(path).map_err(|e| e.to_string())
}

fn session_update(previous: &Value, selection: &Value) -> Result<Value, String> {
    let id = selection["lastBoard"].as_str();
    if let Some(id) = id { valid_id(id)?; }
    let mut value = serde_json::json!({ "lastBoard": id });
    if let Some(order) = selection.get("boardOrder").or_else(|| previous.get("boardOrder")) {
        let order = order.as_array().ok_or("Invalid board order")?;
        if order.len() > 10000 { return Err("Too many boards in sidebar order".into()); }
        let mut unique = std::collections::HashSet::new();
        for id in order {
            let id = id.as_str().ok_or("Invalid board order ID")?;
            valid_id(id)?;
            if !unique.insert(id) { return Err("Duplicate board order ID".into()); }
        }
        value["boardOrder"] = Value::Array(order.clone());
    }
    Ok(value)
}

#[tauri::command]
pub fn research_session(
    app: tauri::AppHandle,
    state: crate::window_state::WindowState<Workspace>,
    workspace: String,
    selection: Option<Value>,
) -> Result<Value, String> {
    state.with_root(&workspace, |_| {
        let dir = if selection.is_some() {
            directory(&app, &workspace)?
        } else {
            let Some(dir) = existing_directory(&app, &workspace)? else { return Ok(Value::Null); };
            dir
        };
        let path = dir.join(".session.json");
        let previous = if path.exists() {
            if fs::symlink_metadata(&path).map_err(|e| e.to_string())?.file_type().is_symlink() {
                return Err("Invalid research session file".into());
            }
            serde_json::from_slice(&fs::read(&path).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?
        } else { Value::Null };
        if let Some(selection) = selection {
            let value = session_update(&previous, &selection)?;
            let mut file = tempfile::NamedTempFile::new_in(&dir).map_err(|e| e.to_string())?;
            file.write_all(&serde_json::to_vec_pretty(&value).map_err(|e| e.to_string())?)
                .map_err(|e| e.to_string())?;
            file.as_file().sync_all().map_err(|e| e.to_string())?;
            crate::saved_file::replace(file, path).map_err(|e| e.to_string())?;
            Ok(value)
        } else {
            Ok(previous)
        }
    })
}

