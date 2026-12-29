use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{fs, io::Write};
use tauri::Manager;

// Recovery state belongs to this device, not the project's source-controlled files.
#[tauri::command]
pub fn ide_session(
    app: tauri::AppHandle,
    workspace: String,
    snapshot: Option<Value>,
) -> Result<Value, String> {
    if !std::path::Path::new(&workspace).is_absolute() {
        return Err("Invalid workspace path".into());
    }
    let directory = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("ide-sessions");
    store_session(&directory, &workspace, snapshot)
}

fn store_session(
    directory: &std::path::Path,
    workspace: &str,
    snapshot: Option<Value>,
) -> Result<Value, String> {
    fs::create_dir_all(directory).map_err(|e| e.to_string())?;
    let key = Sha256::digest(workspace.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect::<String>();
    let path = directory.join(format!("{key}.json"));
    if let Some(snapshot) = snapshot {
        if snapshot["version"] != 1 || !snapshot["files"].is_array() {
            return Err("Invalid editor session".into());
        }
        let data = serde_json::to_vec(&snapshot).map_err(|e| e.to_string())?;
        if data.len() > 50 * 1024 * 1024 {
            return Err("Editor recovery data exceeds 50 MB".into());
        }
        let mut file = tempfile::NamedTempFile::new_in(&directory).map_err(|e| e.to_string())?;
        file.write_all(&data).map_err(|e| e.to_string())?;
        file.as_file().sync_all().map_err(|e| e.to_string())?;
        crate::saved_file::replace(file, path).map_err(|e| e.to_string())?;
        Ok(Value::Null)
    } else if path.exists() {
        let meta = fs::symlink_metadata(&path).map_err(|e| e.to_string())?;
        if !meta.is_file() || meta.len() > 50 * 1024 * 1024 {
            return Err("Invalid editor recovery file".into());
        }
        serde_json::from_slice(&fs::read(path).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())
    } else {
        Ok(Value::Null)
    }
}
