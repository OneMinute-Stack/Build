mod state;

use chrono::Utc;
use state::State;
use std::{
    fs,
    io::Write,
    path::PathBuf,
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::{Emitter, Manager};

pub struct Telemetry {
    state: Mutex<State>,
    path: PathBuf,
    enabled: tokio::sync::watch::Sender<bool>,
}

impl Telemetry {
    fn save(&self) -> std::io::Result<()> {
        let mut state = self.state.lock().unwrap();
        if !state.dirty {
            return Ok(());
        }
        let directory = self.path.parent().unwrap();
        fs::create_dir_all(directory)?;
        let mut file = tempfile::NamedTempFile::new_in(directory)?;
        file.write_all(&serde_json::to_vec(&*state)?)?;
        file.as_file().sync_all()?;
        file.persist(&self.path)?;
        state.dirty = false;
        Ok(())
    }
}

pub fn start(app: &tauri::AppHandle) {
    if !crate::build_backend::reports_enabled() {
        return;
    }
    let Ok(directory) = app.path().app_local_data_dir() else {
        return;
    };
    // Development never creates production installations or enables analytics by default.
    let path = directory.join(if cfg!(debug_assertions) {
        "telemetry-development.json"
    } else {
        "telemetry.json"
    });
    let mut state = match fs::metadata(&path) {
        Ok(metadata) if metadata.len() <= 8192 => fs::read(&path)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_else(State::new),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            let mut state = State::new();
            let _ = state.set_enabled(!cfg!(debug_assertions), Utc::now().date_naive());
            state
        }
        _ => State::new(), // An unreadable preference must not opt the user back in.
    };
    let today = Utc::now().date_naive();
    state.prune(today);
    state.launch(today);
    let (enabled, mut preference) = tokio::sync::watch::channel(state.enabled);
    let telemetry = Telemetry {
        state: Mutex::new(state),
        path,
        enabled,
    };
    // Never send an installation ID that could not be saved for the next launch.
    if telemetry.save().is_err() {
        return;
    }
    app.manage(telemetry);
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let Ok(client) = reqwest::Client::builder()
            .timeout(Duration::from_secs(10))
            .redirect(reqwest::redirect::Policy::none())
            .build()
        else {
            return;
        };
        let mut timer = tokio::time::interval(Duration::from_secs(30));
        timer.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        let mut attempted: Option<Instant> = None;
        loop {
            timer.tick().await;
            let telemetry = app.state::<Telemetry>();
            telemetry
                .state
                .lock()
                .unwrap()
                .prune(Utc::now().date_naive());
            if telemetry.save().is_err() {
                continue;
            }
            if attempted.is_some_and(|time| time.elapsed() < Duration::from_secs(300)) {
                continue;
            }
            let pending = telemetry.state.lock().unwrap().pending(Utc::now().date_naive());
            let Some(payload) = pending else {
                continue;
            };
            attempted = Some(Instant::now());
            let Ok(body) = serde_json::to_vec(&payload) else {
                continue;
            };
            if !*preference.borrow_and_update() {
                continue;
            }
            let result = tokio::select! {
                biased;
                _ = preference.changed() => continue,
                result = crate::installation_auth::post(crate::installation_auth::Identity::Reports, &client, "/v1/telemetry", body, "application/json", None) => result,
            };
            if result.is_ok_and(|response| response.status() == reqwest::StatusCode::ACCEPTED) {
                let updated = {
                    let mut state = telemetry.state.lock().unwrap();
                    state.acknowledge(&payload);
                    state.updated()
                };
                let _ = telemetry.save();
                // Older totals went first. The new version must not wait for the usual pause.
                if updated {
                    attempted = None;
                    timer.reset_immediately();
                }
            }
        }
    });
}

pub fn window_event(window: &tauri::Window, event: &tauri::WindowEvent) {
    if matches!(
        event,
        tauri::WindowEvent::Focused(false) | tauri::WindowEvent::Destroyed
    ) {
        if let Some(telemetry) = window.app_handle().try_state::<Telemetry>() {
            telemetry.state.lock().unwrap().pause(window.label());
        }
    }
}

pub fn save(app: &tauri::AppHandle) {
    if let Some(telemetry) = app.try_state::<Telemetry>() {
        let _ = telemetry.save();
    }
}

#[tauri::command]
pub fn telemetry_pulse(webview: tauri::Webview, active: bool) {
    if !crate::webview_security::trusted_caller(&webview) {
        return;
    }
    let window = webview.window();
    let active = active
        && window.is_focused().unwrap_or(false)
        && window.is_visible().unwrap_or(false)
        && !window.is_minimized().unwrap_or(true);
    if let Some(telemetry) = webview.app_handle().try_state::<Telemetry>() {
        telemetry
            .state
            .lock()
            .unwrap()
            .pulse(window.label(), active, Instant::now(), Utc::now());
    }
}

#[tauri::command]
pub fn telemetry_settings(webview: tauri::Webview, enabled: Option<bool>) -> Result<bool, String> {
    const ERROR: &str = "Couldn’t update usage analytics";
    if !crate::webview_security::trusted_caller(&webview) {
        return Err(ERROR.into());
    }
    if !crate::build_backend::reports_enabled() {
        return Ok(false);
    }
    let app = webview.app_handle();
    let telemetry = app.try_state::<Telemetry>().ok_or(ERROR)?;
    if let Some(enabled) = enabled {
        telemetry
            .state
            .lock()
            .unwrap()
            .set_enabled(enabled, Utc::now().date_naive())
            .map_err(|_| ERROR)?;
        telemetry.enabled.send_replace(enabled);
        // Disabling also deletes unsent totals and the local random identifier.
        let saved = telemetry.save();
        let _ = app.emit("telemetry-changed", enabled);
        saved.map_err(|_| ERROR)?;
    }
    let enabled = telemetry.state.lock().unwrap().enabled;
    Ok(enabled)
}
