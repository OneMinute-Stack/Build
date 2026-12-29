use crate::workspace::Workspace;
use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
};


const MAX_SIZE: u64 = 10 * 1024 * 1024;
#[derive(Serialize)]
pub struct StoredDesign {
    document: Value,
    revision: String,
}
#[derive(Serialize)]
pub struct DesignList {
    documents: Vec<StoredDesign>,
    errors: Vec<String>,
}
pub(crate) fn directory(workspace: &str) -> Result<PathBuf, String> {
    let mut path = fs::canonicalize(workspace).map_err(|e| e.to_string())?;
    for name in [".oneminute", "designs"] {
        path.push(name);
        match fs::symlink_metadata(&path) {
            Ok(meta) if !meta.is_dir() || meta.file_type().is_symlink() => {
                return Err("Design storage must be a local directory".into())
            }
            Ok(_) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                fs::create_dir(&path).map_err(|e| e.to_string())?
            }
            Err(e) => return Err(e.to_string()),
        }
    }
    Ok(path)
}
fn file_path(dir: &Path, id: &str) -> Result<PathBuf, String> {
    if id.is_empty() || id.len() > 64 || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
    {
        return Err("Invalid design ID".into());
    }
    Ok(dir.join(format!("{id}.json")))
}
pub(crate) fn hash(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}
fn read(path: &Path) -> Result<Option<StoredDesign>, String> {
    let meta = match fs::symlink_metadata(path) {
        Ok(meta) => meta,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e.to_string()),
    };
    if !meta.is_file() || meta.len() > MAX_SIZE {
        return Err("Invalid or oversized design file".into());
    }
    let bytes = fs::read(path).map_err(|e| e.to_string())?;
    let document: Value = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
    Ok(Some(StoredDesign {
        document,
        revision: hash(&bytes),
    }))
}
fn check_revision(path: &Path, expected: Option<&str>) -> Result<(), String> {
    let existing = read(path)?;
    if existing.as_ref().map(|item| item.revision.as_str()) != expected {
        return Err("Design changed on disk. Reopen the project to load it; your unsaved design remains open.".into());
    }
    Ok(())
}
fn write(dir: &Path, document: Value, revision: Option<&str>) -> Result<String, String> {
    if document["version"] != 1
        || !document["nodes"].is_array()
        || !document["prototype"].is_object()
    {
        return Err("Unsupported design format".into());
    }
    let id = document["id"].as_str().ok_or("Missing design ID")?;
    let path = file_path(dir, id)?;
    check_revision(&path, revision)?;
    let bytes = serde_json::to_vec_pretty(&document).map_err(|e| e.to_string())?;
    if bytes.len() as u64 > MAX_SIZE {
        return Err("Design exceeds 10 MB".into());
    }
    let mut file = tempfile::NamedTempFile::new_in(dir).map_err(|e| e.to_string())?;
    file.write_all(&bytes).map_err(|e| e.to_string())?;
    file.as_file().sync_all().map_err(|e| e.to_string())?;
    crate::saved_file::replace(file, path).map_err(|e| e.to_string())?;
    Ok(hash(&bytes))
}
#[tauri::command]
pub fn designs_list(state: crate::window_state::WindowState<Workspace>, workspace: String) -> Result<DesignList, String> {
    state.with_root(&workspace, |_| {
        let mut result = DesignList {
            documents: vec![],
            errors: vec![],
        };
        let Some(dir) = crate::research::existing_storage(&workspace, "designs")? else {
            return Ok(result);
        };
        for entry in fs::read_dir(dir).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            let path = entry.path();
            if path.extension().and_then(|v| v.to_str()) != Some("json") {
                continue;
            }
            match read(&path) {
                Ok(Some(item))
                    if item.document["id"].as_str()
                        == path.file_stem().and_then(|v| v.to_str()) =>
                {
                    result.documents.push(item)
                }
                Ok(_) => result.errors.push(format!(
                    "{}: filename and design ID differ",
                    entry.file_name().to_string_lossy()
                )),
                Err(error) => result
                    .errors
                    .push(format!("{}: {error}", entry.file_name().to_string_lossy())),
            }
        }
        result.documents.sort_by(|a, b| {
            a.document["name"]
                .as_str()
                .cmp(&b.document["name"].as_str())
        });
        Ok(result)
    })
}
#[tauri::command]
pub fn designs_save(
    state: crate::window_state::WindowState<Workspace>,
    workspace: String,
    document: Value,
    revision: Option<String>,
) -> Result<String, String> {
    state.with_root(&workspace, |_| {
        write(&directory(&workspace)?, document, revision.as_deref())
    })
}
#[tauri::command]
pub fn designs_delete(
    state: crate::window_state::WindowState<Workspace>,
    workspace: String,
    id: String,
    revision: String,
) -> Result<(), String> {
    state.with_root(&workspace, |_| {
        let path = file_path(&directory(&workspace)?, &id)?;
        check_revision(&path, Some(&revision))?;
        fs::remove_file(path).map_err(|e| e.to_string())
    })
}
