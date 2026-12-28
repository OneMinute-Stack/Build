use cap_std::{
    ambient_authority,
    fs::{Dir, OpenOptions},
};
use serde::Serialize;
use std::{
    collections::hash_map::DefaultHasher,
    hash::{Hash, Hasher},
    io::{Read, Write},
    path::{Component, Path},
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
};

const MAX_FILE_SIZE: u64 = 5 * 1024 * 1024;
#[derive(Default)]
pub struct Workspace {
    root: Mutex<Option<(String, Dir)>>,
    pub(super) media: Mutex<Option<crate::workspace_media::Preview>>,
    protected: AtomicBool,
}
impl Workspace {
    pub fn select(&self, path: &str) -> Result<(), String> {
        let dir = Dir::open_ambient_dir(path, ambient_authority()).map_err(|e| e.to_string())?;
        let mut root = self.root.lock().map_err(|e| e.to_string())?;
        self.close_media(None);
        *root = Some((path.to_owned(), dir));
        self.protected.store(false, Ordering::SeqCst);
        Ok(())
    }
    pub fn is_protected(&self) -> bool {
        self.protected.load(Ordering::SeqCst)
    }
    pub fn close_media(&self, url: Option<&str>) {
        if let Ok(mut current) = self.media.lock() {
            if url.is_none() || current.as_ref().map(|preview| preview.url.as_str()) == url {
                *current = None;
            }
        }
    }
    pub(super) fn with_root<T>(
        &self,
        workspace: &str,
        action: impl FnOnce(&Dir) -> Result<T, String>,
    ) -> Result<T, String> {
        let guard = self.root.lock().map_err(|e| e.to_string())?;
        let (id, root) = guard.as_ref().ok_or("No project is open.")?;
        if id != workspace {
            return Err("The active project has changed.".into());
        }
        action(root)
    }
}
#[derive(Serialize)]
pub struct Entry {
    pub name: String,
    pub path: String,
    pub directory: bool,
}
#[derive(Serialize)]
pub struct Document {
    content: String,
    revision: String,
}
pub(super) fn relative(path: &str, allow_root: bool) -> Result<&Path, String> {
    let value = Path::new(path);
    if (!allow_root && path.is_empty())
        || value
            .components()
            .any(|c| !matches!(c, Component::Normal(_)))
    {
        return Err("Invalid workspace-relative path.".into());
    }
    Ok(value)
}
fn revision(bytes: &[u8]) -> String {
    let mut hash = DefaultHasher::new();
    bytes.hash(&mut hash);
    format!("{:x}", hash.finish())
}
fn read(root: &Dir, path: &Path) -> Result<Document, String> {
    if !root
        .symlink_metadata(path)
        .map_err(|e| e.to_string())?
        .is_file()
    {
        return Err("Select a regular text file (symbolic links are not supported).".into());
    }
    let file = root
        .open(path)
        .map_err(|e| format!("Cannot open file: {e}"))?;
    let metadata = file.metadata().map_err(|e| e.to_string())?;
    if !metadata.is_file() {
        return Err("Select a regular text file.".into());
    }
    if metadata.len() > MAX_FILE_SIZE {
        return Err("Files larger than 5 MB are not supported yet.".into());
    }
    let mut bytes = Vec::new();
    file.take(MAX_FILE_SIZE + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() as u64 > MAX_FILE_SIZE {
        return Err("Files larger than 5 MB are not supported yet.".into());
    }
    if bytes.contains(&0) {
        return Err("Binary files cannot be opened in the code editor.".into());
    }
    let revision = revision(&bytes);
    let content =
        String::from_utf8(bytes).map_err(|_| "Only UTF-8 text files are supported.".to_string())?;
    Ok(Document { content, revision })
}
fn list(root: &Dir, path: &str) -> Result<Vec<Entry>, String> {
    let relative = relative(path, true)?;
    let mut entries = Vec::new();
    for item in root
        .read_dir(if path.is_empty() {
            Path::new(".")
        } else {
            relative
        })
        .map_err(|e| e.to_string())?
    {
        let item = item.map_err(|e| e.to_string())?;
        let Some(name) = item.file_name().to_str().map(str::to_owned) else {
            continue;
        };
        let kind = item.file_type().map_err(|e| e.to_string())?;
        // Do not follow links or special device files in the explorer.
        if !kind.is_dir() && !kind.is_file() {
            continue;
        }
        let child = if path.is_empty() {
            name.clone()
        } else {
            format!("{path}/{name}")
        };
        entries.push(Entry {
            name,
            path: child,
            directory: kind.is_dir(),
        });
    }
    entries.sort_by(|a, b| {
        b.directory
            .cmp(&a.directory)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
            .then_with(|| a.name.cmp(&b.name))
    });
    Ok(entries)
}
pub(super) fn validate_name(name: &str) -> Result<(), String> {
    let stem = name
        .split('.')
        .next()
        .unwrap_or_default()
        .to_ascii_uppercase();
    let reserved = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (stem.len() == 4
            && (stem.starts_with("COM") || stem.starts_with("LPT"))
            && matches!(stem.as_bytes()[3], b'1'..=b'9'));
    if name.is_empty()
        || name.len() > 255
        || name == "."
        || name == ".."
        || name.trim() != name
        || name.ends_with('.')
        || reserved
        || name
            .chars()
            .any(|c| c.is_control() || "/\\:*?\"<>|".contains(c))
    {
        return Err(
            "Enter a valid file or folder name without path separators or reserved characters."
                .into(),
        );
    }
    Ok(())
}

fn create(root: &Dir, parent: &str, name: &str, directory: bool) -> Result<Entry, String> {
    validate_name(name)?;
    let path = relative(parent, true)?;
    let dir = root
        .open_dir(if parent.is_empty() {
            Path::new(".")
        } else {
            path
        })
        .map_err(|e| e.to_string())?;
    let result = if directory {
        dir.create_dir(name)
    } else {
        dir.open_with(name, OpenOptions::new().write(true).create_new(true))
            .map(|_| ())
    };
    result.map_err(|error| {
        if error.kind() == std::io::ErrorKind::AlreadyExists {
            "A file or folder with that name already exists.".to_string()
        } else {
            format!("Could not create entry: {error}")
        }
    })?;
    Ok(Entry {
        name: name.into(),
        path: if parent.is_empty() {
            name.into()
        } else {
            format!("{parent}/{name}")
        },
        directory,
    })
}

fn save(root: &Dir, path: &str, content: &str, expected: &str) -> Result<String, String> {
    let path = relative(path, false)?;
    if content.len() as u64 > MAX_FILE_SIZE || content.contains('\0') {
        return Err("Save requires a UTF-8 text file smaller than 5 MB.".into());
    }
    // Pin the parent directory before creating/replacing anything. cap-std confines resolution
    // to the selected root, including symlink and concurrent directory replacement cases.
    let parent = root
        .open_dir(
            path.parent()
                .filter(|p| !p.as_os_str().is_empty())
                .unwrap_or(Path::new(".")),
        )
        .map_err(|e| e.to_string())?;
    let name = Path::new(path.file_name().ok_or("Invalid filename.")?);
    if parent
        .symlink_metadata(name)
        .map_err(|e| e.to_string())?
        .file_type()
        .is_symlink()
    {
        return Err("Saving symbolic links is not supported.".into());
    }
    if read(&parent, name)?.revision != expected {
        return Err("This file changed on disk. Your edits are safe. Close and reopen it to load the disk version, or copy your changes before discarding them.".into());
    }
    let permissions = parent
        .metadata(name)
        .map_err(|e| e.to_string())?
        .permissions();
    if permissions.readonly() {
        return Err("This file is read-only.".into());
    }
    let temp = format!(
        ".oneminute-save-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|e| e.to_string())?
            .as_nanos()
    );
    let mut file = parent
        .open_with(&temp, OpenOptions::new().write(true).create_new(true))
        .map_err(|e| e.to_string())?;
    let result = (|| {
        file.set_permissions(permissions)
            .map_err(|e| e.to_string())?;
        file.write_all(content.as_bytes())
            .map_err(|e| e.to_string())?;
        file.sync_all().map_err(|e| e.to_string())?;
        drop(file);
        if read(&parent, name)?.revision != expected {
            return Err(
                "This file changed on disk while saving. Your edits have not been overwritten."
                    .into(),
            );
        }
        parent
            .rename(&temp, &parent, name)
            .map_err(|e| e.to_string())?;
        Ok(revision(content.as_bytes()))
    })();
    if result.is_err() {
        let _ = parent.remove_file(&temp);
    }
    result
}
#[tauri::command]
pub fn workspace_set_dirty(
    state: crate::window_state::WindowState<Workspace>,
    workspace: String,
    dirty: bool,
) -> Result<(), String> {
    state.with_root(&workspace, |_| {
        state.protected.store(dirty, Ordering::SeqCst);
        Ok(())
    })
}
#[tauri::command]
pub async fn workspace_create(
    state: crate::window_state::WindowState<Workspace>,
    workspace: String,
    parent: String,
    name: String,
    directory: bool,
) -> Result<Entry, String> {
    state.with_root(&workspace, |root| create(root, &parent, &name, directory))
}
#[tauri::command]
pub async fn workspace_list(
    state: crate::window_state::WindowState<Workspace>,
    workspace: String,
    path: String,
) -> Result<Vec<Entry>, String> {
    state.with_root(&workspace, |root| list(root, &path))
}
#[tauri::command]
pub async fn workspace_read(
    state: crate::window_state::WindowState<Workspace>,
    workspace: String,
    path: String,
) -> Result<Document, String> {
    state.with_root(&workspace, |root| read(root, relative(&path, false)?))
}
#[tauri::command]
pub async fn workspace_save(
    state: crate::window_state::WindowState<Workspace>,
    workspace: String,
    path: String,
    content: String,
    revision: String,
) -> Result<String, String> {
    state.with_root(&workspace, |root| save(root, &path, &content, &revision))
}
fn read_image(root: &Dir, path: &Path) -> Result<String, String> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    if !root
        .symlink_metadata(path)
        .map_err(|e| e.to_string())?
        .is_file()
    {
        return Err("Select a regular image file.".into());
    }
    let file = root.open(path).map_err(|e| e.to_string())?;
    const LIMIT: u64 = 25 * 1024 * 1024;
    if file.metadata().map_err(|e| e.to_string())?.len() > LIMIT {
        return Err("Image exceeds 25 MB.".into());
    }
    let mut bytes = Vec::new();
    file.take(LIMIT + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() as u64 > LIMIT {
        return Err("Image exceeds 25 MB.".into());
    }
    let mime = crate::workspace_media::media_type(path)
        .filter(|mime| mime.starts_with("image/"))
        .ok_or("Unsupported image type.")?;
    Ok(format!("data:{mime};base64,{}", STANDARD.encode(bytes)))
}
#[tauri::command]
pub fn workspace_image(
    state: crate::window_state::WindowState<Workspace>,
    workspace: String,
    path: String,
) -> Result<String, String> {
    state.with_root(&workspace, |root| read_image(root, relative(&path, false)?))
}
