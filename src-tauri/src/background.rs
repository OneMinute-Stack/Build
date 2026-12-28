//! Every program that Build starts goes through here. Build has no console on
//! Windows, so Windows would open a window for each program that expects one.
use std::{collections::BTreeSet, ffi::OsStr, io, process, sync::Mutex, time::Duration};
use tokio::process::{Child, Command};

pub(crate) fn command(program: impl AsRef<OsStr>) -> Command {
    blocking(program).into()
}

pub(crate) fn blocking(program: impl AsRef<OsStr>) -> process::Command {
    #[allow(unused_mut)]
    let mut command = process::Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command
}

/// Ends a program and everything it started.
#[cfg(windows)]
pub(crate) fn taskkill(pid: u32) -> process::Command {
    let system = std::env::var_os("SystemRoot").unwrap_or_else(|| "C:\\Windows".into());
    let mut command = blocking(std::path::Path::new(&system).join("System32\\taskkill.exe"));
    command
        .args(["/PID", &pid.to_string(), "/T", "/F"])
        .stdin(process::Stdio::null())
        .stdout(process::Stdio::null())
        .stderr(process::Stdio::null());
    command
}

/// Programs that only work for Build and must not outlive it. Agents are not among them:
/// they finish their turn without Build.
static RUNNING: Mutex<BTreeSet<u32>> = Mutex::new(BTreeSet::new());

/// Stops a program, and everything it started, unless it `finished` first.
pub(crate) struct Running(u32);
impl Running {
    pub fn finished(self) {
        RUNNING.lock().unwrap().remove(&self.0);
    }
}
impl Drop for Running {
    fn drop(&mut self) {
        if RUNNING.lock().unwrap().remove(&self.0) {
            end(self.0, false);
        }
    }
}

fn end(pid: u32, politely: bool) {
    #[cfg(unix)]
    unsafe {
        libc::kill(-(pid as i32), if politely { libc::SIGTERM } else { libc::SIGKILL });
    }
    #[cfg(windows)]
    {
        let _ = politely;
        let _ = taskkill(pid).spawn();
    }
}

pub(crate) fn spawn(command: &mut Command) -> io::Result<(Child, Running)> {
    #[cfg(unix)]
    command.process_group(0);
    let child = command.spawn()?;
    let pid = child.id().ok_or(io::ErrorKind::NotFound)?;
    RUNNING.lock().unwrap().insert(pid);
    Ok((child, Running(pid)))
}

/// Runs a short program to its end and returns what it printed.
pub(crate) async fn output(mut command: Command, limit: Duration) -> io::Result<process::Output> {
    let (child, running) = spawn(command.stdout(process::Stdio::piped()))?;
    let output = tokio::time::timeout(limit, child.wait_with_output()).await.map_err(|_| io::ErrorKind::TimedOut)??;
    running.finished();
    Ok(output)
}

/// Build quits. This must not wait: it runs on the main thread.
pub(crate) fn stop() {
    for pid in std::mem::take(&mut *RUNNING.lock().unwrap()) {
        end(pid, true);
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::time::Instant;

    /// A program that started another one, and the ID of that other one.
    fn family(folder: &std::path::Path) -> (Command, impl Fn() -> Option<i32>) {
        let file = folder.join("child");
        let mut command = command("/bin/sh");
        command.args(["-c", "sleep 60 & echo $! > \"$0\"; wait"]).arg(&file);
        (command, move || std::fs::read_to_string(&file).ok()?.trim().parse().ok())
    }
    async fn gone(pid: i32) {
        let started = Instant::now();
        while unsafe { libc::kill(pid, 0) } == 0 {
            assert!(started.elapsed() < Duration::from_secs(5), "still running");
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    }

    #[test]
    fn a_program_and_what_it_started_end_at_the_limit_and_when_nobody_waits() {
        tauri::async_runtime::block_on(async {
            for limit in [Duration::from_millis(500), Duration::from_secs(60)] {
                let folder = tempfile::tempdir().unwrap();
                let (command, child) = family(folder.path());
                let work = tokio::time::timeout(Duration::from_secs(1), output(command, limit)).await;
                assert!(work.map_or(true, |result| result.is_err_and(|error| error.kind() == io::ErrorKind::TimedOut)));
                gone(child().unwrap()).await;
            }
            let mut echo = command("/bin/echo");
            echo.arg("hello");
            assert_eq!(output(echo, Duration::from_secs(5)).await.unwrap().stdout, b"hello\n");
        });
    }
}
