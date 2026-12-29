// Resolve before changing cwd or starting detached workers. Never source shell profiles.
use std::{
    collections::HashSet,
    env, fs,
    io::Read,
    path::{Path, PathBuf},
    time::Duration,
};
use tauri::{Emitter, Manager};
use tokio::process::Command;

/// How long Build trusts what it knows. Signing in or out in Build counts at once.
pub(crate) const ACCOUNT_FRESH: Duration = Duration::from_secs(5 * 60);
pub(crate) const MODELS_FRESH: Duration = Duration::from_secs(30 * 60);

#[derive(Clone, Copy)]
pub(crate) enum Provider {
    Codex,
    Claude,
}

/// The pinned official package for this computer.
pub(crate) struct Package {
    pub version: String,
    pub url: String,
    pub integrity: String,
    /// The SHA-256 that the vendor itself publishes, of the archive or of the program in it.
    pub vendor: serde_json::Value,
}

// Match a chat worker to the selected program without exposing its path to the UI.
pub(crate) fn runtime_id(program: &std::ffi::OsStr) -> String {
    use std::hash::{DefaultHasher, Hash, Hasher};
    let mut id = DefaultHasher::new();
    program.hash(&mut id);
    id.finish().to_string()
}

/// Stable releases in the provider manifest and the two official --version formats.
pub(crate) fn release(text: &str) -> Option<[u32; 3]> {
    let number = text.trim().strip_prefix("codex-cli ").unwrap_or(text.trim()).split_whitespace().next()?;
    let mut parts = number.trim_start_matches('v').split('.');
    let value = [parts.next()?.parse().ok()?, parts.next()?.parse().ok()?, parts.next()?.parse().ok()?];
    parts.next().is_none().then_some(value)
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

// WinGet may only link to a program with a script, which cannot be started directly.
#[cfg(windows)]
const WINGET_CLAUDE: &str = "Microsoft/WinGet/Packages/Anthropic.ClaudeCode_Microsoft.Winget.Source_8wekyb3d8bbwe";

/// pnpm keeps the packages of `pnpm add -g` in `global/<version>`, newer ones one folder deeper.
fn pnpm_globals(home: &Path) -> Vec<PathBuf> {
    let mut roots = vec![home.join(".local/share/pnpm"), home.join("Library/pnpm")];
    for (var, suffix) in [("PNPM_HOME", ""), ("LOCALAPPDATA", "pnpm")] {
        roots.extend(env::var_os(var).map(|root| PathBuf::from(root).join(suffix)));
    }
    let folders = |root: PathBuf| fs::read_dir(root).into_iter().flatten().flatten().map(|entry| entry.path());
    let versions: Vec<_> = roots.into_iter().flat_map(|root| folders(root.join("global"))).collect();
    let deeper: Vec<_> = versions.iter().cloned().flat_map(folders).collect();
    versions.into_iter().chain(deeper).filter(|dir| dir.join("node_modules").is_dir()).collect()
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
            // The official Codex installer.
            ("LOCALAPPDATA", "Programs/OpenAI/Codex/bin"),
            ("LOCALAPPDATA", "Microsoft/WinGet/Links"),
            ("LOCALAPPDATA", WINGET_CLAUDE),
            ("ProgramFiles", "WinGet/Links"),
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

pub(crate) fn native(path: &Path) -> bool {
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
    let mut cmd = crate::background::command(path);
    cmd.env_remove("NODE_OPTIONS").env_remove("NODE_PATH");
    // A hardened, re-signed macOS sidecar has no JIT entitlement.
    #[cfg(target_os = "macos")]
    cmd.arg("--jitless");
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

/// This computer in the names of npm packages.
fn platform() -> (&'static str, &'static str) {
    let os = match env::consts::OS {
        "macos" => "darwin",
        "windows" => "win32",
        os => os,
    };
    (os, if cfg!(target_arch = "aarch64") { "arm64" } else { "x64" })
}

impl Provider {
    pub fn name(self) -> &'static str {
        match self {
            Self::Codex => "codex",
            Self::Claude => "claude",
        }
    }
    pub fn title(self) -> &'static str {
        match self {
            Self::Codex => "Codex",
            Self::Claude => "Claude Code",
        }
    }
    /// Every window shows the same account, so all of them look again.
    pub fn account_changed(self, app: &tauri::AppHandle) {
        let _ = app.emit("provider-account-changed", self.name());
    }
    pub fn package(self) -> Package {
        #[cfg(feature = "e2e")]
        if let Some(package) = crate::e2e::package(self.name()) {
            return package;
        }
        let manifest: serde_json::Value =
            serde_json::from_str(include_str!("../../scripts/agents/providers.json")).unwrap();
        let provider = &manifest[self.name()];
        let (os, arch) = platform();
        let platform = format!("{os}-{arch}");
        let text = |value: &serde_json::Value| value.as_str().unwrap().to_owned();
        Package {
            version: text(&provider["version"]),
            url: text(&provider["packages"][&platform]["url"]),
            integrity: text(&provider["packages"][&platform]["integrity"]),
            vendor: provider["packages"][&platform]["vendor"].clone(),
        }
    }
    fn file(self) -> String {
        format!("{}{}", self.name(), env::consts::EXE_SUFFIX)
    }
    pub fn relative(self) -> PathBuf {
        match self {
            Self::Claude => self.file().into(),
            Self::Codex => Path::new("vendor")
                .join(env!("OMB_TARGET").replace("linux-gnu", "linux-musl"))
                .join("bin")
                .join(self.file()),
        }
    }
    pub fn managed(self, base: &Path) -> PathBuf {
        base.join("providers").join(format!(
            "{}-{}-{}",
            self.name(),
            self.package().version,
            env!("OMB_TARGET")
        ))
    }
    /// Whether Build installed this version itself.
    pub fn is_managed(self, base: &Path) -> bool {
        native(&self.managed(base).join(self.relative()))
    }
    /// A complete previous installation stays usable during download and on failure.
    pub fn previous(self, base: &Path) -> Option<([u32; 3], PathBuf)> {
        let prefix = format!("{}-", self.name());
        let suffix = format!("-{}", env!("OMB_TARGET"));
        let relative = self.relative();
        fs::read_dir(base.join("providers")).ok()?.flatten().filter_map(|entry| {
            let name = entry.file_name();
            let number = name.to_str()?.strip_prefix(&prefix)?.strip_suffix(&suffix)?;
            if !number.bytes().all(|b| b.is_ascii_digit() || b == b'.') { return None; }
            let version = release(number)?;
            let program = entry.path().join(&relative);
            (entry.file_type().ok()?.is_dir() && native(&program)).then_some((version, program))
        }).max_by_key(|(version, _)| *version)
    }

    pub fn chosen(self, base: &Path) -> Option<PathBuf> {
        fs::read_to_string(self.choice(base)).ok().map(PathBuf::from).filter(|path| native(path))
    }

    /// This provider's program in a folder with programs or npm packages.
    fn within(self, dir: &Path) -> Option<PathBuf> {
        let direct = dir.join(self.file());
        if native(&direct) {
            return Some(direct);
        }
        // npm and pnpm hide the native program behind a script.
        let modules = dir.join("node_modules");
        let (os, arch) = platform();
        let (package, program) = match self {
            Self::Claude => (modules.join("@anthropic-ai/claude-code"), Path::new("bin/claude.exe").to_owned()),
            Self::Codex => {
                // On macOS and Linux, npm links to the script inside the package.
                let linked = direct.canonicalize().ok().filter(|script| script.ends_with("codex/bin/codex.js"));
                let package = linked.as_deref().and_then(|script| script.parent()?.parent());
                (package.map_or_else(|| modules.join("@openai/codex"), Path::to_owned), self.relative())
            }
        };
        let native_package = match self {
            Self::Claude => format!("@anthropic-ai/claude-code-{os}-{arch}"),
            Self::Codex => format!("@openai/codex-{os}-{arch}"),
        };
        // pnpm links to its store, where the native package lies next to the main one.
        let stored = dunce::canonicalize(&package).ok();
        [
            Some(package.join("node_modules").join(&native_package)),
            Some(modules.join(&native_package)),
            stored.as_deref().and_then(|package| Some(package.parent()?.parent()?.join(&native_package))),
        ]
        .into_iter()
        .flatten()
        .map(|root| root.join(self.relative()))
        .chain([package.join(program)])
        .find(|program| native(program))
    }
    /// The programs already on this computer, the likeliest first.
    fn found(self, dirs: Vec<PathBuf>) -> impl Iterator<Item = PathBuf> {
        let mut seen = HashSet::new();
        dirs.into_iter()
            .filter_map(move |dir| self.within(&dir))
            // Windows gets one kind of separator.
            .map(|path| path.components().collect::<PathBuf>())
            .filter(move |path| seen.insert(dunce::canonicalize(path).unwrap_or_else(|_| path.clone())))
    }
    pub fn installed(self) -> Vec<PathBuf> {
        let Some(home) = env::home_dir() else { return Vec::new() };
        self.found(directories(&home).into_iter().chain(pnpm_globals(&home)).collect()).collect()
    }
    fn choice(self, base: &Path) -> PathBuf {
        base.join("providers").join(format!(".{}.path", self.name()))
    }
    /// Remember which program works. The first one found may be too old.
    pub fn choose(self, base: &Path, program: &Path) -> std::io::Result<()> {
        let choice = self.choice(base);
        fs::create_dir_all(choice.parent().unwrap())?;
        fs::write(choice, program.to_str().ok_or(std::io::ErrorKind::InvalidFilename)?)
    }
    fn find(self, base: &Path, dirs: impl FnOnce() -> Vec<PathBuf>) -> Option<PathBuf> {
        let managed = self.managed(base).join(self.relative());
        Some(managed)
            .filter(|path| native(path))
            .or_else(|| self.chosen(base))
            .or_else(|| self.previous(base).map(|(_, path)| path))
            .or_else(|| self.found(dirs()).next())
    }
    pub fn executable(self, base: &Path) -> Option<PathBuf> {
        let home = env::home_dir()?;
        self.find(base, || directories(&home).into_iter().chain(pnpm_globals(&home)).collect())
    }
    pub fn command(self, base: &Path) -> Result<Command, String> {
        let path = self.executable(base).ok_or_else(|| {
            format!("Connect {} in Profile to install the provider.", self.title())
        })?;
        let mut cmd = crate::background::command(&path);
        let bin = path.parent().unwrap();
        let mut paths = vec![bin.to_owned()];
        if let Some(root) = bin.parent() {
            let tools = root.join("codex-path");
            if tools.is_dir() {
                paths.push(tools);
            }
        }
        paths.extend(directories(&env::home_dir().ok_or("User home unavailable.")?));
        cmd.env("PATH", env::join_paths(paths).map_err(|e| e.to_string())?);
        Ok(cmd)
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    pub(crate) fn executable_fixture(path: &Path) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::hard_link(env::current_exe().unwrap(), path)
            .or_else(|_| fs::copy(env::current_exe().unwrap(), path).map(|_| ()))
            .unwrap();
    }

    #[test]
    fn compare_stable_program_versions_numerically() {
        assert_eq!(release("codex-cli 0.172.0\n"), Some([0, 172, 0]));
        assert_eq!(release("2.1.358 (Claude Code)"), Some([2, 1, 358]));
        assert!(release("2.1.99") < release("2.1.100"));
        assert_eq!(release("2.1.358-rc.1"), None);
        assert_eq!(release("v2.1"), None);
    }

    #[test]
    fn only_complete_installations_for_this_platform_are_eligible() {
        let temp = tempfile::tempdir().unwrap();
        let base = temp.path();
        for provider in [Provider::Claude, Provider::Codex] {
            let path = |version: &str, target: &str| base.join("providers")
                .join(format!("{}-{version}-{target}", provider.name())).join(provider.relative());
            let target = env!("OMB_TARGET");
            executable_fixture(&path("9.0.0", "foreign"));
            executable_fixture(&path("0.1.2", target));
            executable_fixture(&path("0.1.10", target));
            fs::create_dir_all(path("10.0.0", target).parent().unwrap()).unwrap();
            assert_eq!(provider.previous(base), Some(([0, 1, 10], path("0.1.10", target))));
            assert_eq!(provider.find(base, Vec::new), Some(path("0.1.10", target)));
        }
    }

    #[test]
    fn this_platform_has_a_pinned_package() {
        for provider in [Provider::Codex, Provider::Claude] {
            let package = provider.package();
            assert!(package.url.starts_with("https://registry.npmjs.org/"));
            assert!(package.url.contains(&package.version));
            assert!(package.integrity.starts_with("sha512-"));
            let vendor = package.vendor["archive"].as_str().or(package.vendor["program"].as_str());
            assert!(vendor.is_some_and(|sum| sum.len() == 64 && sum.bytes().all(|c| c.is_ascii_hexdigit())));
        }
    }

    #[test]
    fn clean_home_then_managed_install_with_spaces() {
        let temp = tempfile::tempdir().unwrap();
        let base = temp.path().join("Application Support");
        for provider in [Provider::Codex, Provider::Claude] {
            assert!(provider.find(&base, Vec::new).is_none());
            let cli = provider.managed(&base).join(provider.relative());
            executable_fixture(&cli);
            assert_eq!(provider.find(&base, Vec::new), Some(cli));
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
            Provider::Claude.find(temp.path(), || dirs),
            Some(root.join("v22.12.0/bin").join(Provider::Claude.file()))
        );
    }

    #[test]
    fn a_working_program_is_remembered_until_it_disappears() {
        let temp = tempfile::tempdir().unwrap();
        let folders: Vec<_> = ["old", "new"].map(|name| temp.path().join(name)).into();
        for folder in &folders { executable_fixture(&folder.join(Provider::Claude.file())); }
        let find = || Provider::Claude.find(temp.path(), || folders.clone());
        assert_eq!(find(), Some(folders[0].join(Provider::Claude.file())));
        let working = folders[1].join(Provider::Claude.file());
        Provider::Claude.choose(temp.path(), &working).unwrap();
        assert_eq!(find(), Some(working.clone()));
        assert!(Provider::Codex.find(temp.path(), Vec::new).is_none());
        fs::remove_file(working).unwrap();
        assert_eq!(find(), Some(folders[0].join(Provider::Claude.file())));
    }

    // The folders that pnpm 10 (global/5) and 11 (global/v11/<id>) make. The package is a
    // link to pnpm's store. Its own program is a script, because pnpm skips install scripts.
    #[cfg(unix)]
    #[test]
    fn pnpm_programs_are_found_next_to_their_package_in_the_store() {
        let temp = tempfile::tempdir().unwrap();
        let (os, arch) = platform();
        for (global, provider, package) in [
            ("5", Provider::Claude, "@anthropic-ai/claude-code"),
            ("v11/6c5a-1a2b", Provider::Codex, "@openai/codex"),
        ] {
            let modules = temp.path().join(".local/share/pnpm/global").join(global).join("node_modules");
            let store = temp.path().join("store").join(provider.name()).join("node_modules");
            fs::create_dir_all(store.join(package).join("bin")).unwrap();
            fs::write(store.join(package).join("bin/claude.exe"), b"echo not native").unwrap();
            let exe = store.join(format!("{package}-{os}-{arch}")).join(provider.relative());
            executable_fixture(&exe);
            let link = modules.join(package);
            fs::create_dir_all(link.parent().unwrap()).unwrap();
            std::os::unix::fs::symlink(store.join(package), link).unwrap();
            let found = provider.found(pnpm_globals(temp.path())).next().unwrap();
            assert_eq!(found.canonicalize().unwrap(), exe.canonicalize().unwrap());
        }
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
                .find(temp.path(), || vec![bin])
                .unwrap()
                .canonicalize()
                .unwrap(),
            exe.canonicalize().unwrap()
        );
    }
}
