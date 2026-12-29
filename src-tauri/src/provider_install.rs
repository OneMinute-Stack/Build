//! Installs and updates Build’s private copies of the official agent programs.
use crate::{
    provider_login::{Attempt, Progress, Step, finish},
    provider_runtime::{Provider, native, node, script},
};
use serde_json::{Value, json};
use std::{
    fs, io,
    path::{Path, PathBuf},
    process::Stdio,
    time::{Duration, Instant},
};
use tokio::io::{AsyncBufReadExt, BufReader};

/// Windows refuses to move new files while something reads them, usually antivirus software.
const BUSY_LIMIT: Duration = Duration::from_secs(90);

// The unpacked files live exactly as long as the attempt. An unfinished
// installation must never be visible to the next launch.
struct Installation {
    provider: Provider,
    staging: tempfile::TempDir,
    destination: PathBuf,
}

impl Installation {
    fn new(provider: Provider, base: &Path) -> io::Result<Self> {
        let destination = provider.managed(base);
        let root = destination.parent().unwrap();
        fs::create_dir_all(root)?;
        Ok(Self {
            provider,
            staging: tempfile::Builder::new().prefix(&prefix(provider)).tempdir_in(root)?,
            destination,
        })
    }

    async fn publish(&self, limit: Duration, blocked: impl Fn()) -> io::Result<()> {
        let started = Instant::now();
        loop {
            match self.replace() {
                Err(error) if busy(&error) && started.elapsed() < limit => {
                    // It is over almost at once most of the time.
                    if started.elapsed() > Duration::from_secs(1) { blocked(); }
                    tokio::time::sleep(Duration::from_millis(250)).await;
                }
                result => return result,
            }
        }
    }

    fn replace(&self) -> io::Result<()> {
        let package = self.staging.path().join("package");
        let cli = self.provider.relative();
        if native(&self.destination.join(&cli)) {
            return Ok(());
        }
        if !native(&package.join(cli)) {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "no native executable"));
        }
        if self.destination.exists() {
            fs::rename(&self.destination, self.staging.path().join("incomplete"))?;
        }
        fs::rename(package, &self.destination)
    }
}

fn prefix(provider: Provider) -> String {
    format!(".install-{}-", provider.name())
}

pub(crate) fn busy(error: &io::Error) -> bool {
    // 32 and 33: Windows says that another program is using the file.
    error.kind() == io::ErrorKind::PermissionDenied || cfg!(windows) && matches!(error.raw_os_error(), Some(32 | 33))
}

/// Files of attempts that a crash or a locked file left behind. `archive` can be continued.
fn remove_leftovers(root: &Path, provider: Provider, archive: &Path) {
    let other = match provider { Provider::Codex => Provider::Claude, Provider::Claude => Provider::Codex };
    for path in fs::read_dir(root).into_iter().flatten().flatten().map(|entry| entry.path()) {
        let name = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
        if name.starts_with(".install-") && !name.starts_with(&prefix(other)) {
            let _ = fs::remove_dir_all(path);
        } else if name.starts_with(&format!(".download-{}-", provider.name())) && path != archive {
            let _ = fs::remove_file(path);
        }
    }
}

fn explain(provider: Provider, reason: &str) -> String {
    let name = provider.title();
    match reason {
        "network" => format!("The {name} download stopped because the connection was lost. Check your internet connection, then try again. Build continues where it stopped."),
        "server" => format!("The {name} download isn’t available right now. Try again in a few minutes."),
        "space" => format!("There isn’t enough free disk space to install {name}. Free up at least 1 GB, then try again."),
        "damaged" => format!("The {name} download was damaged, so Build removed it. Try again."),
        "denied" => format!("Build wasn’t allowed to save {name}. Check that your antivirus software allows Build, then try again."),
        "busy" => format!("Another program is still using the new {name} files, usually antivirus software checking them. Wait a minute, then try again. Build won’t download them again."),
        _ => format!("{name} couldn’t be installed. Try again."),
    }
}
fn reason(error: &io::Error) -> &'static str {
    match error.kind() {
        io::ErrorKind::StorageFull => "space",
        _ if busy(error) => "denied",
        _ => "",
    }
}

/// Use a program that is already on this computer if it works, or else install the pinned one.
pub(crate) async fn ensure<T, F>(provider: Provider, app: &tauri::AppHandle, base: &Path, attempt: &Attempt, check: impl Fn() -> F) -> Result<T, String>
where
    F: Future<Output = Result<T, String>>,
{
    let checked = || async {
        tokio::select! {
            result = check() => result,
            _ = attempt.stopped() => Err(String::new()),
        }
    };
    if !provider.is_managed(base) {
        // An update can still be downloading. Reuse the working program for sign-in.
        if provider.previous(base).is_some() {
            if let Ok(found) = checked().await { return Ok(found); }
        }
        for program in provider.installed() {
            if provider.choose(base, &program).is_err() { break; }
            if let Ok(found) = checked().await { return Ok(found); }
        }
        install(provider, app, base, |progress| attempt.report(progress), attempt.stopped()).await?;
    }
    checked().await
}

pub(crate) async fn install(
    provider: Provider, app: &tauri::AppHandle, base: &Path,
    report: impl Fn(Progress), stopped: impl Future<Output = ()>,
) -> Result<(), String> {
    tokio::pin!(stopped);
    let failed = |error: io::Error| explain(provider, reason(&error));
    let root = base.join("providers");
    fs::create_dir_all(&root).map_err(failed)?;
    // A second copy of Build must not write to the same files.
    let lock = fs::File::create(root.join(format!(".{}.lock", provider.name()))).map_err(failed)?;
    if lock.try_lock().is_err() {
        return Err(format!("Another copy of Build is installing {}. Wait until it finishes, then try again.", provider.title()));
    }
    if provider.is_managed(base) { return Ok(()); }
    let package = provider.package();
    let archive = root.join(format!(".download-{}-{}.tgz", provider.name(), package.version));
    remove_leftovers(&root, provider, &archive);
    let installation = Installation::new(provider, base).map_err(failed)?;

    let mut child = node()?
        .arg(script(app, "install-provider.mjs")?)
        .arg(json!({ "url": package.url, "integrity": package.integrity, "vendor": package.vendor, "archive": archive, "executable": provider.relative() }).to_string())
        .current_dir(installation.staging.path())
        // The helper stops when its input closes, also if Build crashes.
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .map_err(failed)?;
    let mut lines = BufReader::new(child.stdout.take().ok_or("Missing installer output.")?).lines();
    let read = async {
        while let Ok(Some(line)) = lines.next_line().await {
            let Ok(message) = serde_json::from_str::<Value>(&line) else { continue };
            match message["step"].as_str() {
                Some("downloading") => report(Progress {
                    step: Step::Downloading,
                    received: message["received"].as_u64().unwrap_or(0),
                    total: message["total"].as_u64().unwrap_or(0),
                    speed: message["speed"].as_u64().unwrap_or(0),
                    waiting: message["waiting"] == true,
                    link: None,
                }),
                Some("installing") => report(Step::Installing.into()),
                Some("done") => return Ok(()),
                _ => return Err(explain(provider, message["error"].as_str().unwrap_or(""))),
            }
        }
        Err(explain(provider, ""))
    };
    let result = tokio::select! {
        result = read => result,
        _ = &mut stopped => Err(String::new()),
    };
    finish(&mut child).await;
    result?;
    tokio::select! {
        result = installation.publish(BUSY_LIMIT, || report(Progress { waiting: true, ..Step::Installing.into() })) => result.map_err(|error| explain(provider, if busy(&error) { "busy" } else { reason(&error) }))?,
        _ = &mut stopped => return Err(String::new()),
    }
    let _ = fs::remove_file(archive);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::provider_runtime::tests::executable_fixture;

    fn publish(installation: &Installation, limit: Duration) -> io::Result<()> {
        tauri::async_runtime::block_on(installation.publish(limit, || {}))
    }

    #[test]
    fn an_incomplete_installation_is_hidden_cleaned_and_repairable() {
        let temp = tempfile::tempdir().unwrap();
        let provider = Provider::Codex;
        let pending = Installation::new(provider, temp.path()).unwrap();
        let stage = pending.staging.path().to_owned();
        assert!(publish(&pending, Duration::ZERO).is_err());
        assert!(!provider.is_managed(temp.path()));
        drop(pending);
        assert!(!stage.exists());

        let retry = Installation::new(provider, temp.path()).unwrap();
        fs::create_dir_all(&retry.destination).unwrap();
        fs::write(retry.destination.join("package.json"), b"{}").unwrap();
        executable_fixture(&retry.staging.path().join("package").join(provider.relative()));
        publish(&retry, Duration::ZERO).unwrap();
        assert!(provider.is_managed(temp.path()));
    }

    #[test]
    fn leftovers_of_other_attempts_are_removed() {
        let temp = tempfile::tempdir().unwrap();
        let keep = temp.path().join(".download-claude-2.0.0.tgz");
        for name in [".install-Ab12Cd", ".install-claude-x", ".install-codex-x", "codex-1-target"] {
            fs::create_dir_all(temp.path().join(name).join("package")).unwrap();
        }
        for name in [".download-claude-1.0.0.tgz", ".download-claude-2.0.0.tgz", ".download-codex-1.0.0.tgz"] {
            fs::write(temp.path().join(name), b"").unwrap();
        }
        remove_leftovers(temp.path(), Provider::Claude, &keep);
        let mut left: Vec<_> = fs::read_dir(temp.path()).unwrap().flatten().map(|e| e.file_name().into_string().unwrap()).collect();
        left.sort();
        assert_eq!(left, [".download-claude-2.0.0.tgz", ".download-codex-1.0.0.tgz", ".install-codex-x", "codex-1-target"]);
    }

    // A program that reads a new file blocks Windows from moving its folder. Elsewhere, a
    // folder without write access gives the same error.
    #[test]
    fn publishing_waits_until_the_files_are_free() {
        let temp = tempfile::tempdir().unwrap();
        let provider = Provider::Claude;
        let installation = Installation::new(provider, temp.path()).unwrap();
        let package = installation.staging.path().join("package");
        executable_fixture(&package.join(provider.relative()));
        #[cfg(windows)]
        let reader = fs::File::open(package.join(provider.relative())).unwrap();
        #[cfg(unix)]
        let set = {
            use std::os::unix::fs::PermissionsExt;
            let folder = installation.staging.path().to_owned();
            move |mode| fs::set_permissions(&folder, fs::Permissions::from_mode(mode)).unwrap()
        };
        #[cfg(unix)]
        set(0o500);
        assert!(busy(&publish(&installation, Duration::ZERO).unwrap_err()));
        std::thread::scope(|threads| {
            threads.spawn(move || {
                std::thread::sleep(Duration::from_millis(400));
                #[cfg(windows)]
                drop(reader);
                #[cfg(unix)]
                set(0o700);
            });
            publish(&installation, Duration::from_secs(10)).unwrap();
        });
        assert!(provider.is_managed(temp.path()));
    }
}
