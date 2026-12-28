use portable_pty::CommandBuilder;
use serde::Serialize;
use std::path::{Path, PathBuf};

#[derive(Clone, Serialize)]
pub struct Shell {
    pub id: String,
    pub name: String,
    pub path: String,
}

fn executable(path: &Path) -> bool {
    if !path.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        path.metadata()
            .is_ok_and(|m| m.permissions().mode() & 0o111 != 0)
    }
    #[cfg(not(unix))]
    {
        true
    }
}

fn add(shells: &mut Vec<Shell>, path: PathBuf, name: Option<&str>) {
    if !executable(&path) {
        return;
    }
    let path = path.to_string_lossy().into_owned();
    if shells.iter().any(|shell| shell.path == path) {
        return;
    }
    let name = name.map(str::to_owned).unwrap_or_else(|| {
        Path::new(&path)
            .file_stem()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned()
    });
    shells.push(Shell {
        id: path.clone(),
        name,
        path,
    });
}

pub fn available() -> Vec<Shell> {
    let default = CommandBuilder::new_default_prog().get_shell();
    let mut shells = vec![Shell {
        id: "default".into(),
        name: format!(
            "Default ({})",
            Path::new(&default)
                .file_stem()
                .unwrap_or_default()
                .to_string_lossy()
        ),
        path: default,
    }];
    #[cfg(unix)]
    {
        if let Ok(contents) = std::fs::read_to_string("/etc/shells") {
            for line in contents
                .lines()
                .map(str::trim)
                .filter(|line| line.starts_with('/'))
            {
                add(&mut shells, PathBuf::from(line), None);
            }
        }
        for path in [
            "/bin/zsh",
            "/bin/bash",
            "/bin/sh",
            "/usr/bin/fish",
            "/usr/local/bin/fish",
            "/opt/homebrew/bin/fish",
            "/opt/homebrew/bin/bash",
            "/opt/homebrew/bin/zsh",
        ] {
            add(&mut shells, PathBuf::from(path), None);
        }
    }
    #[cfg(windows)]
    {
        for directory in std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()) {
            if !directory.is_absolute() {
                continue;
            }
            for (exe, name) in [
                ("pwsh.exe", "PowerShell"),
                ("powershell.exe", "Windows PowerShell"),
            ] {
                add(&mut shells, directory.join(exe), Some(name));
            }
        }
        if let Some(root) = std::env::var_os("SystemRoot") {
            add(
                &mut shells,
                PathBuf::from(root).join("System32/WindowsPowerShell/v1.0/powershell.exe"),
                Some("Windows PowerShell"),
            );
        }
        for variable in ["ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"] {
            if let Some(root) = std::env::var_os(variable) {
                let root = PathBuf::from(root);
                add(&mut shells, root.join("Git/bin/bash.exe"), Some("Git Bash"));
                add(
                    &mut shells,
                    root.join("Programs/Git/bin/bash.exe"),
                    Some("Git Bash"),
                );
                add(
                    &mut shells,
                    root.join("PowerShell/7/pwsh.exe"),
                    Some("PowerShell"),
                );
            }
        }
    }
    shells
}

pub fn command(id: &str) -> Result<(CommandBuilder, String), String> {
    let shell = available()
        .into_iter()
        .find(|shell| shell.id == id)
        .ok_or("The selected shell is no longer available.")?;
    let mut command = if id == "default" {
        CommandBuilder::new_default_prog()
    } else {
        CommandBuilder::new(&shell.path)
    };
    if id != "default" {
        let name = Path::new(&shell.path)
            .file_stem()
            .unwrap_or_default()
            .to_string_lossy()
            .to_lowercase();
        match name.as_str() {
            "bash" | "zsh" | "fish" | "sh" | "ksh" => {
                command.arg("-l");
            }
            "pwsh" | "powershell" => {
                command.arg("-NoLogo");
            }
            _ => {}
        }
    }
    command.env("TERM", "xterm-256color");
    command.env("COLORTERM", "truecolor");
    command.env("TERM_PROGRAM", "OMB");
    #[cfg(windows)]
    command.env("CHERE_INVOKING", "1"); // Git Bash must retain the requested working directory.
    Ok((command, shell.name))
}

#[tauri::command]
pub async fn terminal_shells() -> Result<Vec<Shell>, String> {
    tauri::async_runtime::spawn_blocking(available)
        .await
        .map_err(|error| error.to_string())
}
