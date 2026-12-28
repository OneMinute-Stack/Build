use crate::projects::Project;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{
        Mutex,
        atomic::{AtomicU64, Ordering},
    },
};
use tauri::Manager;

#[derive(Clone, Default, Serialize)]
pub struct Launch {
    pub home: bool,
    pub path: Option<String>,
}
#[derive(Default)]
pub struct Desktop {
    launches: Mutex<HashMap<String, Launch>>,
    sequence: AtomicU64,
    recent: Mutex<Option<Vec<Project>>>,
}

pub fn is_ide(label: &str) -> bool {
    label == "main"
        || label
            .strip_prefix("ide-")
            .is_some_and(|suffix| !suffix.is_empty() && suffix.bytes().all(|c| c.is_ascii_digit()))
}

pub fn new_window(app: &tauri::AppHandle, path: Option<String>) -> Result<(), String> {
    let state = app.state::<Desktop>();
    let label = format!("ide-{}", state.sequence.fetch_add(1, Ordering::Relaxed) + 1);
    let mut config = app
        .config()
        .app
        .windows
        .first()
        .cloned()
        .ok_or("Missing IDE window configuration")?;
    config.label = label.clone();
    config.title = "OneMinute Build".into();
    config.url = tauri::WebviewUrl::App("index.html".into());
    state
        .launches
        .lock()
        .unwrap()
        .insert(label.clone(), Launch { home: true, path });
    if let Err(error) =
        tauri::WebviewWindowBuilder::from_config(app, &config).and_then(|builder| builder.build())
    {
        state.launches.lock().unwrap().remove(&label);
        return Err(error.to_string());
    }
    Ok(())
}

pub fn report_error(app: &tauri::AppHandle, error: String) {
    crate::native_ui::report(app, "Unable to open project", error);
}

// Called after installing the frontend listener, so OS open requests are not
// lost while the renderer or authentication status is still loading.
#[tauri::command]
pub fn desktop_launch(app: tauri::AppHandle, window: tauri::Window) -> Launch {
    app.state::<Desktop>()
        .launches
        .lock()
        .unwrap()
        .get(window.label())
        .cloned()
        .unwrap_or_default()
}

pub fn remember_window(app: &tauri::AppHandle, owner: &str, path: &str) {
    app.state::<Desktop>().launches.lock().unwrap().insert(
        owner.into(),
        Launch {
            home: true,
            path: Some(path.into()),
        },
    );
}

pub fn forget_window(app: &tauri::AppHandle, owner: &str) {
    app.state::<Desktop>()
        .launches
        .lock()
        .unwrap()
        .remove(owner);
}

pub fn open_folders(app: &tauri::AppHandle, _owner: Option<&str>, paths: Vec<PathBuf>) {
    // Leave the native drag/menu callback before creating another WebView.
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut seen = std::collections::HashSet::new();
        for path in paths {
            let path = match path.canonicalize() {
                Ok(path) => path,
                Err(error) => {
                    report_error(&app, format!("Cannot open {}: {error}", path.display()));
                    continue;
                }
            };
            if !path.is_dir() || !seen.insert(path.clone()) {
                continue;
            }
            if let Err(error) = new_window(&app, Some(path.to_string_lossy().into_owned())) {
                report_error(&app, error);
            }
        }
    });
}

#[derive(Deserialize)]
pub struct RecentHistory {
    projects: Vec<Project>,
}
fn normalize_history(projects: Vec<Project>) -> Vec<Project> {
    let mut recent = Vec::<Project>::new();
    for project in projects {
        if !project.name.trim().is_empty()
            && PathBuf::from(&project.path).is_absolute()
            && PathBuf::from(&project.path).is_dir()
            && !recent.iter().any(|entry| entry.path == project.path)
        {
            recent.push(project);
            if recent.len() == 7 {
                break;
            }
        }
    }
    recent
}

#[tauri::command]
pub fn desktop_recent_projects(
    app: tauri::AppHandle,
    history: RecentHistory,
) -> Result<Vec<Project>, String> {
    let recent = normalize_history(history.projects);
    let state = app.state::<Desktop>();
    let mut saved = state.recent.lock().unwrap();
    if saved.as_ref() == Some(&recent) {
        return Ok(recent);
    }
    *saved = Some(recent.clone());
    Ok(recent)
}

#[cfg(target_os = "macos")]
pub fn recent_projects(app: &tauri::AppHandle) -> Vec<Project> {
    app.state::<Desktop>()
        .recent
        .lock()
        .unwrap()
        .clone()
        .unwrap_or_default()
}
