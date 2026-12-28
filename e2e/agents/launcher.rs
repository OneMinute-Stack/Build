//! Build only runs native executables as agents. This one starts the scripted
//! Codex or Claude next to it (agent.json) and hands over its input and output.
use std::{env, fs, process::Command};

/// Whether Windows opened a console window for this program.
#[cfg(windows)]
fn has_console_window() -> bool {
    use std::ffi::c_void;
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetConsoleWindow() -> *mut c_void;
    }
    !unsafe { GetConsoleWindow() }.is_null()
}

fn main() {
    #[cfg(windows)]
    match env::args().nth(1).as_deref() {
        Some("--console-window") => std::process::exit(has_console_window().into()),
        // Starts itself again, as a program does that forgets about windows.
        Some("--start-another") => std::process::exit(Command::new(env::current_exe().unwrap()).arg("--console-window").status().unwrap().code().unwrap()),
        _ => {}
    }
    let settings = env::current_exe().unwrap().with_file_name("agent.json");
    let settings: serde_json::Value = serde_json::from_slice(&fs::read(settings).unwrap()).unwrap();
    #[cfg(windows)]
    if has_console_window() {
        use std::io::Write;
        let log = std::path::Path::new(settings["state"].as_str().unwrap()).join("windows.txt");
        let mut log = fs::OpenOptions::new().create(true).append(true).open(log).unwrap();
        writeln!(log, "{}", env::args().collect::<Vec<_>>().join(" ")).unwrap();
    }
    let mut command = Command::new(settings["node"].as_str().unwrap());
    command.arg(settings["script"].as_str().unwrap()).args(env::args_os().skip(1)).env("BUILD_E2E_AGENT", settings["state"].as_str().unwrap());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        panic!("{}", command.exec());
    }
    #[cfg(not(unix))]
    std::process::exit(command.status().unwrap().code().unwrap_or(1));
}
