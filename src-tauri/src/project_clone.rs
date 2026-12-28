use serde::Serialize;
use std::{path::Path, process::Stdio, time::Duration};
use tokio::{io::AsyncReadExt, process::Command, time::timeout};

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct CloneProgress {
    pub stage: &'static str,
    pub percent: Option<u8>,
}

fn parse_progress(line: &str) -> Option<CloneProgress> {
    let line = line.trim().strip_prefix("remote: ").unwrap_or(line.trim());
    for (prefix, stage) in [
        ("Counting objects:", "counting"),
        ("Compressing objects:", "compressing"),
        ("Receiving objects:", "receiving"),
        ("Resolving deltas:", "resolving"),
        ("Updating files:", "checkout"),
        ("Checking out files:", "checkout"),
        ("Filtering content:", "checkout"),
    ] {
        if let Some(rest) = line.strip_prefix(prefix) {
            let percent = rest.trim().split_once('%')?.0.trim().parse::<u8>().ok()?;
            return (percent <= 100).then_some(CloneProgress {
                stage,
                percent: Some(percent),
            });
        }
    }
    None
}

fn failure_message(line: &str) -> Option<&'static str> {
    let line = line.to_ascii_lowercase();
    if line.contains("authentication failed")
        || line.contains("could not read username")
        || line.contains("permission denied")
        || line.contains("terminal prompts disabled")
    {
        Some(
            "Git authentication failed. Configure your Git credentials or SSH key, then try again.",
        )
    } else if line.contains("repository") && line.contains("not found") {
        Some("Repository not found or access denied. Check the URL and your Git credentials.")
    } else if line.contains("host key verification failed") {
        Some("SSH host verification failed. Connect to this Git host from your terminal first.")
    } else if line.contains("could not resolve")
        || line.contains("failed to connect")
        || line.contains("connection timed out")
        || line.contains("operation too slow")
    {
        Some("Git could not reach the repository. Check your connection and try again.")
    } else {
        None
    }
}

pub async fn clone_into(
    repository: &str,
    destination: &Path,
    mut report: impl FnMut(CloneProgress),
) -> Result<(), String> {
    report(CloneProgress {
        stage: "connecting",
        percent: None,
    });
    let mut child = Command::new("git")
        .args([
            "-c",
            "credential.interactive=false",
            "-c",
            "protocol.file.allow=never",
            "-c",
            "http.lowSpeedLimit=1",
            "-c",
            "http.lowSpeedTime=60",
            "clone",
            "--progress",
            "--",
        ])
        .arg(repository)
        // Git for Windows needs a normal drive path for local destinations.
        .arg(dunce::simplified(destination))
        .env("GIT_TERMINAL_PROMPT", "0")
        .env(
            "GIT_SSH_COMMAND",
            "ssh -oBatchMode=yes -oStrictHostKeyChecking=yes -oConnectTimeout=20",
        )
        .env("LC_ALL", "C")
        .env("GIT_PROGRESS_DELAY", "0")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|_| {
            "Git could not start. Install Git and make it available on PATH.".to_string()
        })?;
    let mut stderr = child
        .stderr
        .take()
        .ok_or("Git progress stream is unavailable.")?;
    let mut diagnostic = None;
    let mut previous = None;
    let work = async {
        let mut buffer = [0; 4096];
        let mut line = Vec::new();
        loop {
            let count = stderr.read(&mut buffer).await.map_err(|e| e.to_string())?;
            // Git writes progress with carriage returns, not just newlines.
            for &byte in buffer[..count].iter().chain((count == 0).then_some(&b'\n')) {
                if byte == b'\r' || byte == b'\n' {
                    let text = String::from_utf8_lossy(&line);
                    if let Some(update) = parse_progress(&text) {
                        if previous.as_ref() != Some(&update) {
                            previous = Some(update.clone());
                            report(update);
                        }
                    }
                    if let Some(message) = failure_message(&text) {
                        diagnostic = Some(message);
                    }
                    line.clear();
                } else if line.len() < 8192 {
                    line.push(byte);
                }
            }
            if count == 0 {
                break;
            }
        }
        child.wait().await.map_err(|e| e.to_string())
    };
    match timeout(Duration::from_secs(300), work).await {
        Ok(Ok(status)) if status.success() => Ok(()),
        Ok(_) => Err(format!("{} Partial files may remain in the destination folder.", diagnostic.unwrap_or(
            "Cloning failed. Check the repository URL, network, and your Git credentials or SSH access."))),
        Err(_) => {
            let _ = child.kill().await;
            Err("Cloning timed out after five minutes. Check your connection and repository access. Partial files may remain in the destination folder.".into())
        }
    }
}
