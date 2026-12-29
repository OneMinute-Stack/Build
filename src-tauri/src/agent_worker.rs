//! A detached, local transport owner. Provider runtimes still own sessions and inference.
//! Closing a window drops only its proxy. Pending UI/tool requests wait for reattachment.
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs,
    io::{BufRead, BufReader, Read, Write},
    net::{TcpListener, TcpStream},
    path::{Path, PathBuf},
    process::Stdio,
    sync::{Arc, Mutex},
    time::Duration,
};

#[derive(Serialize, Deserialize)]
struct Launch {
    program: String,
    args: Vec<String>,
    env: Vec<(String, Option<String>)>,
    cwd: String,
    provider: String,
    research: bool,
}
#[derive(Serialize, Deserialize)]
struct Endpoint {
    port: u16,
    token: String,
}

fn index(base: &Path, workspace: &str, provider: &str, research: bool, session: &str) -> PathBuf {
    let key = serde_json::to_vec(&(workspace, provider, research, session)).unwrap();
    let hash: String = Sha256::digest(key)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    base.join(format!("session-{hash}.json"))
}
pub fn bind(
    base: &Path,
    worker: &Path,
    workspace: &str,
    provider: &str,
    research: bool,
    session: &str,
) -> Result<(), String> {
    let path = index(base, workspace, provider, research, session);
    let mut file = tempfile::NamedTempFile::new_in(base).map_err(|e| e.to_string())?;
    serde_json::to_writer(&mut file, &worker).map_err(|e| e.to_string())?;
    crate::saved_file::replace(file, path).map_err(|e| e.to_string())?;
    Ok(())
}
/// Publish an authenticated loopback endpoint for Build's stdio proxy.
pub(crate) fn proxy_endpoint(directory: &Path) -> Result<(TcpListener, String), String> {
    let listener = TcpListener::bind(("127.0.0.1", 0)).map_err(|e| e.to_string())?;
    // The directory is visible in process arguments. Keep the authentication
    // secret separate, in the owner-only endpoint file, never in argv.
    let secret = tempfile::Builder::new()
        .rand_bytes(32)
        .tempfile_in(directory)
        .map_err(|e| e.to_string())?;
    let token = secret
        .path()
        .file_name()
        .unwrap()
        .to_string_lossy()
        .into_owned();
    drop(secret);
    let endpoint = Endpoint {
        port: listener.local_addr().map_err(|e| e.to_string())?.port(),
        token: token.clone(),
    };
    let mut file = tempfile::NamedTempFile::new_in(directory).map_err(|e| e.to_string())?;
    serde_json::to_writer(&mut file, &endpoint).map_err(|e| e.to_string())?;
    file.persist(directory.join("endpoint.json"))
        .map_err(|e| e.to_string())?;
    Ok((listener, token))
}

fn connect(directory: &Path) -> Result<TcpStream, String> {
    let endpoint: Endpoint = serde_json::from_slice(
        &fs::read(directory.join("endpoint.json")).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    let mut stream = TcpStream::connect_timeout(
        &([127, 0, 0, 1], endpoint.port).into(),
        Duration::from_secs(2),
    )
    .map_err(|e| e.to_string())?;
    stream.set_nodelay(true).map_err(|e| e.to_string())?;
    write_json(&mut stream, &json!({"token":endpoint.token})).map_err(|e| e.to_string())?;
    Ok(stream)
}

pub fn close_session(
    base: &Path,
    workspace: &str,
    provider: &str,
    research: bool,
    session: &str,
) -> Result<(), String> {
    shutdown_session(base, workspace, provider, research, session, false)
}

pub fn shutdown_session(base: &Path, workspace: &str, provider: &str, research: bool, session: &str, cancel_running: bool) -> Result<(), String> {
    let Ok(bytes) = fs::read(index(base, workspace, provider, research, session)) else {
        return Ok(());
    };
    let directory: PathBuf = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
    if directory.parent() != Some(base) {
        return Err("Invalid agent worker location.".into());
    }
    if !worker_owns(&directory, session)? || !directory.join("endpoint.json").is_file() {
        return Ok(());
    }
    let mut stream = match connect(&directory) {
        Ok(stream) => stream,
        Err(_) => return Ok(()),
    };
    stream
        .set_read_timeout(Some(Duration::from_secs(3)))
        .map_err(|e| e.to_string())?;
    write_json(
        &mut stream,
        &json!({"id":1,"method":"build/shutdown","params":{"cancelRunning":cancel_running}}),
    )
    .map_err(|e| e.to_string())?;
    let mut reply = String::new();
    BufReader::new(stream).read_line(&mut reply).map_err(|_| {
        "This conversation is open in another Build window. Close it there before deleting it."
            .to_owned()
    })?;
    let reply: Value = serde_json::from_str(&reply).map_err(|e| e.to_string())?;
    if let Some(error) = reply["error"]["message"].as_str() {
        return Err(error.to_owned());
    }
    wait_for_shutdown(&directory)
}

// The shutdown reply precedes provider exit. Reconnecting before endpoint
// removal could put the next query back on the retiring worker.
pub fn wait_for_shutdown(directory: &Path) -> Result<(), String> {
    for _ in 0..100 {
        if !directory.join("endpoint.json").is_file() {
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    Err("The agent is still shutting down. Please try again.".into())
}

fn worker_owns(directory: &Path, session: &str) -> Result<bool, String> {
    match fs::read(directory.join("session.json")) {
        Ok(bytes) => {
            let saved: Value = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
            Ok(saved["threadId"].as_str().is_none_or(|id| id == session))
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(true),
        Err(error) => Err(error.to_string()),
    }
}

// Remove stopped worker snapshots and every alias pointing to that worker.
pub fn forget_session(base: &Path, workspace: &str, provider: &str, research: bool, session: &str) -> Result<(), String> {
    let index_path = index(base, workspace, provider, research, session);
    let bytes = match fs::read(&index_path) { Ok(bytes) => bytes, Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()), Err(error) => return Err(error.to_string()) };
    let directory: PathBuf = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
    if directory.parent() != Some(base) || directory.symlink_metadata().is_ok_and(|meta| meta.file_type().is_symlink()) {
        return Err("Invalid agent worker location.".into());
    }
    if !worker_owns(&directory, session)? {
        // A fork/resume reused the worker. Deleting its old alias must not stop
        // or erase the other conversation now using that process.
        return fs::remove_file(index_path).map_err(|e| e.to_string());
    }
    if directory.join("endpoint.json").is_file() && connect(&directory).is_ok() {
        return Err("The conversation worker has not stopped.".into());
    }
    if directory.exists() { fs::remove_dir_all(&directory).map_err(|e| e.to_string())?; }
    for entry in fs::read_dir(base).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        if entry.file_name().to_string_lossy().starts_with("session-") && entry.file_type().map_err(|e| e.to_string())?.is_file() {
            let value = fs::read(entry.path()).map_err(|e| e.to_string())?;
            if serde_json::from_slice::<PathBuf>(&value).ok().as_ref() == Some(&directory) {
                fs::remove_file(entry.path()).map_err(|e| e.to_string())?;
            }
        }
    }
    Ok(())
}

pub async fn prepare(
    command: &tokio::process::Command,
    base: &Path,
    workspace: &str,
    provider: &str,
    research: bool,
    session: Option<&str>,
) -> Result<(tokio::process::Command, PathBuf), String> {
    fs::create_dir_all(base).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(base, fs::Permissions::from_mode(0o700)).map_err(|e| e.to_string())?;
    }
    let mut directory = None;
    if let Some(session) = session {
        if let Ok(bytes) = fs::read(index(base, workspace, provider, research, session)) {
            if let Ok(path) = serde_json::from_slice::<PathBuf>(&bytes) {
                if path.parent() == Some(base) {
                    let saved = fs::read(path.join("session.json"))
                        .ok()
                        .and_then(|b| serde_json::from_slice::<Value>(&b).ok());
                    if saved.as_ref().and_then(|s| s["threadId"].as_str()) == Some(session)
                        && connect(&path).is_ok()
                    {
                        directory = Some(path);
                    }
                }
            }
        }
    }
    let directory = match directory {
        Some(directory) => directory,
        None => {
            let directory = tempfile::Builder::new()
                .prefix("worker-")
                .rand_bytes(32)
                .tempdir_in(base)
                .map_err(|e| e.to_string())?
                .keep();
            let source = command.as_std();
            let launch = Launch {
                program: source.get_program().to_string_lossy().into_owned(),
                args: source
                    .get_args()
                    .map(|s| s.to_string_lossy().into_owned())
                    .collect(),
                env: source
                    .get_envs()
                    .map(|(k, v)| {
                        (
                            k.to_string_lossy().into_owned(),
                            v.map(|s| s.to_string_lossy().into_owned()),
                        )
                    })
                    .collect(),
                cwd: workspace.to_owned(),
                provider: provider.to_owned(),
                research,
            };
            fs::write(
                directory.join("launch.json"),
                serde_json::to_vec(&launch).map_err(|e| e.to_string())?,
            )
            .map_err(|e| e.to_string())?;
            let mut background = crate::background::blocking(std::env::current_exe().map_err(|e| e.to_string())?);
            background
                .args([
                    "--build-agent-worker",
                    directory.to_str().ok_or("Invalid worker path")?,
                ])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null());
            #[cfg(unix)]
            {
                use std::os::unix::process::CommandExt;
                background.process_group(0);
            }
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                // DETACHED_PROCESS and CREATE_NEW_PROCESS_GROUP: it outlives this window.
                background.creation_flags(0x00000008 | 0x00000200);
            }
            let mut child = background.spawn().map_err(|e| e.to_string())?;
            let mut ready = false;
            for _ in 0..100 {
                if directory.join("endpoint.json").is_file() {
                    ready = true;
                    break;
                }
                if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
                    return Err(format!("Agent worker failed to start ({status})."));
                }
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
            if !ready {
                let _ = child.kill();
                return Err("Agent worker startup timed out.".into());
            }
            // Reap on Unix without tying the worker's lifetime to this app.
            std::thread::spawn(move || {
                let _ = child.wait();
            });
            directory
        }
    };
    let mut proxy =
        crate::background::command(std::env::current_exe().map_err(|e| e.to_string())?);
    proxy.arg("--build-agent-proxy").arg(&directory);
    Ok((proxy, directory))
}

pub fn run_if_requested() -> bool {
    let mut args = std::env::args_os().skip(1);
    let Some(mode) = args.next() else {
        return false;
    };
    if mode != "--build-agent-worker" && mode != "--build-agent-proxy" {
        return false;
    }
    crate::diagnostics::begin(crate::diagnostics::Role::AgentWorker);
    let result = args
        .next()
        .ok_or_else(|| "Missing agent transport directory".to_owned())
        .and_then(|path| {
            if mode == "--build-agent-worker" {
                worker(Path::new(&path))
            } else {
                proxy(Path::new(&path))
            }
        });
    if let Err(error) = result {
        eprintln!("{error}");
        std::process::exit(1);
    }
    true
}
fn write_json(writer: &mut impl Write, value: &Value) -> std::io::Result<()> {
    serde_json::to_writer(&mut *writer, value)?;
    writer.write_all(b"\n")?;
    writer.flush()
}
/// Not `io::copy`: on Linux it hands the work to the kernel, which locks the
/// pipe while it waits for the socket. Build then froze when an agent was quiet.
fn forward(mut from: impl Read, mut to: impl Write) -> std::io::Result<()> {
    let mut buffer = [0; 64 * 1024];
    loop {
        match from.read(&mut buffer) {
            Ok(0) => return Ok(()),
            Ok(length) => {
                to.write_all(&buffer[..length])?;
                to.flush()?;
            }
            Err(error) if error.kind() == std::io::ErrorKind::Interrupted => {}
            Err(error) => return Err(error),
        }
    }
}
fn proxy(directory: &Path) -> Result<(), String> {
    let stream = connect(directory)?;
    let mut writer = stream.try_clone().map_err(|e| e.to_string())?;
    std::thread::spawn(move || {
        let _ = forward(std::io::stdin().lock(), &mut writer);
        let _ = writer.shutdown(std::net::Shutdown::Write);
    });
    forward(&stream, std::io::stdout().lock()).map_err(|e| e.to_string())?;
    Ok(())
}
#[derive(Default)]
struct State {
    next_id: u64,
    generation: u64,
    client: Option<TcpStream>,
    pending: HashMap<u64, (u64, Value, String)>,
    requests: HashMap<String, Value>,
    initialized: Option<Value>,
    snapshot: Value,
    cancel_requested: bool,
    background_shell: bool,
    events_enabled: bool,
    backup: Option<Arc<crate::research_conversations::Backup>>,
    context: serde_json::Map<String, Value>,
}
impl State {
    fn emit(&mut self, value: &Value) {
        if let Some(client) = self.client.as_mut() {
            if write_json(client, value).is_err() {
                self.client = None;
            }
        }
    }
}

// A final Claude result ends the foreground turn, even when the SDK stays
// connected for shell notifications. A queued prompt still owns its approvals.
pub(crate) fn ends_turn(message: &Value) -> bool {
    match message["method"].as_str() {
        Some("claude/result") => {
            message["params"]["parent_tool_use_id"].is_null()
                && message["params"]["followUpPending"] != true
        }
        Some("turn/completed" | "claude/idle" | "claude/error") => true,
        _ => false,
    }
}

fn worker(directory: &Path) -> Result<(), String> {
    let config: Launch = serde_json::from_slice(
        &fs::read(directory.join("launch.json")).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    fs::remove_file(directory.join("launch.json")).map_err(|e| e.to_string())?;
    let mut command = crate::background::blocking(config.program);
    command
        .args(config.args)
        .current_dir(config.cwd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    let home = config
        .env
        .iter()
        .find(|(key, _)| key == "CODEX_HOME")
        .and_then(|(_, value)| value.as_ref())
        .map(PathBuf::from);
    for (key, value) in config.env {
        if let Some(value) = value {
            command.env(key, value);
        } else {
            command.env_remove(key);
        }
    }
    let mut child = command.spawn().map_err(|e| e.to_string())?;
    let runtime_pid = child.id();
    let input = Arc::new(Mutex::new(
        child.stdin.take().ok_or("Missing runtime input")?,
    ));
    let output = child.stdout.take().ok_or("Missing runtime output")?;
    let (listener, token) = proxy_endpoint(directory)?;
    let state = Arc::new(Mutex::new(State {
        snapshot: json!({"busy":false,"provider":config.provider}),
        ..State::default()
    }));
    let (save, saves) = std::sync::mpsc::sync_channel::<()>(1);
    let archiving = Arc::clone(&state);
    std::thread::spawn(move || {
        while saves.recv().is_ok() {
            // Native rollout writes can follow the completion notification.
            std::thread::sleep(Duration::from_secs(1));
            while saves.try_recv().is_ok() {}
            let mut state = archiving.lock().unwrap();
            if state.client.is_none() {
                if let Some(backup) = state.backup.as_ref() {
                    let result = if state.snapshot["busy"] == true { backup.follow() } else { backup.checkpoint() };
                    if let Err(error) = result {
                        state.snapshot["persistenceError"] = json!(error);
                    }
                }
            }
        }
    });
    let reading = Arc::clone(&state);
    let folder = directory.to_owned();
    let runtime_input = Arc::clone(&input);
    let provider = config.provider;
    let research = config.research;
    let workspace = command
        .get_current_dir()
        .unwrap()
        .to_string_lossy()
        .into_owned();
    std::thread::spawn(move || {
        for line in BufReader::new(output).lines() {
            let Ok(line) = line else {
                break;
            };
            let Ok(mut message) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            let mut state = reading.lock().unwrap();
            if message.get("method").is_none() {
                let Some((generation, original, method)) = message["id"]
                    .as_u64()
                    .and_then(|id| state.pending.remove(&id))
                else {
                    continue;
                };
                if method == "initialize" && message.get("result").is_some() {
                    state.initialized = Some(message["result"].clone());
                }
                if let Some(id) = message["result"]["thread"]["id"]
                    .as_str()
                    .or_else(|| message["result"]["sessionId"].as_str())
                {
                    if matches!(
                        method.as_str(),
                        "thread/start" | "thread/resume" | "thread/fork" | "query" | "session/read"
                    ) {
                        state.snapshot["threadId"] = json!(id);
                        if let Ok(mut file) = tempfile::NamedTempFile::new_in(&folder) {
                            if serde_json::to_writer(&mut file, &state.snapshot).is_ok() {
                                let _ = file.persist(folder.join("session.json"));
                            }
                        }
                        if let Some(base) = folder.parent() {
                            let _ = bind(base, &folder, &workspace, &provider, research, id);
                        }
                        if research {
                            if let Some(home) = home.as_ref() {
                                let mut thread = message["result"]["thread"].clone();
                                let backup = crate::research_conversations::restore_source(
                                    &mut thread,
                                    home,
                                )
                                .and_then(|()| {
                                    crate::research_conversations::Backup::new(
                                        &workspace, home, &thread,
                                    )
                                });
                                match backup {
                                    Ok(backup) => {
                                        state.backup = Some(Arc::new(backup));
                                        state
                                            .snapshot
                                            .as_object_mut()
                                            .unwrap()
                                            .remove("persistenceError");
                                    }
                                    Err(error) => state.snapshot["persistenceError"] = json!(error),
                                }
                            }
                        }
                    }
                }
                if message.get("error").is_some()
                    && matches!(method.as_str(), "turn/start" | "query")
                {
                    state.snapshot["busy"] = json!(false);
                    state.snapshot["turnId"] = Value::Null;
                }
                message["id"] = original;
                if generation == state.generation {
                    state.emit(&message);
                }
                continue;
            }
            let method = message["method"].as_str().unwrap_or("");
            let params = &message["params"];
            if method == "claude/system" && params["parent_tool_use_id"].is_null() {
                if params["subtype"] == "background_tasks_changed" {
                    state.background_shell = params["tasks"].as_array().is_some_and(|tasks| {
                        tasks.iter().any(|task| task["task_type"] == "local_bash")
                    });
                }
                // A shell completion can start a real new model turn on its own.
                if params["subtype"] == "init" && state.snapshot["busy"] != true {
                    state.snapshot["busy"] = json!(true);
                    state.snapshot["turnId"] = params["turnId"].clone();
                }
            }
            if method == "claude/idle" {
                state.background_shell = false;
            }
            if method == "turn/started" {
                state.snapshot["busy"] = json!(true);
                state.snapshot["turnId"] = message["params"]["turn"]["id"].clone();
            }
            if method == "turn/completed" {
                state.snapshot["error"] = message["params"]["turn"]["error"]["message"].clone();
            }
            if ends_turn(&message) {
                if provider == "claude" && params["turnId"].is_string()
                    && state.snapshot["turnId"].is_string() && params["turnId"] != state.snapshot["turnId"]
                {
                    continue;
                }
                if method == "claude/error" {
                    state.snapshot["error"] = params["message"].clone();
                }
                state.snapshot["busy"] = json!(false);
                state.snapshot["turnId"] = Value::Null;
                state.requests.clear();
            }
            if let Some(id) = message.get("id") {
                state.requests.insert(id.to_string(), message.clone());
            }
            if method == "serverRequest/resolved" {
                state
                    .requests
                    .remove(&message["params"]["requestId"].to_string());
            }
            if matches!(method, "item/completed" | "turn/completed") {
                let _ = save.try_send(());
            }
            if method == "turn/started" && state.cancel_requested {
                state.next_id += 1;
                let _ = write_json(
                    &mut *runtime_input.lock().unwrap(),
                    &json!({"id":state.next_id,"method":"turn/interrupt","params":{"threadId":message["params"]["threadId"],"turnId":state.snapshot["turnId"]}}),
                );
            }
            if state.events_enabled {
                state.emit(&message);
            }
        }
        let mut state = reading.lock().unwrap();
        state.emit(&json!({"method":"build/disconnected","params":{"message":"The agent runtime exited. Resume the conversation to reconnect."}}));
        let _ = child.wait();
        let _ = fs::remove_file(folder.join("endpoint.json"));
        std::process::exit(0);
    });
    for socket in listener.incoming() {
        let Ok(socket) = socket else {
            continue;
        };
        let _ = socket.set_nodelay(true);
        let _ = socket.set_write_timeout(Some(Duration::from_secs(5)));
        let _ = socket.set_read_timeout(Some(Duration::from_secs(3)));
        let mut reader = BufReader::new(socket);
        let mut hello = String::new();
        if reader.read_line(&mut hello).is_err()
            || serde_json::from_str::<Value>(&hello)
                .ok()
                .as_ref()
                .and_then(|h| h["token"].as_str())
                != Some(&token)
        {
            continue;
        }
        let _ = reader.get_ref().set_read_timeout(None);
        {
            let mut state = state.lock().unwrap();
            state.generation += 1;
            state.events_enabled = false;
            state.client = reader.get_ref().try_clone().ok();
        }
        for line in reader.lines() {
            let Ok(line) = line else {
                break;
            };
            let Ok(mut message) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            let mut state = state.lock().unwrap();
            let method = message["method"].as_str().unwrap_or("").to_owned();
            if method == "build/shutdown" {
                if state.background_shell && message["params"]["cancelRunning"] != true {
                    state.emit(&json!({"id":message["id"],"error":{"message":"Wait for Claude’s background command to finish before deleting its conversation."}}));
                    continue;
                }
                if state.snapshot["busy"] == true && message["params"]["cancelRunning"] != true {
                    state.emit(&json!({"id":message["id"],"error":{"message":"Stop the running agent before deleting its conversation."}}));
                    continue;
                }
                state.emit(&json!({"id":message["id"],"result":{}}));
                #[cfg(unix)]
                unsafe {
                    libc::kill(runtime_pid as i32, libc::SIGTERM);
                }
                #[cfg(windows)]
                {
                    let _ = crate::background::taskkill(runtime_pid).status();
                }
                // Let the reader reap the provider and remove the endpoint before
                // this process exits. Returning immediately leaves a stale endpoint
                // and can race native conversation deletion against a live writer.
                drop(state);
                for attempt in 0..100 {
                    if !directory.join("endpoint.json").is_file() { return Ok(()); }
                    #[cfg(unix)]
                    if attempt == 50 { unsafe { libc::kill(runtime_pid as i32, libc::SIGKILL); } }
                    #[cfg(not(unix))]
                    let _ = attempt;
                    std::thread::sleep(Duration::from_millis(20));
                }
                return Err("The provider did not stop in time.".into());
            }
            if method == "build/cancel" {
                state.cancel_requested = true;
                let method = if state.snapshot["provider"] == "codex" && state.snapshot["turnId"].is_string() {
                    "turn/interrupt"
                } else {
                    "interrupt"
                };
                state.next_id += 1;
                let params = json!({"threadId":state.snapshot["threadId"],"turnId":state.snapshot["turnId"]});
                // Claude can interrupt immediately; Codex retries on turn/started if still starting.
                if method == "turn/interrupt" || state.snapshot["provider"] == "claude" {
                    let _ = write_json(
                        &mut *input.lock().unwrap(),
                        &json!({"id":state.next_id,"method":method,"params":params}),
                    );
                }
                state.emit(&json!({"id":message["id"],"result":{}}));
                continue;
            }
            if method == "build/attach" || method == "build/listen" {
                state.events_enabled = method == "build/listen";
                let mut snapshot = state.snapshot.clone();
                // A result can arrive while events are muted for reattachment.
                // Correct the initial snapshot before forwarding live events.
                if state.events_enabled && state.snapshot["provider"] == "claude"
                    && message["params"]["attachedBusy"].is_boolean()
                    && message["params"]["attachedBusy"] != snapshot["busy"]
                {
                    state.emit(&json!({"method":"build/sessionState","params":snapshot}));
                }
                snapshot["requests"] = json!(state.requests.values().collect::<Vec<_>>());
                state.emit(&json!({"id":message["id"],"result":snapshot}));
                continue;
            }
            if method == "initialize" {
                if let Some(result) = state.initialized.clone() {
                    state.emit(&json!({"id":message["id"],"result":result}));
                    continue;
                }
            }
            if method == "initialized" && state.initialized.is_some() {
                // The runtime needs this notification only once.
                if state.snapshot["ready"] == true {
                    continue;
                }
                state.snapshot["ready"] = json!(true);
            }
            if method == "thread/start" || method == "query" {
                state.events_enabled = true;
            }
            if matches!(method.as_str(), "turn/start" | "query") {
                // A coding assignment lasts one turn, even when the next prompt has no instructions.
                state.context.remove("build_user_preferences");
                if let Some(context) = message["params"]["additionalContext"].as_object() {
                    state.context.extend(context.clone());
                }
                // Codex clears its active context registry when this map is omitted.
                // Resend only entries introduced in this live runtime; native dedup
                // keeps them in place and retains them through native compaction.
                if !state.context.is_empty() {
                    message["params"]["additionalContext"] = Value::Object(state.context.clone());
                }
                state.cancel_requested = false;
                state.snapshot["busy"] = json!(true);
                state.snapshot["error"] = Value::Null;
                if method == "query" {
                    state.snapshot["turnId"] = message["params"]["messageId"].clone();
                }
                // A reattached chat needs the original turn restrictions for saved approvals.
                state.snapshot["approvalMode"] = if method == "query" {
                    message["params"]["mode"].clone()
                } else if message["params"]["sandboxPolicy"]["type"] == "dangerFullAccess" {
                    json!("full")
                } else if message["params"]["sandboxPolicy"]["type"] == "readOnly" && message["params"]["approvalPolicy"] == "never" && !research {
                    json!("verify")
                } else if message["params"]["sandboxPolicy"]["type"] == "workspaceWrite"
                    && message["params"]["collaborationMode"]["mode"] == "default"
                {
                    json!("agent")
                } else {
                    Value::Null
                };
                // Strip the legacy flag from older clients.
                if let Some(params) = message["params"].as_object_mut() { params.remove("buildImplement"); }
            }
            if message.get("method").is_some() && message.get("id").is_some() {
                state.next_id += 1;
                let id = state.next_id;
                let generation = state.generation;
                state
                    .pending
                    .insert(id, (generation, message["id"].clone(), method));
                message["id"] = json!(id);
            } else if let Some(id) = message.get("id") {
                state.requests.remove(&id.to_string());
            }
            drop(state);
            write_json(&mut *input.lock().unwrap(), &message).map_err(|e| e.to_string())?;
        }
        let mut state = state.lock().unwrap();
        state.client = None;
        if state.snapshot["threadId"].is_null()
            && state.snapshot["busy"] != true
            && state.pending.is_empty()
        {
            let _ = fs::remove_file(directory.join("endpoint.json"));
            return Ok(());
        }
    }
    Ok(())
}
