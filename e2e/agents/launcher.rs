//! Build only runs native executables as agents. This one starts the scripted
//! Codex or Claude next to it (agent.json) and hands over its input and output.
use std::{env, fs, process::Command};

fn main() {
    let settings = env::current_exe().unwrap().with_file_name("agent.json");
    let settings: serde_json::Value = serde_json::from_slice(&fs::read(settings).unwrap()).unwrap();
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
