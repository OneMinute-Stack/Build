//! The IDE owns the stream. Agents see only a target name and an opaque reference.
//! Installation and launch are limited to the same device and open project.
use crate::{
    devices::Devices,
    phones::{Phones, Platform},
    window_state::WindowState,
    workspace::Workspace,
};
use serde_json::{Value, json};
use std::{path::Path, process::Stdio, sync::Mutex, time::Duration};
use tauri::Manager;
use tokio::sync::watch;

struct Owner {
    window: String,
    key: String,
    target: String,
    // Dropping the sender cancels an outstanding install or launch.
    active: watch::Sender<()>,
}

#[derive(Default)]
pub struct Control(Mutex<Option<Owner>>);

impl Control {
    pub fn close(&self, label: &str) {
        let mut owner = self.0.lock().unwrap();
        if owner.as_ref().is_some_and(|owner| owner.window == label) {
            *owner = None;
        }
    }
}

fn app_id(value: &Value) -> Result<&str, String> {
    value
        .as_str()
        .filter(|id| {
            id.len() <= 255
                && id.contains('.')
                && id.split('.').all(|part| {
                    part.starts_with(|c: char| c.is_ascii_alphanumeric())
                        && part
                            .bytes()
                            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
                })
        })
        .ok_or_else(|| "Provide a valid bundle ID or package name.".into())
}

fn apple_command(phone: bool, action: &str, serial: &str) -> tokio::process::Command {
    let mut tool = crate::background::command("/usr/bin/xcrun");
    if phone {
        tool.args(["devicectl", "device"]);
        if action == "install" {
            tool.args(["install", "app"]);
        } else {
            tool.args(["process", "launch"]);
        }
        tool.args(["--device", serial]);
    } else {
        tool.args(["simctl", action, serial]);
    }
    tool
}

fn android_command(
    sdk: &Path,
    serial: &str,
    phone: bool,
    session: &Value,
    action: &str,
    request: &Value,
) -> Result<tokio::process::Command, String> {
    let mut tool = crate::background::command(sdk.join("platform-tools").join(if cfg!(windows) {
        "adb.exe"
    } else {
        "adb"
    }));
    if !phone {
        let port = session["adbPort"]
            .as_u64()
            .ok_or("Missing emulator connection.")?;
        tool.env_remove("ADB_SERVER_SOCKET")
            .args(["-P", &port.to_string()]);
    }
    tool.args(["-s", serial]);
    if action == "install" {
        tool.args(["install", "-r"]);
    } else {
        tool.args([
            "shell",
            "am",
            "start",
            "-W",
            "-a",
            "android.intent.action.MAIN",
            "-c",
            "android.intent.category.LAUNCHER",
            "-p",
            app_id(&request["appId"])?,
        ]);
    }
    Ok(tool)
}

#[tauri::command]
pub async fn device_preview(
    webview: tauri::Webview,
    control: tauri::State<'_, Control>,
    project: WindowState<Workspace>,
    request: Value,
) -> Result<Value, String> {
    let app = webview.app_handle();
    let window = webview.window();
    let label = window.label();
    let devices = app.state::<Devices>();
    let phones = app.state::<Phones>();
    let action = request["action"].as_str().ok_or("Missing device action.")?;
    if action == "sessions" {
        let mut list = Vec::new();
        for (os, platform) in [
            #[cfg(target_os = "macos")]
            ("ios", Platform::Ios),
            ("android", Platform::Android),
        ] {
            if let Some(session) = devices.current(platform).await {
                list.push(json!({"platform":os,"model":session["model"]}));
            }
            if let Some(session) = phones.current(platform).await {
                list.push(
                    json!({"platform":os,"phone":session["previewId"],"name":session["name"]}),
                );
            }
        }
        return Ok(json!(list));
    }
    let key = request["key"].as_str().ok_or("Missing control ID.")?;
    if action == "acquire" {
        let name = request["name"].as_str().ok_or("Missing device name.")?;
        let target = request["target"].as_str().ok_or("Missing device ID.")?;
        let agent = match request["agent"].as_str() {
            Some("Codex") => "Codex",
            Some("Claude") => "Claude",
            _ => "the coding agent",
        };
        let phone = target.starts_with("phone:");
        if request["full"] != true || phone {
            let question = crate::native_ui::Question {
                title: "Allow device testing?",
                message: format!(
                    "Allow {agent} to control {name} for this turn? It can see screenshots, interact with apps, and install and launch project builds where supported. Use test data only. Select Take over to end access."
                ),
                accept: "Allow testing",
                warning: phone,
            };
            if !crate::native_ui::confirm(app, &window, question).await {
                return Err(
                    "User declined device testing. Stop device actions for this turn.".into(),
                );
            }
        }
        let mut owner = control.0.lock().unwrap();
        if owner.is_some() {
            return Err("Another agent already controls Devices.".into());
        }
        *owner = Some(Owner {
            window: label.into(),
            key: key.into(),
            target: target.into(),
            active: watch::channel(()).0,
        });
        return Ok(Value::Null);
    }
    let (target, mut active) = {
        let mut control = control.0.lock().unwrap();
        let owner = control
            .as_ref()
            .filter(|owner| owner.window == label && owner.key == key)
            .ok_or("Device control ended.")?;
        if action == "release" {
            *control = None;
            return Ok(Value::Null);
        }
        (owner.target.clone(), owner.active.subscribe())
    };
    if !matches!(action, "install" | "launch") {
        return Err("Unsupported device action.".into());
    }
    let platform: Platform =
        serde_json::from_value(request["platform"].clone()).map_err(|_| "Unsupported platform.")?;
    let phone = target.starts_with("phone:");
    let session = if phone {
        phones.current(platform).await
    } else {
        devices.current(platform).await
    }
    .filter(|s| s["token"].is_string() && s["token"] == request["session"])
    .ok_or("The device session changed. Stop testing.")?;
    let expected = if phone {
        format!(
            "phone:{}",
            session["previewId"].as_str().unwrap_or_default()
        )
    } else {
        format!(
            "{}:{}",
            request["platform"].as_str().unwrap_or_default(),
            session["model"].as_str().unwrap_or_default()
        )
    };
    if expected != target {
        return Err("The selected device changed. Stop testing.".into());
    }
    let serial = session["device"]
        .as_str()
        .ok_or("Missing device connection.")?;
    let ios = request["platform"] == "ios";
    let mut command = if ios {
        apple_command(phone, action, serial)
    } else {
        let (root, _, _) =
            crate::devices::locations(&webview, if phone { "android-phone" } else { "devices" })?;
        let sdk = if phone { root } else { root.join("sdk") };
        android_command(&sdk, serial, phone, &session, action, &request)?
    };
    if action == "install" {
        let workspace = request["workspace"].as_str().ok_or("Missing project.")?;
        let path = request["path"].as_str().ok_or("Missing app path.")?;
        let metadata = project.with_root(workspace, |root| {
            crate::workspace_files::checked(root, path)
        })?;
        if !(if ios {
            path.ends_with(".app") && metadata.is_dir()
        } else {
            path.ends_with(".apk") && metadata.is_file()
        }) {
            return Err(
                "Choose a project-relative .app directory for iOS or .apk file for Android.".into(),
            );
        }
        command.arg(Path::new(workspace).join(path));
    } else if ios {
        command.arg(app_id(&request["appId"])?);
    }
    command.stdin(Stdio::null()).stderr(Stdio::piped());
    let output = tokio::select! {
        biased;
        _ = active.changed() => return Err("Device control ended.".into()),
        result = crate::background::output(command, Duration::from_secs(90)) => result.map_err(|e| e.to_string())?,
    };
    let failed = |bytes: &[u8]| {
        String::from_utf8_lossy(bytes).lines().any(|line| {
            line.starts_with("Error:")
                || line.starts_with("Failure [")
                || line.starts_with("Error type ")
        })
    };
    if !output.status.success() || failed(&output.stdout) || failed(&output.stderr) {
        let hint = if ios && phone {
            "Check Xcode pairing, Developer Mode, the bundle ID and signing for this iPhone."
        } else {
            "Check the app ID, platform and build compatibility."
        };
        return Err(format!("Device {action} failed. {hint}"));
    }
    Ok(json!({"success":true}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn apple_operations_target_the_connected_device_or_simulator_explicitly() {
        let args = |phone, action| {
            apple_command(phone, action, "selected")
                .as_std()
                .get_args()
                .map(|arg| arg.to_str().unwrap().to_owned())
                .collect::<Vec<_>>()
        };
        assert_eq!(args(false, "install"), ["simctl", "install", "selected"]);
        assert_eq!(args(false, "launch"), ["simctl", "launch", "selected"]);
        assert_eq!(
            args(true, "install"),
            [
                "devicectl",
                "device",
                "install",
                "app",
                "--device",
                "selected"
            ]
        );
        assert_eq!(
            args(true, "launch"),
            [
                "devicectl",
                "device",
                "process",
                "launch",
                "--device",
                "selected"
            ]
        );
    }

    #[test]
    fn launch_accepts_only_identifiers() {
        assert!(app_id(&json!("dev.example.Mobile-1")).is_ok());
        for text in ["--help", "-n.app", "a.b; id", "a.b\n", "a..b", "x.y/path"] {
            assert!(app_id(&json!(text)).is_err());
        }
    }
}
