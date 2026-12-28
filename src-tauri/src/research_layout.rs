//! Upgrade .oneminute/research/<project>/ without rewriting the original data.
//! The renamed directory doubles as a rollback copy and a restartable journal.
use super::{hash, is_board_file, safe_directory, slug, valid_id, write_marker};
use serde_json::Value;
use std::{
    collections::HashMap,
    fs, io,
    path::{Path, PathBuf},
};

const COMPLETE: &str = ".flat-v1";
const BACKUP: &str = ".nested-backup-v1";

fn metadata(path: &Path) -> Result<Option<fs::Metadata>, String> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_symlink() => {
            Err(format!("Refusing linked research path: {}", path.display()))
        }
        Ok(meta) => Ok(Some(meta)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

pub(super) fn ready(dir: &Path) -> Result<bool, String> {
    match metadata(&dir.join(COMPLETE))? {
        None => Ok(false),
        Some(meta) if meta.is_file() => Ok(true),
        _ => Err("Invalid research layout marker".into()),
    }
}

fn nested_directory(root: &Path) -> Result<Option<PathBuf>, String> {
    let mut found = None;
    for entry in fs::read_dir(root).map_err(|e| e.to_string())? {
        let path = entry.map_err(|e| e.to_string())?.path();
        if !metadata(&path)?.is_some_and(|m| m.is_dir()) {
            continue;
        }
        // Identify the old store by its own markers, even after a project rename.
        if !metadata(&path.join(".storage-v1"))?.is_some_and(|m| m.is_file())
            && !metadata(&path.join(".initialized"))?.is_some_and(|m| m.is_file())
        {
            // A crash during the original import can leave boards before
            // either initialization marker was committed.
            if ["templates", "images", "transcripts", "evidence"]
                .iter()
                .any(|name| path.ends_with(name))
                || !super::board_files(&path)?
                    .iter()
                    .any(|file| is_board_file(file))
            {
                continue;
            }
        }
        if found.replace(path).is_some() {
            return Err("Multiple nested Research folders found. No folders were merged.".into());
        }
    }
    Ok(found)
}

fn needs_copy(from: &Path, to: &Path) -> Result<bool, String> {
    if let Some(meta) = metadata(to)? {
        if meta.is_file()
            && fs::read(from).map_err(|e| e.to_string())?
                == fs::read(to).map_err(|e| e.to_string())?
        {
            return Ok(false);
        }
        return Err(format!(
            "Research migration conflict at {}. Both copies were kept.",
            to.display()
        ));
    }
    Ok(true)
}

fn copy_once(from: &Path, to: &Path) -> Result<(), String> {
    if !needs_copy(from, to)? {
        return Ok(());
    }
    let mut file = tempfile::NamedTempFile::new_in(to.parent().ok_or("Invalid destination")?)
        .map_err(|e| e.to_string())?;
    let mut source = fs::File::open(from).map_err(|e| e.to_string())?;
    io::copy(&mut source, &mut file).map_err(|e| e.to_string())?;
    file.as_file().sync_all().map_err(|e| e.to_string())?;
    file.persist_noclobber(to).map_err(|e| e.to_string())?;
    Ok(())
}

fn copy_assets(from: &Path, to: &Path) -> Result<(), String> {
    for entry in fs::read_dir(from).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let kind = entry.file_type().map_err(|e| e.to_string())?;
        if kind.is_file() {
            copy_once(&entry.path(), &to.join(entry.file_name()))?;
        } else if kind.is_dir() && entry.file_name() == "images" && from.ends_with("templates") {
            copy_assets(&entry.path(), &safe_directory(to, "images")?)?;
        } else {
            return Err(format!(
                "Unexpected research asset: {}",
                entry.path().display()
            ));
        }
    }
    Ok(())
}

pub(super) fn flatten(root: &Path) -> Result<(), String> {
    if ready(root)? {
        return Ok(());
    }
    let backup = root.join(BACKUP);
    if let Some(old) = nested_directory(root)? {
        let plan = validate(&old, root)?;
        if old != backup {
            if metadata(&backup)?.is_some() {
                return Err(
                    "Research backup location is already occupied. Original folder kept.".into(),
                );
            }
            // Validate before moving anything. The old folder may itself be
            // named "images" or "templates", so move it before creating those.
            fs::rename(&old, &backup).map_err(|e| e.to_string())?;
        }
        for (original, name) in plan {
            let from = backup.join(original);
            if name == "templates" || name == "images" {
                copy_assets(&from, &safe_directory(root, &name)?)?;
            } else {
                copy_once(&from, &root.join(name))?;
            }
        }
    }
    write_marker(&root.join(COMPLETE))
}

fn validate(source: &Path, root: &Path) -> Result<Vec<(std::ffi::OsString, String)>, String> {
    let mut plan = Vec::new();
    let mut ids = HashMap::new();
    let mut source_ids = std::collections::HashSet::new();
    for path in super::board_files(root)? {
        if is_board_file(&path) {
            let stem = path.file_stem().unwrap().to_string_lossy();
            if ids
                .insert(stem.rsplit_once('-').unwrap().1.to_owned(), path)
                .is_some()
            {
                return Err(
                    "Duplicate board IDs in the destination. Research files were kept.".into(),
                );
            }
        }
    }
    for entry in fs::read_dir(source).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path();
        let mut name = entry
            .file_name()
            .into_string()
            .map_err(|_| "Invalid research filename")?;
        let meta = metadata(&path)?.ok_or("Missing Research file")?;
        if meta.is_dir() && matches!(name.as_str(), "templates" | "images") {
            plan.push((entry.file_name(), name));
            continue;
        }
        if !meta.is_file() {
            return Err(format!("Unexpected Research path: {}", path.display()));
        }
        if !name.starts_with('.') && name.ends_with(".json") {
            let bytes = fs::read(&path).map_err(|e| e.to_string())?;
            let board: Value = serde_json::from_slice(&bytes)
                .map_err(|e| format!("Cannot migrate {}: {e}", path.display()))?;
            let id = board["id"].as_str().ok_or("Missing research board ID")?;
            valid_id(id)?;
            if board["version"] != 1 || !board["nodes"].is_array() || !board["edges"].is_array() {
                return Err(format!("Invalid research board: {}", path.display()));
            }
            let digest = hash(id.as_bytes());
            if name == format!("{id}.json") {
                name = format!(
                    "{}-{digest}.json",
                    slug(board["name"].as_str().unwrap_or(id))
                );
            } else if !name.ends_with(&format!("-{digest}.json")) {
                return Err(format!("Research board ID mismatch: {}", path.display()));
            }
            if !source_ids.insert(digest.clone())
                || ids
                    .get(&digest)
                    .is_some_and(|prev| *prev != root.join(&name))
                || metadata(&root.join(format!(".deleted-{id}")))?.is_some()
            {
                return Err(format!(
                    "Research migration conflict for board {id}. Both versions were kept."
                ));
            }
        } else if !matches!(
            name.as_str(),
            ".session.json"
                | ".initialized"
                | ".references-v2"
                | ".storage-v1"
                | ".default-board-v1"
        ) && !(name.starts_with(".deleted-") && !name.ends_with(".json"))
        {
            // Preserve unrelated files in the backup, never publish them as boards.
            continue;
        }
        if let Some(id) = name.strip_prefix(".deleted-") {
            valid_id(id)?;
            if ids.contains_key(&hash(id.as_bytes())) {
                return Err(format!(
                    "Research migration conflict for deleted board {id}."
                ));
            }
        }
        needs_copy(&path, &root.join(&name))?;
        plan.push((entry.file_name(), name));
    }
    Ok(plan)
}
