//! Compatibility access for templates saved by earlier Build versions.
use super::{assets, board_files, safe_directory, slug, write_marker};
use serde_json::Value;
use std::{fs, io::Write, path::Path};

fn create_file(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let mut file = tempfile::NamedTempFile::new_in(path.parent().ok_or("Invalid template path")?)
        .map_err(|e| e.to_string())?;
    file.write_all(bytes).map_err(|e| e.to_string())?;
    file.as_file().sync_all().map_err(|e| e.to_string())?;
    file.persist_noclobber(path).map_err(|e| e.to_string())?;
    Ok(())
}

pub(super) fn migrate(root: &Path) -> Result<(), String> {
    let marker = root.join("templates/.initialized-v1");
    if marker.exists() {
        return Ok(());
    }
    // Move old template-kind boards, resolving images against their old folder.
    for path in board_files(root)? {
        let mut board: Value = serde_json::from_slice(&fs::read(&path).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
        if board["kind"] != "template" {
            continue;
        }
        // Only create storage when an existing template needs migration.
        let dir = safe_directory(root, "templates")?;
        board_files(&dir)?;
        let name = slug(board["name"].as_str().unwrap_or("template"));
        let mut destination = dir.join(format!("{name}.json"));
        if destination.exists() {
            let existing: Value =
                serde_json::from_slice(&fs::read(&destination).map_err(|e| e.to_string())?)
                    .map_err(|e| e.to_string())?;
            if existing["id"] != board["id"] {
                destination = dir.join(format!(
                    "{name}-{}.json",
                    super::hash(board["id"].to_string().as_bytes())
                ));
            }
        }
        if !destination.exists() {
            assets::hydrate(root, &mut board)?;
            assets::externalize(&dir, &mut board)?;
            create_file(
                &destination,
                &serde_json::to_vec_pretty(&board).map_err(|e| e.to_string())?,
            )?;
        }
        fs::remove_file(path).map_err(|e| e.to_string())?;
    }
    match fs::symlink_metadata(root.join("templates")) {
        Ok(_) => {
            let dir = safe_directory(root, "templates")?;
            write_marker(&dir.join(".initialized-v1"))?;
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => return Err(e.to_string()),
    }
    Ok(())
}

pub(super) fn list(root: &Path, hydrate: bool) -> Result<Vec<Value>, String> {
    match fs::symlink_metadata(root.join("templates")) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e.to_string()),
        Ok(_) => {}
    }
    let dir = safe_directory(root, "templates")?;
    let mut templates = Vec::new();
    for path in board_files(&dir)? {
        let mut board: Value = serde_json::from_slice(&fs::read(&path).map_err(|e| e.to_string())?)
            .map_err(|e| format!("Invalid template {}: {e}", path.display()))?;
        if board["version"] != 1
            || !board["id"].is_string()
            || !board["nodes"].is_array()
            || !board["edges"].is_array()
        {
            return Err(format!("Invalid template {}", path.display()));
        }
        board["kind"] = "template".into();
        if hydrate {
            assets::hydrate(&dir, &mut board)?;
        }
        templates.push(board);
    }
    templates.sort_by(|a, b| a["name"].as_str().cmp(&b["name"].as_str()));
    Ok(templates)
}
