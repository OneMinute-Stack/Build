//! Every program that Build starts goes through here. Build has no console on
//! Windows, so Windows would open a window for each program that expects one.
use std::{ffi::OsStr, process};

pub(crate) fn command(program: impl AsRef<OsStr>) -> tokio::process::Command {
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
