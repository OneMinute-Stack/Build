//! One signed download per application. Webviews can request an operation, never
//! supply an installer, URL, signature, or verification key.
use crate::{desktop, window_state::WindowStates, workspace::Workspace};
use serde::{Deserialize, Serialize};
use std::{path::PathBuf, sync::Mutex, time::Duration};
use tauri::{AppHandle, Emitter, EventTarget, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};

#[derive(Default)]
pub struct Updates {
    status: Mutex<Status>,
    // Held across the whole check/download or install, shared by all windows.
    pending: tokio::sync::Mutex<Option<Update>>,
}

#[derive(Clone, Default, Serialize)]
#[serde(tag = "phase", rename_all = "camelCase")]
pub enum Status {
    Manual,
    #[default]
    Idle,
    Checking,
    Current {
        checked: i64,
    },
    Downloading {
        version: String,
        percent: Option<u8>,
    },
    Ready {
        version: String,
    },
    Installing {
        version: String,
    },
    Failed {
        message: &'static str,
        version: Option<String>,
    },
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Action {
    Status,
    Check,
    Install { version: String },
}

impl Updates {
    fn publish(&self, app: &AppHandle, status: Status) -> Status {
        *self.status.lock().unwrap() = status.clone();
        for label in app.windows().keys().filter(|label| desktop::is_ide(label)) {
            let _ = app.emit_to(EventTarget::webview(label), "build-update", &status);
        }
        status
    }
}

fn cache_file(app: &AppHandle) -> Result<PathBuf, &'static str> {
    app.path()
        .app_cache_dir()
        .map(|dir| dir.join("updater").join("pending.bin"))
        .map_err(|_| "Couldn’t locate the update cache.")
}

fn valid_asset(url: &tauri::Url, version: &str) -> bool {
    url.scheme() == "https"
        && url.host_str() == Some("github.com")
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
        && url.path().starts_with(&format!(
            "/OneMinute-Stack/Build/releases/download/{}-v{version}/",
            std::env::consts::OS
        ))
}

async fn download(app: &AppHandle, state: &Updates, update: &Update) -> Result<(), &'static str> {
    let path = cache_file(app)?;
    let version = &update.version;
    if !valid_asset(&update.download_url, version) {
        return Err("The release has an invalid download address.");
    }
    let progress = |percent| {
        state.publish(
            app,
            Status::Downloading {
                version: version.clone(),
                percent,
            },
        );
    };
    progress(None);
    cache_download(path, update, progress).await
}

async fn cache_download(
    path: PathBuf,
    update: &Update,
    progress: impl Fn(Option<u8>),
) -> Result<(), &'static str> {
    // Reuse a previous session's download only against freshly fetched metadata.
    if let Ok(bytes) = tokio::fs::read(&path).await
        && update.verify(&bytes).is_ok()
    {
        return Ok(());
    }
    let mut received = 0u64;
    let mut last = None;
    let bytes = update
        .download(
            |size, total| {
                received += size as u64;
                let percent = total
                    .filter(|&n| n > 0)
                    .map(|n| (received * 100 / n).min(100) as u8);
                if last != percent {
                    last = percent;
                    progress(percent);
                }
            },
            || {},
        )
        .await
        .map_err(|error| {
            crate::diagnostics::update_failed(&error);
            "Couldn’t download or verify this update. Try again or open the release notes."
        })?;
    // Avoid retaining a full app bundle in memory while the user keeps working.
    let dir = path.parent().unwrap();
    let error = "Couldn’t save the update. Check available disk space and try again.";
    tokio::fs::create_dir_all(dir).await.map_err(|_| error)?;
    let mut file = tempfile::NamedTempFile::new_in(dir).map_err(|_| error)?;
    tokio::task::spawn_blocking(move || {
        use std::io::Write;
        file.write_all(&bytes)?;
        file.persist(path)?;
        Ok::<_, std::io::Error>(())
    })
    .await
    .map_err(|_| error)?
    .map_err(|_| error)
}

async fn check(app: &AppHandle) -> Result<Option<Update>, &'static str> {
    let builder = app
        .updater_builder()
        .timeout(Duration::from_secs(15))
        .configure_client(|client| client.read_timeout(Duration::from_secs(60)));
    #[cfg(windows)]
    let builder = {
        // The Windows installer quits directly, bypassing RunEvent::Exit.
        let app = app.clone();
        builder.on_before_exit(move || {
            crate::shutdown(&app);
            app.cleanup_before_exit();
        })
    };
    let updater = builder
        .build()
        .map_err(|_| "The updater isn’t configured correctly.")?;
    updater
        .check()
        .await
        .map_err(|error| {
            crate::diagnostics::update_failed(&error);
            "Couldn’t check for updates. Try again or open the release notes."
        })
}

fn protected(app: &AppHandle) -> bool {
    app.state::<WindowStates<Workspace>>()
        .values()
        .iter()
        .any(|workspace| workspace.is_protected())
}

async fn install(app: &AppHandle, update: Update) -> Result<(), &'static str> {
    let bytes = tokio::fs::read(cache_file(app)?)
        .await
        .map_err(|_| "The downloaded update is missing. Download it again.")?;
    if protected(app) {
        return Err("Save your work in every window and wait for pending operations to finish.");
    }
    // install() verifies the bytes and signed version again after reading from disk.
    crate::diagnostics::installing(true);
    let result = tokio::task::spawn_blocking(move || update.install(bytes)).await;
    if !matches!(result, Ok(Ok(()))) {
        crate::diagnostics::installing(false);
        if let Ok(Err(error)) = &result {
            crate::diagnostics::update_failed(error);
        }
        // Windows prepares to quit before it opens the installer.
        crate::diagnostics::resume();
        return Err("Couldn’t install the update. Check permissions or open the release notes.");
    }
    // Windows delegates relaunch to the installer and does not return here.
    app.request_restart();
    Ok(())
}

#[tauri::command]
pub async fn build_update(
    app: AppHandle,
    state: tauri::State<'_, Updates>,
    action: Action,
) -> Result<Status, &'static str> {
    // A dev binary must never replace itself or the installed app.
    if cfg!(debug_assertions)
        || app.config().plugins.0["updater"]["pubkey"]
            .as_str()
            .is_none_or(str::is_empty)
    {
        return Ok(Status::Manual);
    }
    let snapshot = || state.status.lock().unwrap().clone();
    if matches!(action, Action::Status) {
        return Ok(snapshot());
    }
    let Ok(mut pending) = state.pending.try_lock() else {
        return Ok(snapshot());
    };
    if matches!(snapshot(), Status::Installing { .. }) {
        return Ok(snapshot());
    }
    if let Action::Install { version } = action {
        let update = pending
            .as_ref()
            .filter(|u| u.version == version)
            .ok_or("Check for updates again.")?;
        if protected(&app) {
            return Err(
                "Save your work in every window and wait for pending operations to finish.",
            );
        }
        state.publish(
            &app,
            Status::Installing {
                version: version.clone(),
            },
        );
        if let Err(message) = install(&app, update.clone()).await {
            *pending = None;
            state.publish(
                &app,
                Status::Failed {
                    message,
                    version: Some(version),
                },
            );
            return Err(message);
        }
        return Ok(snapshot());
    }

    state.publish(&app, Status::Checking);
    let status = match check(&app).await {
        Ok(Some(update)) => {
            let version = update.version.clone();
            *pending = None;
            match download(&app, &state, &update).await {
                Ok(()) => {
                    *pending = Some(update);
                    Status::Ready { version }
                }
                Err(message) => Status::Failed {
                    version: Some(version),
                    message,
                },
            }
        }
        Ok(None) => {
            *pending = None;
            if let Ok(path) = cache_file(&app) {
                let _ = tokio::fs::remove_file(path).await;
            }
            Status::Current {
                checked: chrono::Utc::now().timestamp_millis(),
            }
        }
        Err(message) => match pending.as_ref() {
            Some(update) => {
                state.publish(
                    &app,
                    Status::Ready {
                        version: update.version.clone(),
                    },
                );
                return Err(message);
            }
            None => Status::Failed {
                version: None,
                message,
            },
        },
    };
    Ok(state.publish(&app, status))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tauri::test::{mock_builder, mock_context, noop_assets};

    #[test]
    fn only_accept_assets_from_the_expected_release() {
        let url = format!(
            "https://github.com/OneMinute-Stack/Build/releases/download/{}-v0.1.1/Build",
            std::env::consts::OS
        );
        assert!(valid_asset(&url.parse().unwrap(), "0.1.1"));
        for other in [
            url.replace("https:", "http:"),
            url.replace("github.com", "github.com.example.org"),
            url.replace("v0.1.1", "v0.1.10"),
            url.replace(std::env::consts::OS, "another-os"),
            url.replace("Build/", "Other/"),
        ] {
            assert!(!valid_asset(&other.parse().unwrap(), "0.1.1"));
        }
    }

    #[tokio::test]
    async fn signed_package_must_match_version_and_contents() {
        use tokio::{
            io::{AsyncReadExt, AsyncWriteExt},
            net::TcpListener,
        };
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        // Throwaway test key and Tauri signature of the text "test update".
        let mut context = mock_context(noop_assets());
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        context
            .config_mut()
            .plugins
            .0
            .insert("updater".into(), config["plugins"]["updater"].clone());
        let app = mock_builder().plugin(tauri_plugin_updater::Builder::new().pubkey("dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDM3NTk5QzJBRTk0QzZEM0QKUldROWJVenBLcHhaTjJhQjhpb0xTVmVRK05QVHF5Z2hlNlJCc0hHVFl6alhmSGJnYytjZS9ERXQK").build()).build(context).unwrap();
        let updater = app
            .updater_builder()
            .target("darwin-aarch64-app")
            .no_proxy()
            .timeout(Duration::from_secs(5))
            .endpoints(vec![format!("{base}/latest.json").parse().unwrap()])
            .unwrap()
            .build()
            .unwrap();
        let mut manifest = json!({"version":"0.1.1","platforms":{"darwin-aarch64-app":{
            "url": format!("{base}/fixture.app.tar.gz"),
            "signature":"dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVROWJVenBLcHhaTi9MeUhGcXEyOEJXejgvMXpBb2dQRGJkZXc0c2U5dmZvS0xmdnVTN3VIanp2bGQzRmd6UmErVFZNcitqMGpoYStQL1dVTm8ramRvZ3lQNFVuWWlrNHdrPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk4Mzg5MDU2CWZpbGU6QnVpbGQuYXBwLnRhci5negl2ZXJzaW9uOjAuMS4xClNBWnZLdVZQMnNZTCtyb2FqMU05bEJMWXB3MWJINWFQaTdzRDRRTWU0NWVaTmtjYzBBMDJjbHFNbzYyTVMwb01CT3l6V0xHUWdLZ0ZzUkI2UjZybEF3PT0K"
        }}});
        let metadata = manifest.to_string();
        let server = tokio::spawn(async move {
            for body in [metadata, "test update".to_owned()] {
                let (mut client, _) = listener.accept().await.unwrap();
                client.read(&mut [0u8; 4096]).await.unwrap();
                let response = format!(
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                client.write_all(response.as_bytes()).await.unwrap();
            }
        });
        let update = updater.check().await.unwrap().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("pending.bin");
        std::fs::write(&file, b"stale").unwrap();
        cache_download(file.clone(), &update, |_| {}).await.unwrap();
        server.await.unwrap();
        assert_eq!(std::fs::read(&file).unwrap(), b"test update");
        // There is no server now. A verified cache hit needs no second download.
        cache_download(file, &update, |_| panic!("unexpected download"))
            .await
            .unwrap();
        assert!(update.verify(b"tampered").is_err());
        manifest["version"] = json!("0.1.2");
        assert!(
            updater
                .restore_update(manifest.clone())
                .unwrap()
                .unwrap()
                .verify(b"test update")
                .is_err()
        );
        for version in ["0.1.0", "0.0.9"] {
            manifest["version"] = json!(version);
            assert!(updater.restore_update(manifest.clone()).unwrap().is_none());
        }
    }
}
