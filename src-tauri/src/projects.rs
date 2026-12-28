use serde::{Deserialize, Serialize};
use tauri::Manager;
use std::path::{Path, PathBuf};
use tokio::sync::Mutex;

#[derive(Default)]
pub struct ProjectOperations(Mutex<()>);

#[derive(Clone, Deserialize, Serialize, PartialEq, Eq)]
pub struct Project {
    pub name: String,
    pub path: String,
}

fn project(path: PathBuf) -> Result<Project, String> {
    let path = path
        .canonicalize()
        .map_err(|_| "The project folder is unavailable.")?;
    if !path.is_dir() {
        return Err("Select a project folder.".into());
    }
    Ok(Project {
        name: path
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_else(|| "Project".into()),
        path: path.into_os_string().into_string().map_err(|_| "The folder path contains unsupported characters.")?,
    })
}

async fn select_project(
    app: &tauri::AppHandle,
    path: PathBuf,
    workspace: &crate::workspace::Workspace,
    window: &tauri::Window,
) -> Result<Project, String> {
    let selected = project(path)?;
    crate::storage::require_project_trust(app, window, &selected.path).await?;
    let monitor = app.state::<crate::window_state::WindowStates<crate::storage::Monitor>>().get(window.label());
    let handle = app.clone();
    let root = selected.path.clone();
    tokio::task::spawn_blocking(move || monitor.select(&handle, &root).map_err(|e| e.to_string()))
        .await.map_err(|e| e.to_string())??;
    app.state::<crate::window_state::WindowStates<crate::agents::Agents>>().get(window.label()).close();
    workspace.select(&selected.path)?;
    crate::desktop::remember_window(app, window.label(), &selected.path);
    let _ = window.set_title(&format!("{} — OneMinute Build", selected.name));
    Ok(selected)
}

async fn choose_folder(app: &tauri::AppHandle, window: &tauri::Window, title: &str) -> Result<Option<PathBuf>, String> {
    let _ = window.set_focus();
    crate::native_ui::pick_folder(app, window, title).await
}

fn valid_name(name: &str) -> bool {
    let reserved = [
        "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
        "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
    ];
    !name.is_empty()
        && name.len() <= 100
        && name != "."
        && name != ".."
        && !name.starts_with('.')
        && !name.ends_with(['.', ' '])
        && !name
            .chars()
            .any(|c| c.is_control() || "/\\:*?\"<>|".contains(c))
        && !reserved.contains(
            &name
                .split('.')
                .next()
                .unwrap_or_default()
                .to_ascii_uppercase()
                .as_str(),
        )
}

fn repository_name(repository: &str) -> Result<String, String> {
    let invalid = || {
        "Enter an HTTPS or SSH Git repository URL (without embedded passwords or tokens)."
            .to_string()
    };
    if repository.chars().any(char::is_whitespace) || repository.chars().any(char::is_control) {
        return Err(invalid());
    }
    let path = if repository.starts_with("https://") || repository.starts_with("ssh://") {
        let url = tauri::Url::parse(repository).map_err(|_| invalid())?;
        if url.host_str().is_none()
            || url.host_str().is_some_and(|host| host.starts_with('-'))
            || url.password().is_some()
            || url.query().is_some()
            || url.fragment().is_some()
            || (url.scheme() == "https" && !url.username().is_empty())
        {
            return Err(invalid());
        }
        url.path().to_string()
    } else if let Some(remote) = repository.strip_prefix("git@") {
        let (host, path) = remote.split_once(':').ok_or_else(invalid)?;
        if host.is_empty()
            || host.starts_with('-')
            || !host
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || ".-".contains(c))
            || path.starts_with('-')
        {
            return Err(invalid());
        }
        path.to_string()
    } else {
        return Err(invalid());
    };
    let name = path
        .trim_end_matches('/')
        .rsplit('/')
        .next()
        .unwrap_or_default()
        .trim_end_matches(".git");
    if !valid_name(name) {
        return Err("The repository URL does not contain a valid project folder name.".into());
    }
    Ok(name.to_string())
}

fn create_folder(parent: &Path, name: &str) -> Result<PathBuf, String> {
    if !valid_name(name) {
        return Err(
            "Use a valid project name without slashes or special filename characters.".into(),
        );
    }
    let parent = parent
        .canonicalize()
        .map_err(|_| "The selected location is unavailable.")?;
    let destination = parent.join(name);
    std::fs::create_dir(&destination).map_err(|error| {
        if error.kind() == std::io::ErrorKind::AlreadyExists {
            "A folder with that name already exists. Choose another name or location.".to_string()
        } else {
            "Unable to create a folder in the selected location.".to_string()
        }
    })?;
    Ok(destination)
}

#[tauri::command]
pub async fn open_project(
    app: tauri::AppHandle,
    window: tauri::Window,
    state: crate::window_state::WindowState<ProjectOperations>,
    workspace: crate::window_state::WindowState<crate::workspace::Workspace>,
) -> Result<Option<Project>, String> {
    let _operation = state
        .0
        .try_lock()
        .map_err(|_| "Another project operation is already running.")?;
    let Some(path) = choose_folder(&app, &window, "Open a project").await? else { return Ok(None); };
    select_project(&app, path, &workspace, &window).await.map(Some)
}

#[tauri::command]
pub async fn open_recent_project(
    app: tauri::AppHandle,
    window: tauri::Window,
    state: crate::window_state::WindowState<ProjectOperations>,
    workspace: crate::window_state::WindowState<crate::workspace::Workspace>,
    path: String,
) -> Result<Project, String> {
    let _operation = state
        .0
        .try_lock()
        .map_err(|_| "Another project operation is already running.")?;
    let path = PathBuf::from(path);
    if !path.is_absolute() {
        return Err("The saved project path is invalid. Open the folder again.".into());
    }
    select_project(&app, path, &workspace, &window).await
}

#[tauri::command]
pub async fn create_project(
    app: tauri::AppHandle,
    window: tauri::Window,
    state: crate::window_state::WindowState<ProjectOperations>,
    workspace: crate::window_state::WindowState<crate::workspace::Workspace>,
    name: String,
) -> Result<Option<Project>, String> {
    let _operation = state
        .0
        .try_lock()
        .map_err(|_| "Another project operation is already running.")?;
    let name = name.trim();
    if !valid_name(name) {
        return Err("Enter a valid project folder name.".into());
    }
    let Some(parent) = choose_folder(&app, &window, "Choose where to create your project").await? else {
        return Ok(None);
    };
    select_project(&app, create_folder(&parent, name)?, &workspace, &window).await.map(Some)
}

#[tauri::command]
pub async fn clone_repository(
    app: tauri::AppHandle,
    window: tauri::Window,
    state: crate::window_state::WindowState<ProjectOperations>,
    workspace: crate::window_state::WindowState<crate::workspace::Workspace>,
    repository: String,
    progress: tauri::ipc::Channel<crate::project_clone::CloneProgress>,
) -> Result<Option<Project>, String> {
    let _operation = state
        .0
        .try_lock()
        .map_err(|_| "Another project operation is already running.")?;
    let repository = repository.trim();
    let name = repository_name(repository)?;
    let Some(parent) = choose_folder(&app, &window, "Choose where to clone the repository").await? else {
        return Ok(None);
    };
    let destination = create_folder(&parent, &name)?;
    if let Err(error) = crate::project_clone::clone_into(repository, &destination, |update| { let _ = progress.send(update); }).await {
        // Remove only an empty reserved folder; never delete partial or user-written files.
        let _ = std::fs::remove_dir(&destination);
        return Err(error);
    }
    let _ = progress.send(crate::project_clone::CloneProgress { stage: "opening", percent: None });
    select_project(&app, destination, &workspace, &window).await.map(Some)
}
