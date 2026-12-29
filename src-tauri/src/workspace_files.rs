use crate::workspace::{Entry, Workspace, relative, validate_name};
use cap_std::fs::{Dir, OpenOptions};
use std::{
    io,
    path::{Path, PathBuf},
};

pub(crate) fn checked(root: &Dir, path: &str) -> Result<cap_std::fs::Metadata, String> {
    let path = relative(path, false)?;
    let mut current = PathBuf::new();
    for component in path.components() {
        current.push(component);
        let metadata = root.symlink_metadata(&current).map_err(|e| e.to_string())?;
        if metadata.file_type().is_symlink() || (!metadata.is_file() && !metadata.is_dir()) {
            return Err(
                "Symbolic links and special files are not supported for this action.".into(),
            );
        }
    }
    root.symlink_metadata(path).map_err(|e| e.to_string())
}
fn vacant(root: &Dir, path: &Path) -> Result<(), String> {
    match root.symlink_metadata(path) {
        Ok(_) => Err("A file or folder with that name already exists.".into()),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}
fn entry(path: &str, directory: bool) -> Entry {
    Entry {
        name: path.rsplit('/').next().unwrap_or(path).into(),
        path: path.into(),
        directory,
    }
}
fn destination(root: &Dir, source: &str, parent: &str, name: &str) -> Result<String, String> {
    validate_name(name)?;
    relative(parent, true)?;
    if !parent.is_empty() && !checked(root, parent)?.is_dir() {
        return Err("Choose a destination folder.".into());
    }
    let path = if parent.is_empty() {
        name.into()
    } else {
        format!("{parent}/{name}")
    };
    if path == source || path.starts_with(&format!("{source}/")) {
        return Err("Cannot place an item inside itself.".into());
    }
    vacant(root, Path::new(&path))?;
    Ok(path)
}
fn rename(root: &Dir, source: &str, parent: &str, name: &str) -> Result<Entry, String> {
    let metadata = checked(root, source)?;
    let target = destination(root, source, parent, name)?;
    root.rename(source, root, &target)
        .map_err(|e| format!("Could not move item: {e}"))?;
    Ok(entry(&target, metadata.is_dir()))
}
fn copy_item(
    root: &Dir,
    source: &str,
    target: &str,
    depth: usize,
    remaining: &mut usize,
) -> Result<(), String> {
    if depth > 128 || *remaining == 0 {
        return Err("Copy is too large (maximum 10,000 entries or 128 folder levels). Partial copies are kept.".into());
    }
    *remaining -= 1;
    let metadata = checked(root, source)?;
    if metadata.is_dir() {
        root.create_dir(target).map_err(|e| e.to_string())?;
        for child in root.read_dir(source).map_err(|e| e.to_string())? {
            let child = child.map_err(|e| e.to_string())?;
            let name = child
                .file_name()
                .into_string()
                .map_err(|_| "Unsupported filename.".to_string())?;
            copy_item(
                root,
                &format!("{source}/{name}"),
                &format!("{target}/{name}"),
                depth + 1,
                remaining,
            )?;
        }
    } else {
        let mut input = root.open(source).map_err(|e| e.to_string())?;
        if !input.metadata().map_err(|e| e.to_string())?.is_file() {
            return Err("Only regular files can be copied.".into());
        }
        let mut output = root
            .open_with(target, OpenOptions::new().write(true).create_new(true))
            .map_err(|e| e.to_string())?;
        io::copy(&mut input, &mut output).map_err(|e| e.to_string())?;
        output
            .set_permissions(metadata.permissions())
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}
fn paste(root: &Dir, source: &str, parent: &str, cut: bool) -> Result<Entry, String> {
    let metadata = checked(root, source)?;
    let source_path = Path::new(source);
    let original_parent = source.rsplit_once('/').map(|(p, _)| p).unwrap_or("");
    if cut && original_parent == parent {
        return Ok(entry(source, metadata.is_dir()));
    }
    relative(parent, true)?;
    if parent == source || parent.starts_with(&format!("{source}/")) {
        return Err("Cannot paste a folder into itself.".into());
    }
    let original = source_path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or("Invalid name.")?;
    let stem = if metadata.is_dir() {
        original
    } else {
        source_path
            .file_stem()
            .and_then(|n| n.to_str())
            .unwrap_or(original)
    };
    let extension = if metadata.is_dir() {
        String::new()
    } else {
        source_path
            .extension()
            .and_then(|n| n.to_str())
            .map(|e| format!(".{e}"))
            .unwrap_or_default()
    };
    for index in 0..1000 {
        let name = if index == 0 {
            original.into()
        } else if index == 1 {
            format!("{stem} copy{extension}")
        } else {
            format!("{stem} copy {index}{extension}")
        };
        let target = if parent.is_empty() {
            name.clone()
        } else {
            format!("{parent}/{name}")
        };
        if root.symlink_metadata(&target).is_ok() {
            continue;
        }
        let target = destination(root, source, parent, &name)?;
        if cut {
            return rename(root, source, parent, &name);
        }
        copy_item(root, source, &target, 0, &mut 10_000)
            .map_err(|e| format!("Copy failed: {e} Any partial copy remains at {target}."))?;
        return Ok(entry(&target, metadata.is_dir()));
    }
    Err("Could not find an unused destination name.".into())
}
fn absolute(root: &Dir, workspace: &str, path: &str) -> Result<PathBuf, String> {
    checked(root, path)?;
    let base = std::fs::canonicalize(workspace).map_err(|e| e.to_string())?;
    let absolute = std::fs::canonicalize(base.join(path)).map_err(|e| e.to_string())?;
    if absolute == base || !absolute.starts_with(&base) {
        return Err("The item is outside the workspace.".into());
    }
    Ok(absolute)
}
#[tauri::command]
pub async fn workspace_rename(
    state: crate::window_state::WindowState<Workspace>,
    workspace: String,
    path: String,
    name: String,
) -> Result<Entry, String> {
    state.with_root(&workspace, |root| {
        rename(
            root,
            &path,
            path.rsplit_once('/').map(|(p, _)| p).unwrap_or(""),
            &name,
        )
    })
}
#[tauri::command]
pub async fn workspace_paste(
    state: crate::window_state::WindowState<Workspace>,
    workspace: String,
    source: String,
    parent: String,
    cut: bool,
) -> Result<Entry, String> {
    state.with_root(&workspace, |root| paste(root, &source, &parent, cut))
}
#[tauri::command]
pub async fn workspace_trash(
    state: crate::window_state::WindowState<Workspace>,
    workspace: String,
    path: String,
) -> Result<(), String> {
    state.with_root(&workspace, |root| {
        crate::native_ui::trash(&absolute(root, &workspace, &path)?).map_err(|e| {
            format!("Could not move to Trash/Recycle Bin: {e}. Nothing was permanently deleted.")
        })
    })
}
#[tauri::command]
pub async fn workspace_reveal(
    state: crate::window_state::WindowState<Workspace>,
    workspace: String,
    path: String,
) -> Result<(), String> {
    state.with_root(&workspace, |root| {
        crate::native_ui::reveal(&if path.is_empty() {
            std::fs::canonicalize(&workspace).map_err(|e| e.to_string())?
        } else {
            absolute(root, &workspace, &path)?
        })
    })
}
#[tauri::command]
pub fn workspace_copy_path(
    app: tauri::AppHandle,
    state: crate::window_state::WindowState<Workspace>,
    workspace: String,
    paths: Vec<String>,
    relative_path: bool,
) -> Result<(), String> {
    state.with_root(&workspace, |root| {
        let mut lines = Vec::with_capacity(paths.len());
        for path in paths {
            let absolute = if path.is_empty() {
                std::fs::canonicalize(&workspace).map_err(|e| e.to_string())?
            } else {
                absolute(root, &workspace, &path)?
            };
            lines.push(if relative_path {
                if path.is_empty() { ".".into() } else { path }
            } else {
                absolute.to_string_lossy().into_owned()
            });
        }
        crate::native_ui::copy(&app, lines.join("\n"))
    })
}
