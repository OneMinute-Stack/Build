//! Drives the real app for the end-to-end tests in /e2e. The server listens on
//! loopback, needs a per-run token, and exists only in test builds.
#[cfg(not(debug_assertions))]
compile_error!("The e2e feature opens a remote control for tests. Never enable it in a release build.");

use serde_json::{Value, json};
use std::{
    path::PathBuf,
    sync::{Mutex, OnceLock},
    time::Duration,
};
use tauri::{AppHandle, Manager};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    net::{TcpListener, TcpStream},
    sync::oneshot,
};

pub mod startup;

struct Dialog {
    id: u64,
    shown: Value,
    answer: oneshot::Sender<Value>,
}
#[derive(Default)]
struct System {
    sequence: u64,
    dialogs: Vec<Dialog>,
    opened: Vec<String>,
    clipboard: String,
    used: std::collections::HashSet<String>,
}
fn system() -> &'static Mutex<System> {
    static SYSTEM: OnceLock<Mutex<System>> = OnceLock::new();
    SYSTEM.get_or_init(Mutex::default)
}

fn required(name: &str) -> String {
    std::env::var(name).unwrap_or_else(|_| panic!("This is a test build of Build. Start it with `pnpm e2e` ({name} is missing)."))
}

pub fn directory() -> PathBuf {
    required("BUILD_E2E_DIR").into()
}

// The scripted screen stays inside this test WebView. No hardware or SDK is needed.
pub fn emulator() -> Option<Value> {
    directory().join("emulator").exists().then(|| json!({
        "model": "test_pixel", "state": "running", "device": "test-serial", "adbPort": 44321,
        "token": "test-stream-token", "baseUrl": "http://127.0.0.1:1/vendor/serve-emu"
    }))
}

pub fn connected_phone() -> Option<Value> {
    directory().join("phone").exists().then(|| json!({
        "name": "Test Phone", "device": "private-serial", "previewId": "opaque-reference"
    }))
}

/// Send a request for a public site to the test's stand-in for it.
pub fn address(url: &str) -> String {
    url.replacen("https:/", &required("BUILD_BACKEND_URL"), 1)
}

/// The package a test offers instead of the official one.
pub fn package(provider: &str) -> Option<crate::provider_runtime::Package> {
    let packages: Value = serde_json::from_slice(&std::fs::read(directory().join("packages.json")).ok()?).ok()?;
    let text = |name: &str| packages[provider][name].as_str().map(str::to_owned);
    Some(crate::provider_runtime::Package { version: text("version")?, url: text("url")?, integrity: text("integrity")?, vendor: packages[provider]["vendor"].clone() })
}

/// Give every run its own identity, so it can never open a real profile.
pub fn isolate(context: &mut tauri::Context<tauri::Wry>) {
    startup::trace("creating the test application");
    let run = required("BUILD_E2E_RUN");
    assert!(!run.is_empty() && run.bytes().all(|c| c.is_ascii_alphanumeric()), "Invalid test run.");
    let config = context.config_mut();
    config.identifier = format!("com.oneminutestack.build.e2e.{run}");
    if cfg!(windows) {
        // A synthetic USERPROFILE can leave Windows known folders unresolved.
        // Keep WebView2, SQLite and the agent fixtures in the same per-run root.
        config.app.app_directories_override = Some(tauri::utils::config::AppDirectoriesOverride::Root(
            directory().join("data"),
        ));
    }
    for window in &mut config.app.windows {
        window.focus = false;
        window.width = 1440.0;
        window.height = 900.0;
    }
}

pub fn start(app: &AppHandle) {
    startup::trace("native setup reached");
    #[cfg(windows)]
    startup::watch_webview(app);
    let token = required("BUILD_E2E_TOKEN");
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let listener = TcpListener::bind(("127.0.0.1", 0)).await.expect("test bridge");
        let port = listener.local_addr().expect("test bridge").port();
        let ready = directory().join("bridge.json");
        std::fs::write(ready.with_extension("tmp"), json!({ "port": port }).to_string()).expect("test bridge");
        std::fs::rename(ready.with_extension("tmp"), ready).expect("test bridge");
        startup::trace("bridge listening");
        while let Ok((stream, _)) = listener.accept().await {
            tauri::async_runtime::spawn(serve(app.clone(), stream, token.clone()));
        }
    });
}

/// The user may be working while the tests run. On a Mac, the test windows stay
/// behind the user's own, never take the keyboard, and are drawn all the same.
pub fn stay_behind(#[allow(unused_mut)] mut app: tauri::App) -> tauri::App {
    #[cfg(target_os = "macos")]
    unsafe {
        use objc2::{class, runtime::{AnyObject, Bool, Imp, Sel}, sel};
        extern "C-unwind" fn stay(_: *mut AnyObject, _: Sel, _: Bool) {}
        extern "C-unwind" fn visible(_: *mut AnyObject, _: Sel) -> usize { 1 << 1 }
        let stay = std::mem::transmute::<extern "C-unwind" fn(*mut AnyObject, Sel, Bool), Imp>(stay);
        let visible = std::mem::transmute::<extern "C-unwind" fn(*mut AnyObject, Sel) -> usize, Imp>(visible);
        app.set_activation_policy(tauri::ActivationPolicy::Accessory);
        for (class, method, answer) in [
            (class!(NSApplication), sel!(activateIgnoringOtherApps:), stay),
            (class!(NSApplication), sel!(occlusionState), visible),
            (class!(NSWindow), sel!(occlusionState), visible),
        ] {
            class.instance_method(method).expect("a method of macOS").set_implementation(answer);
        }
    }
    app
}

/// Keep a test window below the user's windows, and let real clicks pass through.
fn step_back(window: tauri::Window) {
    #[cfg(target_os = "macos")]
    {
        let _ = window.set_always_on_bottom(true);
        let _ = window.set_ignore_cursor_events(true);
    }
    // On Windows the runner keeps covered windows drawn, and Linux always does.
    #[cfg(not(target_os = "macos"))]
    let _ = window;
}

/// Keep the name of every command a test reached. The runner reports commands
/// that no test covers, so a new feature cannot be added without one.
pub fn used(command: &str) {
    use std::io::Write;
    let mut system = system().lock().unwrap();
    if system.used.insert(command.to_owned()) {
        if command == "storage_load" {
            startup::trace("frontend requested storage");
        }
        let file = std::fs::OpenOptions::new().create(true).append(true).open(directory().join("commands.txt"));
        writeln!(file.expect("test commands"), "{command}").expect("test commands");
    }
}

async fn serve(app: AppHandle, stream: TcpStream, token: String) {
    let (read, mut write) = stream.into_split();
    let mut lines = BufReader::new(read).lines();
    while let Ok(Some(line)) = lines.next_line().await {
        let Ok(request) = serde_json::from_str::<Value>(&line) else { return };
        if request["token"] != token {
            return;
        }
        let reply = match run(&app, request["method"].as_str().unwrap_or_default(), &request["params"]).await {
            Ok(result) => json!({ "id": request["id"], "result": result }),
            Err(error) => json!({ "id": request["id"], "error": error }),
        };
        if write.write_all(format!("{reply}\n").as_bytes()).await.is_err() {
            return;
        }
    }
}

// Background WebView2 windows need real focus events for blur handlers. Its
// native editor also receives input through EditContext, not a textarea.
#[cfg(windows)]
async fn devtools(view: tauri::Webview, method: &'static str, params: Value) -> Result<Value, String> {
    use webview2_com::CallDevToolsProtocolMethodCompletedHandler;
    use windows_core::HSTRING;

    let (send, receive) = oneshot::channel();
    view.with_webview(move |platform| unsafe {
        let done = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |result, _| {
            let _ = send.send(result.map_err(|error| error.to_string()));
            Ok(())
        }));
        if let Ok(webview) = platform.controller().CoreWebView2() {
            let _ = webview.CallDevToolsProtocolMethod(
                &HSTRING::from(method), &HSTRING::from(params.to_string()), &done,
            );
        }
    }).map_err(|error| error.to_string())?;
    tokio::time::timeout(Duration::from_secs(5), receive)
        .await.map_err(|_| "WebView2 input timed out.")?
        .map_err(|_| "WebView2 input was unavailable.")??;
    Ok(Value::Null)
}

async fn run(app: &AppHandle, method: &str, params: &Value) -> Result<Value, String> {
    let label = params["label"].as_str().unwrap_or("main");
    let window = || app.get_window(label).ok_or(format!("No window {label}"));
    let view = || app.get_webview(label).ok_or(format!("No webview {label}"));
    let text = |error: tauri::Error| error.to_string();
    match method {
        #[cfg(windows)]
        "focusEmulation" => devtools(view()?, "Emulation.setFocusEmulationEnabled", json!({ "enabled": true })).await,
        #[cfg(windows)]
        "insertText" => devtools(view()?, "Input.insertText", json!({ "text": params["text"].as_str().ok_or("Missing text")? })).await,
        // Runs as if the user had clicked.
        #[cfg(windows)]
        "gesture" => devtools(view()?, "Runtime.evaluate", json!({ "expression": params["script"].as_str().ok_or("Missing script")?, "userGesture": true })).await,
        "webviews" => Ok(app
            .webviews()
            .values()
            .map(|view| json!({ "label": view.label(), "window": view.window().label(), "url": view.url().map(String::from).unwrap_or_default() }))
            .collect()),
        "windows" => Ok(app
            .windows()
            .values()
            .map(|window| json!({ "label": window.label(), "title": window.title().unwrap_or_default() }))
            .collect()),
        "eval" => {
            let (send, receive) = oneshot::channel();
            let send = Mutex::new(Some(send));
            let view = view()?;
            view
                .eval_with_callback(params["script"].as_str().unwrap_or_default(), move |value| {
                    if let Some(send) = send.lock().unwrap().take() {
                        let _ = send.send(value);
                    }
                })
                .map_err(text)?;
            let value = tokio::time::timeout(Duration::from_secs(10), receive)
                .await
                .map_err(|_| {
                    startup::diagnose_timeout(&view);
                    "The page did not respond."
                })?
                .map_err(|_| "The page closed.")?;
            Ok(serde_json::from_str(&value).unwrap_or(Value::Null))
        }
        "screenshot" => crate::browser_screenshot::capture(&view()?).await.map(Value::from),
        // The same code path as the native menu and its keyboard shortcuts.
        "shortcut" => {
            crate::shortcuts::run(app, &window()?, params["action"].as_str().unwrap_or_default());
            Ok(Value::Null)
        }
        "resize" => {
            let size = tauri::LogicalSize::new(params["width"].as_f64().unwrap_or(1440.0), params["height"].as_f64().unwrap_or(900.0));
            window()?.set_size(size).map(|_| Value::Null).map_err(text)
        }
        // Folders dropped on the app icon or window.
        "drop" => {
            let paths = serde_json::from_value(params["paths"].clone()).map_err(|e| e.to_string())?;
            crate::desktop::open_folders(app, Some(label), paths);
            Ok(Value::Null)
        }
        "newWindow" => crate::desktop::new_window(app, None).map(|_| Value::Null),
        "close" => window()?.close().map(|_| Value::Null).map_err(text),
        "quit" => {
            app.exit(0);
            Ok(Value::Null)
        }
        "system" => {
            let system = system().lock().unwrap();
            Ok(json!({ "opened": system.opened, "clipboard": system.clipboard, "dialogs": system.dialogs.iter().map(|dialog| {
                let mut shown = dialog.shown.clone();
                shown["id"] = json!(dialog.id);
                shown
            }).collect::<Vec<_>>() }))
        }
        "answer" => {
            let mut system = system().lock().unwrap();
            let index = system.dialogs.iter().position(|dialog| params["id"] == dialog.id).ok_or("That dialog is closed.")?;
            let _ = system.dialogs.remove(index).answer.send(params["value"].clone());
            Ok(Value::Null)
        }
        _ => Err(format!("Unknown test command {method}")),
    }
}

/// The operating system, as played by the test.
pub mod native_ui {
    use super::*;
    use crate::native_ui::Question;
    use std::path::Path;

    async fn ask(shown: Value) -> Value {
        let (answer, receive) = oneshot::channel();
        {
            let mut system = system().lock().unwrap();
            system.sequence += 1;
            let id = system.sequence;
            system.dialogs.push(Dialog { id, shown, answer });
        }
        receive.await.unwrap_or(Value::Null)
    }
    fn path(answer: Value) -> Result<Option<PathBuf>, String> {
        Ok(answer.as_str().map(PathBuf::from))
    }

    /// Windows ignores the test's environment here, so name the folders directly.
    pub fn home(_: &AppHandle) -> Result<PathBuf, String> {
        Ok(directory().join("home"))
    }
    pub fn downloads(app: &AppHandle) -> Result<PathBuf, String> {
        Ok(home(app)?.join("Downloads"))
    }
    pub async fn confirm(_: &AppHandle, _: &tauri::Window, question: Question<'_>) -> bool {
        let shown = json!({ "kind": "confirm", "title": question.title, "message": question.message, "accept": question.accept, "warning": question.warning });
        ask(shown).await == true
    }
    #[cfg(target_os = "macos")]
    pub async fn tell(_: &AppHandle, _: &tauri::Window, title: &str, message: String) {
        ask(json!({ "kind": "message", "title": title, "message": message })).await;
    }
    pub fn report(_: &AppHandle, title: &str, message: String) {
        let shown = json!({ "kind": "message", "title": title, "message": message });
        tauri::async_runtime::spawn(ask(shown));
    }
    pub async fn pick_folder(_: &AppHandle, _: &tauri::Window, title: &str) -> Result<Option<PathBuf>, String> {
        path(ask(json!({ "kind": "folder", "title": title })).await)
    }
    pub async fn pick_database(_: &AppHandle, _: &tauri::Window, name: Option<String>) -> Result<Option<PathBuf>, String> {
        path(ask(json!({ "kind": if name.is_some() { "save" } else { "file" }, "title": name.unwrap_or_default() })).await)
    }
    pub fn open_url(_: &AppHandle, url: &str) -> Result<(), String> {
        system().lock().unwrap().opened.push(url.into());
        Ok(())
    }
    pub fn reveal(path: &Path) -> Result<(), String> {
        system().lock().unwrap().opened.push(path.to_string_lossy().into_owned());
        Ok(())
    }
    /// Finder needs a permission prompt to move files, so macOS runs use a folder.
    pub fn trash(path: &Path) -> Result<(), String> {
        #[cfg(not(target_os = "macos"))]
        return trash::delete(path).map_err(|e| e.to_string());
        #[cfg(target_os = "macos")]
        {
            let folder = directory().join("trash");
            std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
            std::fs::rename(path, folder.join(path.file_name().ok_or("Invalid path")?)).map_err(|e| e.to_string())
        }
    }
    /// Replaces the opener plugin, so links never reach a real browser.
    pub fn opener() -> impl tauri::plugin::Plugin<tauri::Wry> {
        tauri::plugin::Builder::<tauri::Wry>::new("opener")
            // The real one does this on every page, also on websites.
            .js_init_script(r#"window.addEventListener('click', event => {
                const link = event.composedPath().find(node => node.nodeName === 'A');
                if (event.defaultPrevented || link?.target !== '_blank') return;
                event.preventDefault();
                window.__TAURI_INTERNALS__.invoke('plugin:opener|open_url', { url: link.href });
            })"#.to_string())
            .on_window_ready(super::step_back)
            .invoke_handler(|invoke| {
                let tauri::ipc::InvokeBody::Json(body) = invoke.message.payload() else { return false };
                let target = body["url"].as_str().or(body["path"].as_str()).unwrap_or_default().to_owned();
                system().lock().unwrap().opened.push(target);
                invoke.resolver.resolve(());
                true
            })
            .build()
    }
    pub fn copy(_: &AppHandle, text: String) -> Result<(), String> {
        system().lock().unwrap().clipboard = text;
        Ok(())
    }
    /// Replaces the clipboard plugin, so a test run leaves the real one alone.
    pub fn clipboard() -> impl tauri::plugin::Plugin<tauri::Wry> {
        tauri::plugin::Builder::<tauri::Wry>::new("clipboard-manager")
            .invoke_handler(|invoke| {
                let mut system = system().lock().unwrap();
                match (invoke.message.command(), invoke.message.payload()) {
                    ("write_text", tauri::ipc::InvokeBody::Json(body)) => {
                        system.clipboard = body["text"].as_str().unwrap_or_default().to_owned();
                        invoke.resolver.resolve(());
                    }
                    ("read_text", _) => invoke.resolver.resolve(system.clipboard.clone()),
                    _ => invoke.resolver.reject("The test clipboard holds only text."),
                }
                true
            })
            .build()
    }
}
