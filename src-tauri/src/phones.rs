// Pairs the user's own phones and shows their screens: one iPhone and one Android phone at a time.
// Their folders are separate from the emulator's, because deleting it removes that whole folder.
use crate::devices::{locations, response};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    path::PathBuf,
    process::Stdio,
    sync::{Arc, Mutex as StdMutex},
    time::Duration,
};
use tauri::ipc::Channel;
use tokio::{
    io::{AsyncBufReadExt, BufReader},
    process::Child,
    sync::{Mutex, Notify},
    time::timeout,
};

#[cfg(target_os = "macos")]
mod iphone;

struct Running {
    child: Child,
    session: Value,
    /// Why the session ended by itself: nobody was watching, or the phone went away.
    ended: Arc<StdMutex<Option<Value>>>,
}

#[derive(Default)]
struct Slot {
    running: Mutex<Option<Running>>,
    cancel: Notify,
}

#[derive(Default)]
pub struct Phones {
    #[cfg(target_os = "macos")]
    ios: iphone::Engine,
    android: Slot,
}

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "lowercase")]
pub enum Platform {
    #[cfg(target_os = "macos")]
    Ios,
    Android,
}

#[derive(Deserialize, PartialEq, Clone, Copy)]
#[serde(rename_all = "lowercase")]
pub enum Action {
    Check,
    Install,
    Pair,
    Connect,
    Disconnect,
    Forget,
}

#[cfg(target_os = "macos")]
impl Phones {
    pub fn close(&self) {
        tauri::async_runtime::block_on(self.ios.shutdown());
    }
}

impl Phones {
    pub(crate) async fn current(&self, platform: Platform) -> Option<Value> {
        match platform {
            #[cfg(target_os = "macos")]
            Platform::Ios => self.ios.current().await,
            Platform::Android => {
                #[cfg(feature = "e2e")]
                if let Some(phone) = crate::e2e::connected_phone() {
                    return Some(phone);
                }
                let mut running = self.android.running.lock().await;
                let engine = running.as_mut()?;
                if engine.ended.lock().ok()?.is_some() || engine.child.try_wait().ok()?.is_some() { return None; }
                Some(engine.session.clone())
            }
        }
    }
}

// An opaque, per-connection reference keeps hardware identifiers out of chat.
fn preview_id() -> Result<Value, String> {
    let mut bytes = [0; 16];
    getrandom::fill(&mut bytes).map_err(|e| e.to_string())?;
    Ok(json!(format!("{:032x}", u128::from_le_bytes(bytes))))
}

/// Closing its input lets the script stop the phone tools before it exits.
async fn stop(child: &mut Child) {
    drop(child.stdin.take());
    if timeout(Duration::from_secs(10), child.wait())
        .await
        .is_err()
    {
        let _ = child.kill().await;
    }
}

#[tauri::command]
pub async fn phone_engine(
    webview: tauri::Webview,
    phones: tauri::State<'_, Phones>,
    platform: Platform,
    action: Action,
    id: Option<String>,
    progress: Channel<Value>,
) -> Result<Value, String> {
    let (slot, folder, script) = match platform {
        #[cfg(target_os = "macos")]
        Platform::Ios => {
            let (root, _, origin) = locations(&webview, "iphone")?;
            return phones.ios.execute(action, id, progress, root, origin).await;
        }
        Platform::Android => (&phones.android, "android-phone", "android-phone.mjs"),
    };
    let (root, scripts, origin) = locations(&webview, folder)?;
    execute(
        slot,
        action,
        id,
        progress,
        root,
        scripts.join(script),
        origin,
    )
    .await
}

/// Stops waiting for a phone, a download or a connection.
#[tauri::command]
pub fn phone_cancel(phones: tauri::State<'_, Phones>, platform: Platform) {
    match platform {
        #[cfg(target_os = "macos")]
        Platform::Ios => phones.ios.cancel(),
        Platform::Android => phones.android.cancel.notify_waiters(),
    }
}

async fn execute(
    slot: &Slot,
    action: Action,
    id: Option<String>,
    progress: Channel<Value>,
    root: PathBuf,
    script: PathBuf,
    origin: String,
) -> Result<Value, String> {
    let cancelled = slot.cancel.notified();
    tokio::pin!(cancelled);
    cancelled.as_mut().enable();
    let mut running = slot.running.lock().await;
    if let Some(mut engine) = running.take() {
        let ended = engine.ended.lock().unwrap().take();
        let alive = ended.is_none()
            && engine
                .child
                .try_wait()
                .map_err(|e| e.to_string())?
                .is_none();
        let same = id.as_deref().is_none_or(|id| engine.session["id"] == id);
        if alive && matches!(action, Action::Check | Action::Connect) && same {
            let session = engine.session.clone();
            *running = Some(engine);
            return Ok(session);
        }
        if alive && action == Action::Forget && !same {
            *running = Some(engine);
        } else {
            stop(&mut engine.child).await;
            if let (Action::Check, Some(reason)) = (action, ended) {
                return Ok(reason);
            }
        }
    }

    tokio::fs::create_dir_all(&root)
        .await
        .map_err(|e| e.to_string())?;
    let mut child = crate::provider_runtime::node()?
        .current_dir(&root)
        .arg(script)
        .arg(match action {
            Action::Check | Action::Disconnect => "check",
            Action::Install => "install",
            Action::Pair => "pair",
            Action::Connect => "connect",
            Action::Forget => "forget",
        })
        .arg(origin)
        .args(id)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| e.to_string())?;
    let result = tokio::select! {
        result = response(&mut child, &progress) => result,
        _ = cancelled => Ok(json!({"state": "cancelled"})),
    };
    let session = match result {
        Ok(session) if session["state"] == "running" => session,
        other => {
            stop(&mut child).await;
            // The connected phone stays connected while another one is removed.
            if let (Ok(state), Some(engine)) = (&other, running.as_mut())
                && state["phones"].is_array()
            {
                engine.session["phones"] = state["phones"].clone();
                return Ok(engine.session.clone());
            }
            return other;
        }
    };
    let mut session = session;
    session["previewId"] = preview_id()?;
    let ended = Arc::new(StdMutex::new(None));
    if let Some(stdout) = child.stdout.take() {
        let ended = ended.clone();
        tokio::spawn(async move {
            let mut lines = BufReader::new(stdout).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                if let Ok(message) = serde_json::from_str::<Value>(&line)
                    && message["state"].is_string()
                {
                    *ended.lock().unwrap() = Some(message);
                }
            }
        });
    }
    *running = Some(Running {
        child,
        session: session.clone(),
        ended,
    });
    Ok(session)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn phone_commands_accept_only_supported_platforms() {
        let accepts = |platform| serde_json::from_value::<Platform>(json!(platform)).is_ok();
        assert!(accepts("android"));
        assert_eq!(accepts("ios"), cfg!(target_os = "macos"));
    }

    // Follows the engine's messages without a phone or its tools.
    const ENGINE: &str = r#"
        const [action, , id] = process.argv.slice(2);
        const say = message => console.log(JSON.stringify(message));
        process.stdin.resume().on('end', () => {
            require('fs').writeFileSync('stopped-' + action, '');
            process.exit();
        });
        if (action === 'connect') {
            say({ progress: { label: 'Connecting' } });
            say({ state: 'running', id });
            if (id === 'leaves') setTimeout(() => say({ state: 'lost', error: 'gone' }), 100);
        } else if (action === 'check') say({ state: 'ready', phones: [] });
        else if (action === 'forget') say({ state: 'ready', phones: ['without ' + id] });
    "#;

    #[test]
    fn a_session_is_reused_and_every_way_out_stops_the_engine() {
        tauri::async_runtime::block_on(async {
            let temp = tempfile::tempdir().unwrap();
            let (root, scripts) = (temp.path().join("phone"), temp.path().join("scripts"));
            std::fs::create_dir(&scripts).unwrap();
            std::fs::write(scripts.join("package.json"), "{}").unwrap();
            std::fs::write(
                scripts.join("phone.mjs"),
                format!(
                    "import {{ createRequire }} from 'node:module'; const require = createRequire(import.meta.url);{ENGINE}"
                ),
            )
            .unwrap();
            let slot = Slot::default();
            let run = |action, id: Option<&str>| {
                execute(
                    &slot,
                    action,
                    id.map(Into::into),
                    Channel::new(|_| Ok(())),
                    root.clone(),
                    scripts.join("phone.mjs"),
                    "tauri://localhost".into(),
                )
            };
            let state = |result: Result<Value, String>| result.unwrap()["state"].clone();
            let stopped = |action: &str| {
                let file = root.join(format!("stopped-{action}"));
                let found = file.is_file();
                let _ = std::fs::remove_file(file);
                found
            };

            assert_eq!(state(run(Action::Check, None).await), "ready");
            assert_eq!(state(run(Action::Connect, Some("a")).await), "running");
            assert_eq!(run(Action::Check, None).await.unwrap()["id"], "a");
            assert_eq!(state(run(Action::Connect, Some("a")).await), "running");
            assert!(!stopped("connect"));
            assert_eq!(run(Action::Connect, Some("b")).await.unwrap()["id"], "b");
            assert!(stopped("connect"), "the first phone is released");

            // Removing another phone keeps this one connected, with the new list.
            for (action, id) in [(Action::Forget, Some("a")), (Action::Check, None)] {
                let session = run(action, id).await.unwrap();
                assert_eq!(session["id"], "b");
                assert_eq!(session["phones"], json!(["without a"]));
            }
            assert!(!stopped("connect"));
            assert_eq!(state(run(Action::Forget, Some("b")).await), "ready");
            assert!(stopped("connect"), "a removed phone is released first");
            assert_eq!(state(run(Action::Connect, Some("b")).await), "running");
            assert_eq!(state(run(Action::Disconnect, None).await), "ready");
            assert!(stopped("connect"));

            // Waiting for a phone can be cancelled at any time.
            let (paired, ()) = tokio::join!(run(Action::Pair, None), async {
                tokio::time::sleep(Duration::from_millis(400)).await;
                slot.cancel.notify_waiters();
            });
            assert_eq!(state(paired), "cancelled");
            assert!(stopped("pair"));

            // A phone that went away is reported once.
            assert_eq!(state(run(Action::Connect, Some("leaves")).await), "running");
            tokio::time::sleep(Duration::from_millis(500)).await;
            assert_eq!(run(Action::Check, None).await.unwrap()["error"], "gone");
            assert_eq!(state(run(Action::Check, None).await), "ready");
        });
    }
}
