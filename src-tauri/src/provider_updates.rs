//! Once per launch, update only previously installed, Build-managed providers.
//! Each window observes the same transfers. A window never supplies a URL or version.
use crate::{
    auth::CodexAuth,
    claude_auth::ClaudeAuth,
    provider_install,
    provider_login::Progress,
    provider_runtime::{Provider, release},
};
use serde::Serialize;
use std::{
    collections::BTreeMap,
    path::Path,
    sync::{Mutex, Once},
    time::Duration,
};
use tauri::{AppHandle, Emitter, EventTarget, Manager, State};

#[derive(Clone, Serialize)]
pub struct Update {
    version: String,
    progress: Option<Progress>,
    error: Option<String>,
}
type Transfers = BTreeMap<&'static str, Update>;

#[derive(Default)]
pub struct Updates {
    started: Once,
    transfers: Mutex<Transfers>,
}

impl Updates {
    fn publish(&self, app: &AppHandle, provider: Provider, update: Option<Update>) {
        let mut transfers = self.transfers.lock().unwrap();
        if let Some(update) = update {
            transfers.insert(provider.title(), update);
        } else {
            transfers.remove(provider.title());
        }
        for label in app
            .windows()
            .keys()
            .filter(|label| crate::desktop::is_ide(label))
        {
            let _ = app.emit_to(EventTarget::webview(label), "provider-updates", &*transfers);
        }
    }
}

async fn available(
    provider: Provider,
    base: &Path,
    target: [u32; 3],
) -> Option<std::path::PathBuf> {
    let mut installed = provider.installed();
    if let Some(chosen) = provider.chosen(base) {
        installed.retain(|path| path != &chosen);
        installed.insert(0, chosen);
    }
    for path in installed {
        let mut cmd = crate::background::command(&path);
        cmd.current_dir(base)
            .arg("--version")
            .env("CLAUDE_CONFIG_DIR", base.join("claude"))
            .env("CODEX_HOME", base.join("codex"))
            .stdin(std::process::Stdio::null());
        let Ok(output) = crate::background::output(cmd, Duration::from_secs(5)).await else {
            continue;
        };
        if output.status.success()
            && release(&String::from_utf8_lossy(&output.stdout)).is_some_and(|v| v >= target)
        {
            return Some(path);
        }
    }
    None
}

async fn update(app: AppHandle, provider: Provider) {
    let Ok(base) = app.path().app_local_data_dir() else {
        return;
    };
    if provider.is_managed(&base) {
        return;
    }
    let Some((installed, _)) = provider.previous(&base) else {
        return;
    };
    let version = provider.package().version;
    let Some(target) = release(&version) else {
        return;
    };
    if installed >= target {
        return;
    }

    let updates = app.state::<Updates>();
    let publish = |progress, error| {
        updates.publish(
            &app,
            provider,
            Some(Update {
                version: version.clone(),
                progress,
                error,
            }),
        )
    };
    let external = available(provider, &base, target).await;
    if let Some(program) = &external {
        if provider.chosen(&base).as_ref() == Some(program) {
            return;
        }
        if provider.choose(&base, program).is_err() {
            publish(
                None,
                Some(format!(
                    "Couldn’t select the installed {}.",
                    provider.title()
                )),
            );
            return;
        }
    } else {
        publish(Some(Progress::default()), None);
        let result = provider_install::install(
            provider,
            &app,
            &base,
            |progress| publish(Some(progress), None),
            std::future::pending(),
        )
        .await;
        if let Err(error) = result {
            publish(None, Some(error));
            return;
        }
    }
    match provider {
        Provider::Codex => app.state::<CodexAuth>().updated(&app).await,
        Provider::Claude => app.state::<ClaudeAuth>().updated(&app),
    }
    if external.is_none() {
        publish(None, None);
        tokio::time::sleep(Duration::from_secs(2)).await;
        updates.publish(&app, provider, None);
    }
}

#[tauri::command]
pub fn provider_updates(app: AppHandle, state: State<'_, Updates>) -> Transfers {
    state.started.call_once(|| {
        for provider in [Provider::Claude, Provider::Codex] {
            tauri::async_runtime::spawn(update(app.clone(), provider));
        }
    });
    state.transfers.lock().unwrap().clone()
}
