// Resolve before changing cwd or starting detached workers. Never source shell profiles.
use std::{
    env, fs,
    io::Read,
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};
use tauri::Manager;
use tokio::process::Command;

#[derive(Clone, Copy)]
pub(crate) enum Provider {
    Codex,
    Claude,
}

// Keep the staging directory alive exactly as long as the installer. Cancellation
// and failed downloads must not leave a partial CLI visible to the next launch.
pub(crate) struct Installation {
    staging: tempfile::TempDir,
    destination: PathBuf,
    provider: Provider,
}

impl Installation {
    fn new(provider: Provider, base: &Path) -> Result<Self, String> {
        let destination = provider.managed(base);
        let parent = destination.parent().unwrap();
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        let staging = tempfile::Builder::new()
            .prefix(".install-")
            .tempdir_in(parent)
            .map_err(|e| e.to_string())?;
        Ok(Self {
            staging,
            destination,
            provider,
        })
    }

    pub fn publish(&self) -> Result<(), String> {
        let package = self.staging.path().join("package");
        let cli = self.provider.relative();
        if !native(&package.join(&cli)) {
            return Err("Provider download did not contain a native executable.".into());
        }
        if native(&self.destination.join(cli)) {
            return Ok(()); // Another Build instance already finished installing.
        }
        if self.destination.exists() {
            fs::rename(&self.destination, self.staging.path().join("incomplete"))
                .map_err(|e| format!("Unable to replace incomplete provider installation: {e}"))?;
        }
        fs::rename(package, &self.destination)
            .map_err(|e| format!("Unable to finish provider installation: {e}"))
    }
}

fn version(path: &Path) -> Vec<u32> {
    path.file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .trim_start_matches('v')
        .split('.')
        .filter_map(|s| s.parse().ok())
        .collect()
}

fn versions(dirs: &mut Vec<PathBuf>, root: PathBuf, suffix: &str) {
    if let Ok(entries) = fs::read_dir(root) {
        let mut paths: Vec<_> = entries.flatten().map(|e| e.path()).collect();
        paths.sort_by_cached_key(|p| std::cmp::Reverse(version(p)));
        dirs.extend(paths.into_iter().map(|p| p.join(suffix)));
    }
}

fn directories(home: &Path) -> Vec<PathBuf> {
    let mut dirs: Vec<_> = env::split_paths(&env::var_os("PATH").unwrap_or_default())
        .filter(|p| p.is_absolute() && !p.ends_with("node_modules/.bin"))
        .collect();
    for path in [
        ".local/bin",
        ".npm-global/bin",
        ".volta/bin",
        ".bun/bin",
        ".local/share/pnpm",
        "Library/pnpm",
        ".codex/bin",
    ] {
        dirs.push(home.join(path));
    }
    #[cfg(unix)]
    dirs.extend(
        [
            "/opt/homebrew/bin",
            "/usr/local/bin",
            "/usr/bin",
            "/bin",
            "/snap/bin",
        ]
        .map(PathBuf::from),
    );
    #[cfg(windows)]
    {
        for (var, suffix) in [
            ("APPDATA", "npm"),
            ("LOCALAPPDATA", "pnpm"),
            ("LOCALAPPDATA", "Microsoft/WinGet/Links"),
            ("ProgramFiles", "nodejs"),
            ("NVM_SYMLINK", ""),
        ] {
            if let Some(root) = env::var_os(var) {
                dirs.push(PathBuf::from(root).join(suffix));
            }
        }
        dirs.push(home.join("scoop/shims"));
        if let Some(root) = env::var_os("NVM_HOME") {
            versions(&mut dirs, root.into(), "");
        }
    }
    let nvm = env::var_os("NVM_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| home.join(".nvm"));
    versions(&mut dirs, nvm.join("versions/node"), "bin");
    for root in [".local/share/fnm", "Library/Application Support/fnm"] {
        versions(
            &mut dirs,
            home.join(root).join("node-versions"),
            if cfg!(windows) {
                "installation"
            } else {
                "installation/bin"
            },
        );
    }
    for root in [".asdf/installs/nodejs", ".local/share/mise/installs/node"] {
        versions(&mut dirs, home.join(root), "bin");
    }
    dirs.retain(|p| p.is_absolute());
    dirs
}

fn native(path: &Path) -> bool {
    let Ok(meta) = fs::metadata(path) else {
        return false;
    };
    if !meta.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if meta.permissions().mode() & 0o111 == 0 {
            return false;
        }
    }
    let mut magic = [0; 4];
    if fs::File::open(path)
        .and_then(|mut file| file.read_exact(&mut magic))
        .is_err()
    {
        return false;
    }
    if cfg!(windows) {
        magic[..2] == *b"MZ"
    } else if cfg!(target_os = "macos") {
        matches!(
            magic,
            [0xcf, 0xfa, 0xed, 0xfe]
                | [0xfe, 0xed, 0xfa, 0xcf]
                | [0xca, 0xfe, 0xba, 0xbe | 0xbf]
                | [0xbe, 0xba, 0xfe, 0xca]
        )
    } else {
        magic == *b"\x7fELF"
    }
}

pub(crate) fn node() -> Result<Command, String> {
    let path = env::current_exe()
        .map_err(|e| e.to_string())?
        .with_file_name(format!("build-node{}", env::consts::EXE_SUFFIX));
    let path = if cfg!(debug_assertions) && !path.is_file() {
        Path::new(env!("CARGO_MANIFEST_DIR")).join(format!(
            "binaries/build-node-{}{}",
            env!("OMB_TARGET"),
            env::consts::EXE_SUFFIX
        ))
    } else {
        path
    };
    if !native(&path) {
        return Err("Build’s bundled Node runtime is missing or invalid. Reinstall Build.".into());
    }
    let mut cmd = Command::new(path);
    cmd.env_remove("NODE_OPTIONS").env_remove("NODE_PATH");
    // A hardened, re-signed macOS sidecar has no JIT entitlement.
    #[cfg(target_os = "macos")]
    cmd.arg("--jitless");
    #[cfg(windows)]
    cmd.creation_flags(0x08000000);
    Ok(cmd)
}

pub(crate) fn script(app: &tauri::AppHandle, name: &str) -> Result<PathBuf, String> {
    let root = if cfg!(debug_assertions) {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
    } else {
        app.path().resource_dir().map_err(|e| e.to_string())?
    };
    let file = root.join("agents").join(name);
    if !file.is_file() {
        return Err(format!("Missing Build component {name}. Reinstall Build."));
    }
    Ok(file)
}

impl Provider {
    fn name(self) -> &'static str {
        match self {
            Self::Codex => "codex",
            Self::Claude => "claude",
        }
    }
    fn file(self) -> String {
        format!("{}{}", self.name(), env::consts::EXE_SUFFIX)
    }
    fn relative(self) -> PathBuf {
        match self {
            Self::Claude => self.file().into(),
            Self::Codex => Path::new("vendor")
                .join(env!("OMB_TARGET").replace("linux-gnu", "linux-musl"))
                .join("bin")
                .join(self.file()),
        }
    }
    fn managed(self, base: &Path) -> PathBuf {
        let manifest: serde_json::Value =
            serde_json::from_str(include_str!("../../scripts/agents/providers.json")).unwrap();
        let version = manifest[self.name()]["version"].as_str().unwrap();
        base.join("providers")
            .join(format!("{}-{version}-{}", self.name(), env!("OMB_TARGET")))
    }
    fn find(self, base: &Path, dirs: &[PathBuf]) -> Option<PathBuf> {
        let managed = self.managed(base).join(self.relative());
        if native(&managed) {
            return Some(managed);
        }
        for dir in dirs {
            let path = dir.join(self.file());
            if native(&path) {
                return Some(path);
            }
            // npm installs native binaries behind JS symlinks or Windows .cmd shims.
            let modules = dir.join("node_modules");
            match self {
                Self::Claude => {
                    let exe = modules.join("@anthropic-ai/claude-code/bin/claude.exe");
                    if native(&exe) {
                        return Some(exe);
                    }
                }
                Self::Codex => {
                    let package = if cfg!(windows) {
                        modules.join("@openai/codex")
                    } else {
                        let Ok(real) = path.canonicalize() else {
                            continue;
                        };
                        if !real.ends_with("codex/bin/codex.js") {
                            continue;
                        }
                        real.parent()?.parent()?.to_owned()
                    };
                    let os = if cfg!(windows) {
                        "win32"
                    } else if cfg!(target_os = "macos") {
                        "darwin"
                    } else {
                        "linux"
                    };
                    let arch = if cfg!(target_arch = "aarch64") {
                        "arm64"
                    } else {
                        "x64"
                    };
                    let platform = format!("@openai/codex-{os}-{arch}");
                    for root in [
                        package.join("node_modules").join(&platform),
                        modules.join(&platform),
                        package,
                    ] {
                        let exe = root.join(self.relative());
                        if native(&exe) {
                            return Some(exe);
                        }
                    }
                }
            }
        }
        None
    }
    pub fn executable(self, base: &Path) -> Option<PathBuf> {
        self.find(base, &directories(&env::home_dir()?))
    }
    pub fn command(self, base: &Path) -> Result<Command, String> {
        let dirs = directories(&env::home_dir().ok_or("User home unavailable.")?);
        let path = self.find(base, &dirs).ok_or_else(|| {
            format!(
                "Connect {} in Profile to install the provider.",
                self.name()
            )
        })?;
        let mut cmd = Command::new(&path);
        let bin = path.parent().unwrap();
        let mut paths = vec![bin.to_owned()];
        if let Some(root) = bin.parent() {
            let tools = root.join("codex-path");
            if tools.is_dir() {
                paths.push(tools);
            }
        }
        paths.extend(dirs);
        cmd.env("PATH", env::join_paths(paths).map_err(|e| e.to_string())?);
        #[cfg(windows)]
        cmd.creation_flags(0x08000000);
        Ok(cmd)
    }
    pub fn installer(
        self,
        app: &tauri::AppHandle,
        base: &Path,
    ) -> Result<(Command, Installation), String> {
        let install = Installation::new(self, base)?;
        let mut cmd = node()?;
        cmd.arg(script(app, "install-provider.mjs")?)
            .arg(self.name())
            .arg(self.relative())
            .current_dir(install.staging.path())
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .kill_on_drop(true);
        Ok((cmd, install))
    }
    pub async fn ensure(self, app: &tauri::AppHandle, base: &Path) -> Result<(), String> {
        if self.executable(base).is_some() {
            return Ok(());
        }
        let (mut command, install) = self.installer(app, base)?;
        let result = tokio::time::timeout(Duration::from_secs(330), command.status())
            .await
            .map_err(|_| "Provider installation timed out. Retry Connect.")?
            .map_err(|e| format!("Could not start the provider installer: {e}"))?;
        if !result.success() {
            return Err("Unable to install the verified provider package. Check network access and free disk space, then retry Connect.".into());
        }
        install.publish()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn executable_fixture(path: &Path) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::hard_link(env::current_exe().unwrap(), path)
            .or_else(|_| fs::copy(env::current_exe().unwrap(), path).map(|_| ()))
            .unwrap();
    }

    #[test]
    fn incomplete_install_is_hidden_cleaned_and_repairable() {
        let temp = tempfile::tempdir().unwrap();
        let provider = Provider::Codex;
        let pending = Installation::new(provider, temp.path()).unwrap();
        let stage = pending.staging.path().to_owned();
        fs::write(stage.join("provider.tgz"), b"partial").unwrap();
        assert!(pending.publish().is_err());
        assert!(provider.find(temp.path(), &[]).is_none());
        drop(pending);
        assert!(!stage.exists());

        let retry = Installation::new(provider, temp.path()).unwrap();
        fs::create_dir_all(&retry.destination).unwrap();
        fs::write(retry.destination.join("package.json"), b"{}").unwrap();
        executable_fixture(
            &retry
                .staging
                .path()
                .join("package")
                .join(provider.relative()),
        );
        retry.publish().unwrap();
        assert_eq!(
            provider.find(temp.path(), &[]),
            Some(retry.destination.join(provider.relative()))
        );
    }

    #[test]
    fn clean_home_then_managed_install_with_spaces() {
        let temp = tempfile::tempdir().unwrap();
        let base = temp.path().join("Application Support");
        for provider in [Provider::Codex, Provider::Claude] {
            assert!(provider.find(&base, &[]).is_none());
            let cli = provider.managed(&base).join(provider.relative());
            executable_fixture(&cli);
            assert_eq!(provider.find(&base, &[]), Some(cli));
        }
    }

    #[test]
    fn versions_prefer_newest_native_cli_and_skip_broken_wrappers() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join(".nvm/versions/node");
        let mut dirs = vec![];
        for v in ["v9.10.0", "v22.2.0", "v22.12.0"] {
            executable_fixture(&root.join(v).join("bin").join(Provider::Claude.file()));
        }
        let broken = root.join("v24.0.0/bin");
        fs::create_dir_all(&broken).unwrap();
        fs::write(broken.join(Provider::Claude.file()), b"#!/usr/bin/env node").unwrap();
        versions(&mut dirs, root.clone(), "bin");
        assert_eq!(
            Provider::Claude.find(temp.path(), &dirs),
            Some(root.join("v22.12.0/bin").join(Provider::Claude.file()))
        );
    }

    #[cfg(unix)]
    #[test]
    fn npm_codex_resolves_the_native_binary_without_a_node_path() {
        let temp = tempfile::tempdir().unwrap();
        let bin = temp.path().join("bin");
        let package = temp.path().join("lib/node_modules/@openai/codex");
        fs::create_dir_all(&bin).unwrap();
        fs::create_dir_all(package.join("bin")).unwrap();
        fs::write(package.join("bin/codex.js"), b"#!/usr/bin/env node").unwrap();
        std::os::unix::fs::symlink(
            "../lib/node_modules/@openai/codex/bin/codex.js",
            bin.join("codex"),
        )
        .unwrap();
        let exe = package.join(Provider::Codex.relative());
        executable_fixture(&exe);
        assert_eq!(
            Provider::Codex
                .find(temp.path(), &[bin])
                .unwrap()
                .canonicalize()
                .unwrap(),
            exe.canonicalize().unwrap()
        );
    }
}
