use portable_pty::{Child, MasterPty, PtySize, native_pty_system};
use serde::Serialize;
use std::{
    collections::HashMap,
    io::{Read, Write},
    path::PathBuf,
    sync::{Arc, Condvar, Mutex},
    time::Duration,
};
use tauri::{Manager, ipc::Channel};

const MAX_PENDING: usize = 128 * 1024;
#[derive(Serialize, Clone)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum TerminalEvent {
    Data { data: Vec<u8> },
    Exit { code: Option<u32> },
    Error { message: String },
}
#[derive(Default)]
struct Flow {
    pending: usize,
    closed: bool,
}
struct Session {
    window: String,
    master: Mutex<Box<dyn MasterPty + Send>>,
    writer: Mutex<Box<dyn Write + Send>>,
    child: Mutex<Box<dyn Child + Send + Sync>>,
    flow: Mutex<Flow>,
    ready: Condvar,
}
impl Session {
    fn stop(&self) {
        {
            let mut flow = self.flow.lock().unwrap();
            flow.closed = true;
            self.ready.notify_all();
        }
        let mut child = self.child.lock().unwrap();
        if child.try_wait().ok().flatten().is_some() {
            return;
        }
        #[cfg(unix)]
        {
            if let Some(pid) = child.process_id() {
                kill_descendants(pid);
            }
            // The PTY's foreground job may be in a different group from the shell.
            if let Some(group) = self.master.lock().unwrap().process_group_leader() {
                unsafe {
                    libc::kill(-group, libc::SIGKILL);
                }
            }
            if let Some(pid) = child.process_id() {
                // We still own the unreaped child; the PID cannot be reused here.
                unsafe {
                    libc::kill(-(pid as i32), libc::SIGKILL);
                    libc::kill(pid as i32, libc::SIGKILL);
                }
            }
        }
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            if let Some(pid) = child.process_id() {
                let taskkill = PathBuf::from(
                    std::env::var_os("SystemRoot").unwrap_or_else(|| "C:\\Windows".into()),
                )
                .join("System32/taskkill.exe");
                let _ = std::process::Command::new(taskkill)
                    .args(["/PID", &pid.to_string(), "/T", "/F"])
                    .creation_flags(0x08000000)
                    .output();
            }
            let _ = child.kill();
        }
        // The monitor reaps the child; never block window teardown waiting for it.
    }
}
#[cfg(unix)]
fn kill_descendants(pid: u32) {
    // Include background jobs, which interactive shells place in separate groups.
    if let Ok(output) = std::process::Command::new("/bin/ps")
        .args(["-axo", "pid=,ppid="])
        .output()
    {
        let pairs: Vec<(u32, u32)> = String::from_utf8_lossy(&output.stdout)
            .lines()
            .filter_map(|line| {
                let mut fields = line.split_whitespace();
                Some((fields.next()?.parse().ok()?, fields.next()?.parse().ok()?))
            })
            .collect();
        let mut descendants = vec![pid];
        let mut index = 0;
        while index < descendants.len() {
            let parent = descendants[index];
            for &(child, ppid) in &pairs {
                if ppid == parent && !descendants.contains(&child) {
                    descendants.push(child);
                }
            }
            index += 1;
        }
        for child in descendants.into_iter().skip(1).rev() {
            unsafe {
                libc::kill(child as i32, libc::SIGKILL);
            }
        }
    }
}
#[derive(Default, Clone)]
pub struct Terminals(Arc<Mutex<HashMap<String, Arc<Session>>>>);
impl Terminals {
    fn session(&self, id: &str, window: &str) -> Result<Arc<Session>, String> {
        self.0
            .lock()
            .map_err(|e| e.to_string())?
            .get(id)
            .filter(|session| session.window == window)
            .cloned()
            .ok_or("Terminal session has ended.".into())
    }
    pub fn close_window(&self, window: Option<&str>) {
        let removed: Vec<_> = {
            let mut sessions = self.0.lock().unwrap();
            let ids: Vec<_> = sessions
                .iter()
                .filter(|(_, s)| window.is_none_or(|w| s.window == w))
                .map(|(id, _)| id.clone())
                .collect();
            ids.into_iter()
                .filter_map(|id| sessions.remove(&id))
                .collect()
        };
        for session in removed {
            session.stop();
        }
    }
}

fn size(cols: u16, rows: u16) -> Result<PtySize, String> {
    if !(2..=1000).contains(&cols) || !(1..=500).contains(&rows) {
        return Err("Invalid terminal dimensions.".into());
    }
    Ok(PtySize {
        cols,
        rows,
        pixel_width: 0,
        pixel_height: 0,
    })
}
fn cwd(workspace: &str, path: &str) -> Result<PathBuf, String> {
    crate::workspace::relative(path, true)?;
    let root = PathBuf::from(workspace)
        .canonicalize()
        .map_err(|e| e.to_string())?;
    let directory = root.join(path).canonicalize().map_err(|e| e.to_string())?;
    if !directory.starts_with(&root) || !directory.is_dir() {
        return Err("Select a folder inside the project.".into());
    }
    Ok(directory)
}

#[tauri::command]
pub async fn terminal_create(
    app: tauri::AppHandle,
    window: tauri::Window,
    workspace: String,
    path: String,
    id: String,
    shell: String,
    cols: u16,
    rows: u16,
    output: Channel<TerminalEvent>,
) -> Result<String, String> {
    let window = window.label().to_owned();
    tauri::async_runtime::spawn_blocking(move || {
        if id.len() > 80
            || id.is_empty()
            || !id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
        {
            return Err("Invalid terminal identifier.".into());
        }
        let manager = app.state::<Terminals>().inner().clone();
        app.state::<crate::window_state::WindowStates<crate::workspace::Workspace>>().get(&window)
            .with_root(&workspace, |_| {
                let directory = cwd(&workspace, &path)?;
                let (mut command, name) = crate::terminal_shells::command(&shell)?;
                // cmd.exe treats verbatim drive paths as UNC shares and falls
                // back to the Windows directory. Keep the canonical check above.
                command.cwd(dunce::simplified(&directory));
                let mut sessions = manager.0.lock().map_err(|e| e.to_string())?;
                if sessions.len() >= 16 {
                    return Err("Close a terminal before opening another (limit: 16).".into());
                }
                if sessions.contains_key(&id) {
                    return Err("Terminal already exists.".into());
                }
                let pair = native_pty_system()
                    .openpty(size(cols, rows)?)
                    .map_err(|e| e.to_string())?;
                let reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
                let writer = pair.master.take_writer().map_err(|e| e.to_string())?;
                let child = pair
                    .slave
                    .spawn_command(command)
                    .map_err(|e| format!("Cannot start shell: {e}"))?;
                drop(pair.slave);
                let session = Arc::new(Session {
                    window,
                    master: Mutex::new(pair.master),
                    writer: Mutex::new(writer),
                    child: Mutex::new(child),
                    flow: Mutex::new(Flow::default()),
                    ready: Condvar::new(),
                });
                sessions.insert(id.clone(), session.clone());
                drop(sessions);
                let reading = session.clone();
                let stream = output.clone();
                std::thread::spawn(move || read_output(reader, &reading, &stream));
                std::thread::spawn(move || {
                    loop {
                        let status = session.child.lock().unwrap().try_wait();
                        match status {
                            Ok(Some(status)) => {
                                // The reader drains remaining PTY bytes before reporting exit.
                                let mut flow = session.flow.lock().unwrap();
                                while !flow.closed {
                                    flow = session
                                        .ready
                                        .wait_timeout(flow, Duration::from_millis(100))
                                        .unwrap()
                                        .0;
                                }
                                let _ = output.send(TerminalEvent::Exit {
                                    code: Some(status.exit_code()),
                                });
                                break;
                            }
                            Err(error) => {
                                let _ = output.send(TerminalEvent::Error {
                                    message: error.to_string(),
                                });
                                session.stop();
                                break;
                            }
                            Ok(None) => std::thread::sleep(Duration::from_millis(50)),
                        }
                    }
                    manager.0.lock().unwrap().remove(&id);
                });
                Ok(name)
            })
    })
    .await
    .map_err(|e| e.to_string())?
}
fn read_output(
    mut reader: Box<dyn Read + Send>,
    session: &Session,
    output: &Channel<TerminalEvent>,
) {
    let mut buffer = [0u8; 16 * 1024];
    loop {
        {
            let mut flow = session.flow.lock().unwrap();
            while flow.pending >= MAX_PENDING && !flow.closed {
                flow = session.ready.wait(flow).unwrap();
            }
        }
        match reader.read(&mut buffer) {
            Ok(0) | Err(_) => break, // PTYs can report EIO on normal shell exit.
            Ok(count) => {
                {
                    let mut flow = session.flow.lock().unwrap();
                    // Keep draining the PTY during shutdown, but discard output.
                    if flow.closed {
                        continue;
                    }
                    flow.pending += count;
                }
                if output
                    .send(TerminalEvent::Data {
                        data: buffer[..count].to_vec(),
                    })
                    .is_err()
                {
                    session.stop();
                }
            }
        }
    }
    let mut flow = session.flow.lock().unwrap();
    flow.closed = true;
    session.ready.notify_all();
}
#[tauri::command]
pub async fn terminal_write(
    state: tauri::State<'_, Terminals>,
    window: tauri::Window,
    id: String,
    data: String,
) -> Result<(), String> {
    if data.len() > 64 * 1024 {
        return Err("Terminal input is too large.".into());
    }
    let session = state.session(&id, window.label())?;
    tauri::async_runtime::spawn_blocking(move || {
        session
            .writer
            .lock()
            .unwrap()
            .write_all(data.as_bytes())
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn terminal_resize(
    state: tauri::State<'_, Terminals>,
    window: tauri::Window,
    id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let session = state.session(&id, window.label())?;
    let size = size(cols, rows)?;
    tauri::async_runtime::spawn_blocking(move || {
        session
            .master
            .lock()
            .unwrap()
            .resize(size)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub fn terminal_ack(
    state: tauri::State<'_, Terminals>,
    window: tauri::Window,
    id: String,
    bytes: usize,
) {
    if let Ok(session) = state.session(&id, window.label()) {
        let mut flow = session.flow.lock().unwrap();
        flow.pending = flow.pending.saturating_sub(bytes);
        session.ready.notify_all();
    }
}
#[tauri::command]
pub async fn terminal_close(
    state: tauri::State<'_, Terminals>,
    window: tauri::Window,
    id: String,
) -> Result<(), String> {
    let session = match state.session(&id, window.label()) {
        Ok(session) => session,
        Err(_) => return Ok(()),
    };
    state.0.lock().unwrap().remove(&id);
    tauri::async_runtime::spawn_blocking(move || session.stop())
        .await
        .map_err(|e| e.to_string())
}
