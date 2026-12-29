// One independent session per virtual device. Only the trusted IDE can obtain its in-memory token.
use crate::phones::Platform;
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    path::PathBuf,
    process::Stdio,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};
use tauri::{Manager, ipc::Channel};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::Child,
    sync::Mutex,
    time::timeout,
};

struct Running {
    child: Child,
    session: Value,
    asleep: Arc<AtomicBool>,
}

#[derive(Default)]
pub struct Devices {
    android: Slot,
    #[cfg(target_os = "macos")]
    ios: Slot,
}

impl Devices {
    pub(crate) async fn current(&self, platform: Platform) -> Option<Value> {
        #[cfg(feature = "e2e")]
        if matches!(platform, Platform::Android) && let Some(session) = crate::e2e::emulator() {
            return Some(session);
        }
        let slot = match platform {
            Platform::Android => &self.android,
            #[cfg(target_os = "macos")]
            Platform::Ios => &self.ios,
        };
        let mut running = slot.0.lock().await;
        let engine = running.as_mut()?;
        if engine.asleep.load(Ordering::SeqCst) || engine.child.try_wait().ok()?.is_some() {
            return None;
        }
        Some(engine.session.clone())
    }
}

#[derive(Default)]
struct Slot(Mutex<Option<Running>>);

#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Action {
    List,
    Check,
    Preview,
    Install,
    Accept,
    Start,
    Stop,
    Restart,
    Delete,
}

pub(crate) async fn response(
    child: &mut Child,
    progress: &Channel<Value>,
) -> Result<Value, String> {
    let stdout = child
        .stdout
        .as_mut()
        .ok_or("Missing device engine output")?;
    let mut lines = BufReader::new(stdout).lines();
    while let Some(line) = lines.next_line().await.map_err(|e| e.to_string())? {
        let Ok(message) = serde_json::from_str::<Value>(&line) else {
            continue; // Third-party libraries can also log to stdout.
        };
        if let Some(error) = message["error"].as_str() {
            return Err(error.into());
        }
        if let Some(status) = message.get("progress") {
            let _ = progress.send(status.clone());
        } else if message["state"].is_string() {
            return Ok(message);
        }
    }
    Err("The device engine exited unexpectedly. Try again.".into())
}

/// The engine's private folder, Build's device scripts, and the origin allowed to use the stream.
pub(crate) fn locations(
    webview: &tauri::Webview,
    folder: &str,
) -> Result<(PathBuf, PathBuf, String), String> {
    let app = webview.app_handle();
    let scripts = if cfg!(debug_assertions) {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
    } else {
        app.path().resource_dir().map_err(|e| e.to_string())?
    }
    .join("devices");
    let mut root = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    if cfg!(debug_assertions) {
        root.push("development");
    }
    root.push(folder);
    let url = webview.url().map_err(|e| e.to_string())?;
    let origin = if url.scheme() == "tauri" {
        "tauri://localhost".to_owned()
    } else {
        url.origin().ascii_serialization()
    };
    Ok((root, scripts, origin))
}

#[tauri::command]
pub async fn device_engine(
    webview: tauri::Webview,
    devices: tauri::State<'_, Devices>,
    platform: Option<Platform>,
    model: Option<String>,
    action: Action,
    progress: Channel<Value>,
) -> Result<Value, String> {
    let (slot, folder, simulator) = match platform.unwrap_or(Platform::Android) {
        Platform::Android => (&devices.android, "devices", false),
        #[cfg(target_os = "macos")]
        Platform::Ios => (&devices.ios, "ios-simulator", true),
    };
    let (root, scripts, origin) = locations(&webview, folder)?;
    let target = Target {
        simulator,
        model: model.unwrap_or_default(),
    };
    #[cfg(feature = "e2e")]
    if !simulator && matches!(action, Action::Preview | Action::Check)
        && let Some(session) = crate::e2e::emulator().filter(|s| s["model"] == target.model) {
        return Ok(session);
    }
    execute(slot, action, progress, root, scripts, origin, target).await
}

#[derive(Default)]
struct Target {
    simulator: bool,
    model: String,
}

async fn execute(
    devices: &Slot,
    action: Action,
    progress: Channel<Value>,
    root: PathBuf,
    scripts: PathBuf,
    origin: String,
    target: Target,
) -> Result<Value, String> {
    let Target { simulator, model } = target;
    let mut running = devices.0.lock().await;
    let mut asleep = false;
    // Browsing the catalog or inspecting another saved model must leave the current device alone.
    // A new boot is explicit and replaces only the running device of the same platform.
    if action == Action::Preview {
        if model.is_empty() { return Err("Select a saved virtual device.".into()); }
        if let Some(engine) = running.as_mut() {
            if engine.child.try_wait().map_err(|e| e.to_string())?.is_none()
                && engine.session["model"] != model {
                return Err("Another virtual device is running. Ask the user to switch devices.".into());
            }
        }
    }
    let switch = !model.is_empty()
        && matches!(
            action,
            Action::Start | Action::Restart | Action::Install | Action::Accept
        );
    if let Some(engine) = running.as_mut().filter(|engine| {
        action != Action::List
            && (switch || engine.session["model"].as_str().unwrap_or_default() == model)
    }) {
        asleep = engine.asleep.load(Ordering::SeqCst);
        if engine
            .child
            .try_wait()
            .map_err(|e| e.to_string())?
            .is_none()
        {
            if !asleep && matches!(action, Action::Check | Action::Preview) {
                // Someone is about to look at the device, so it must not go to sleep now.
                if let Some(stdin) = engine.child.stdin.as_mut() {
                    let _ = stdin.write_all(b"\n").await;
                }
                return Ok(engine.session.clone());
            }
            // EOF also closes the session if the app quits or crashes.
            drop(engine.child.stdin.take());
            let status = timeout(Duration::from_secs(45), engine.child.wait())
                .await
                .map_err(|_| "The device is still shutting down. Try again shortly.")?
                .map_err(|e| e.to_string())?;
            if !status.success() {
                *running = None;
                return Err("Could not confirm that the device shut down.".into());
            }
        }
        *running = None;
    }
    if asleep && action == Action::Check {
        return Ok(json!({"state": "asleep"}));
    }
    if action == Action::Stop && !simulator {
        return Ok(json!({"state": "ready"}));
    }
    if action == Action::Delete && model.is_empty() {
        return Err("Choose a virtual device to delete.".into());
    }
    tokio::fs::create_dir_all(&root)
        .await
        .map_err(|e| e.to_string())?;
    let mut setup = crate::provider_runtime::node()?
        .current_dir(&root)
        .arg(scripts.join(if simulator {
            "ios-setup.mjs"
        } else {
            "setup.mjs"
        }))
        .arg(match action {
            Action::List => "list",
            Action::Preview => "preview",
            Action::Stop => "stop",
            Action::Delete => "delete",
            Action::Check => "check",
            Action::Install => "install",
            Action::Accept => "accept",
            _ => "start",
        })
        .arg(&model)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| e.to_string())?;
    let result = response(&mut setup, &progress).await?;
    setup.wait().await.map_err(|e| e.to_string())?;
    if result["state"] != "prepared" {
        return Ok(result);
    }

    let mut host = crate::background::command(root.join(if cfg!(windows) {
        "node/node.exe"
    } else {
        "node/bin/node"
    }));
    let mut child = host
        .current_dir(root)
        .env_remove("NODE_OPTIONS")
        .env_remove("NODE_PATH")
        .arg(scripts.join(if simulator {
            "ios-host.mjs"
        } else {
            "host.mjs"
        }))
        .arg(origin)
        .arg(
            result[if simulator { "device" } else { "javaHome" }]
                .as_str()
                .ok_or("Missing device configuration")?,
        )
        .arg(&model)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;
    let mut session = response(&mut child, &progress).await?;
    session["model"] = Value::String(model);
    let asleep = Arc::new(AtomicBool::new(false));
    if let Some(stdout) = child.stdout.take() {
        let asleep = asleep.clone();
        // Keep reading. A full pipe would block the host, and it reports here before an unused device sleeps.
        tokio::spawn(async move {
            let mut lines = BufReader::new(stdout).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                if serde_json::from_str::<Value>(&line).is_ok_and(|m| m["state"] == "asleep") {
                    asleep.store(true, Ordering::SeqCst);
                }
            }
        });
    }
    *running = Some(Running {
        child,
        session: session.clone(),
        asleep,
    });
    Ok(session)
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn invoke(devices: &Slot, root: &std::path::Path, action: Action) -> Value {
        execute(
            devices,
            action,
            Channel::new(|_| Ok(())),
            root.to_owned(),
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("devices"),
            "tauri://localhost".into(),
            Target::default(),
        )
        .await
        .unwrap()
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn simulator_checks_do_not_download_or_create_devices() {
        tauri::async_runtime::block_on(async {
            let root = tempfile::tempdir().unwrap();
            let devices = Devices::default();
            let _pixel = devices.android.0.lock().await;
            for action in [Action::Check, Action::Start] {
                let value = execute(
                    &devices.ios,
                    action,
                    Channel::new(|_| Ok(())),
                    root.path().to_owned(),
                    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("devices"),
                    "tauri://localhost".into(),
                    Target {
                        simulator: true,
                        model: String::new(),
                    },
                )
                .await;
                match value {
                    Ok(value) => {
                        assert!(matches!(value["state"].as_str(), Some("setup" | "models")));
                        assert_eq!(value["needsEngine"], true);
                    }
                    Err(message) => assert!(
                        message.contains("Xcode") || message.contains("Apple silicon"),
                        "{message}"
                    ),
                }
                assert!(std::fs::read_dir(root.path()).unwrap().next().is_none());
            }
        });
    }

    #[test]
    fn start_does_not_install_without_consent() {
        tauri::async_runtime::block_on(async {
            let root = tempfile::tempdir().unwrap();
            let devices = Slot::default();
            for action in [Action::Check, Action::Start, Action::Install] {
                let value = invoke(&devices, root.path(), action).await;
                assert_eq!(value["state"], "setup");
                assert_eq!(value["needsSdk"], true);
                assert_eq!(value["needsEngine"], true);
                assert!(!root.path().join("sdk").exists());
                assert!(!root.path().join("node").exists());
            }
        });
    }

    #[test]
    fn delete_preserves_files_when_shutdown_fails() {
        tauri::async_runtime::block_on(async {
            let temp = tempfile::tempdir().unwrap();
            let root = temp.path().join("devices");
            std::fs::create_dir(&root).unwrap();
            std::fs::write(root.join("userdata"), "keep").unwrap();
            let child = crate::provider_runtime::node()
                .unwrap()
                .arg("-e")
                .arg("process.stdin.resume().on('end', () => process.exit(1))")
                .stdin(Stdio::piped())
                .spawn()
                .unwrap();
            let devices = Slot(Mutex::new(Some(Running {
                child,
                session: json!({"state": "running"}),
                asleep: Default::default(),
            })));
            let result = execute(
                &devices,
                Action::Delete,
                Channel::new(|_| Ok(())),
                root.clone(),
                PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("devices"),
                "tauri://localhost".into(),
                Target::default(),
            )
            .await;
            assert!(result.unwrap_err().contains("shut down"));
            assert!(root.join("userdata").is_file());
        });
    }

    #[test]
    fn check_waits_for_a_sleeping_device_and_reports_it_once() {
        tauri::async_runtime::block_on(async {
            let root = tempfile::tempdir().unwrap();
            let child = crate::provider_runtime::node()
                .unwrap()
                .current_dir(root.path())
                .arg("-e")
                .arg("process.stdin.resume().on('end', () => setTimeout(() => require('fs').writeFileSync('saved', ''), 300))")
                .stdin(Stdio::piped())
                .spawn()
                .unwrap();
            let devices = Slot(Mutex::new(Some(Running {
                child,
                session: json!({"state": "running"}),
                asleep: Default::default(),
            })));
            assert_eq!(
                invoke(&devices, root.path(), Action::Check).await["state"],
                "running"
            );
            devices
                .0
                .lock()
                .await
                .as_ref()
                .unwrap()
                .asleep
                .store(true, Ordering::SeqCst);
            assert_eq!(
                invoke(&devices, root.path(), Action::Check).await["state"],
                "asleep"
            );
            assert!(root.path().join("saved").is_file());
            assert_eq!(
                invoke(&devices, root.path(), Action::Check).await["state"],
                "setup"
            );
        });
    }

    #[test]
    fn delete_only_removes_the_chosen_device_and_preserves_shared_tools() {
        tauri::async_runtime::block_on(async {
            let temp = tempfile::tempdir().unwrap();
            let root = temp.path().join("devices");
            let avds = root.join("home/.android/avd");
            let chosen = avds.join("Build_Pixel_9_Pro.avd");
            let sibling = avds.join("Build_other.avd");
            for path in [&chosen, &sibling, &root.join("sdk/system-images")] {
                std::fs::create_dir_all(path).unwrap();
                std::fs::write(path.join("data"), "test").unwrap();
            }
            std::fs::write(avds.join("Build_Pixel_9_Pro.ini"), "test").unwrap();
            #[cfg(unix)]
            std::os::unix::fs::symlink(&sibling, chosen.join("link")).unwrap();

            let devices = Slot::default();
            let child = crate::provider_runtime::node()
                .unwrap()
                .current_dir(&root)
                .arg("-e")
                .arg("process.stdin.resume().on('end', () => require('fs').accessSync('home/.android/avd/Build_Pixel_9_Pro.avd/data'))")
                .stdin(Stdio::piped())
                .spawn()
                .unwrap();
            *devices.0.lock().await = Some(Running {
                child,
                session: json!({"state": "running", "model": "pixel_9_pro"}),
                asleep: Default::default(),
            });
            let inventory = invoke(&devices, &root, Action::List).await;
            assert_eq!(inventory["models"][0]["id"], "pixel_9_pro");
            assert!(devices.0.lock().await.is_some());
            for _ in 0..2 {
                let result = execute(
                    &devices,
                    Action::Delete,
                    Channel::new(|_| Ok(())),
                    root.clone(),
                    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("devices"),
                    "tauri://localhost".into(),
                    Target {
                        simulator: false,
                        model: "pixel_9_pro".into(),
                    },
                )
                .await
                .unwrap();
                assert_eq!(result["state"], "deleted");
                assert!(devices.0.lock().await.is_none());
                assert!(!chosen.exists());
                assert!(!avds.join("Build_Pixel_9_Pro.ini").exists());
                assert!(sibling.join("data").is_file());
                assert!(root.join("sdk/system-images/data").is_file());
            }
        });
    }

    #[test]
    #[ignore = "requires a prepared isolated Android test directory"]
    fn emulator_lifecycle() {
        virtual_device_lifecycle("BUILD_ANDROID_TEST_DIR", false);
    }

    #[cfg(target_os = "macos")]
    #[test]
    #[ignore = "requires a prepared isolated Build iOS simulator"]
    fn simulator_lifecycle() {
        virtual_device_lifecycle("BUILD_IOS_TEST_DIR", true);
    }

    fn virtual_device_lifecycle(variable: &str, simulator: bool) {
        tauri::async_runtime::block_on(async {
            let root = PathBuf::from(std::env::var_os(variable).unwrap());
            let devices = Slot::default();
            let invoke = |action| {
                execute(
                    &devices,
                    action,
                    Channel::new(|_| Ok(())),
                    root.clone(),
                    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("devices"),
                    "tauri://localhost".into(),
                    Target {
                        simulator,
                        model: if simulator {
                            std::env::var("BUILD_IOS_TEST_MODEL").unwrap()
                        } else {
                            "pixel_9_pro".into()
                        },
                    },
                )
            };
            let mut previous = Value::Null;
            for action in [Action::Start, Action::Restart] {
                let result = invoke(action).await.unwrap();
                assert_eq!(result["state"], "running");
                assert!(previous != result["token"]);
                assert!(invoke(Action::Check).await.unwrap()["token"] == result["token"]);
                let url = format!(
                    "{}/api/screenshot?device={}",
                    result["baseUrl"].as_str().unwrap(),
                    result["device"].as_str().unwrap()
                );
                let client = reqwest::Client::new();
                let request = |origin| {
                    client
                        .post(&url)
                        .header("Origin", origin)
                        .timeout(Duration::from_secs(20))
                };
                let token = result["token"].as_str().unwrap();
                let unauthorized = request("tauri://localhost").send().await.unwrap();
                assert_eq!(unauthorized.status(), 401);
                let forbidden = request("https://example.org")
                    .bearer_auth(token)
                    .send()
                    .await
                    .unwrap();
                assert_eq!(forbidden.status(), 403);
                let image = request("tauri://localhost")
                    .bearer_auth(token)
                    .send()
                    .await
                    .unwrap();
                assert_eq!(image.status(), 200);
                assert!(image.bytes().await.unwrap().starts_with(b"\x89PNG"));
                previous = result["token"].clone();
            }
            assert_eq!(invoke(Action::Stop).await.unwrap()["state"], "ready");
            assert_eq!(invoke(Action::Check).await.unwrap()["state"], "ready");
        });
    }
}
