mod config;

use crate::workspace::Workspace;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};
use tauri::Manager;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    process::Command,
    sync::Semaphore,
};

const MAX_CONTENT: usize = 5 * 1024 * 1024;
static FORMATTING: Semaphore = Semaphore::const_new(1);

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Plugin {
    id: String,
    package: String,
    version: String,
    sha256: String,
    config_key: String,
    extensions: Vec<String>,
    file_names: Vec<String>,
    dependencies: Vec<String>,
}
impl Plugin {
    fn references(&self) -> Vec<String> {
        let slug = match self.id.as_str() {
            "gofumpt" => "jakebailey/gofumpt",
            "malva" => "g-plane/malva",
            "markup" => "g-plane/markup_fmt",
            "yaml" => "g-plane/pretty_yaml",
            "graphql" => "g-plane/pretty_graphql",
            "xml" => "bartlomieju/lax-markup",
            id => id,
        };
        let references = [
            format!("npm:{}@{}", self.package, self.version),
            format!("npm:{}@{}/plugin.wasm", self.package, self.version),
            format!("https://plugins.dprint.dev/{slug}-{}.wasm", self.version),
        ];
        references
            .iter()
            .flat_map(|s| [s.clone(), format!("{s}@{}", self.sha256)])
            .collect()
    }
}
#[derive(Deserialize)]
struct Manifest {
    plugins: Vec<Plugin>,
}
fn manifest() -> Result<Manifest, String> {
    serde_json::from_str(include_str!("../../formatting/manifest.json")).map_err(|e| e.to_string())
}
fn plugin_for<'a>(manifest: &'a Manifest, path: &str) -> Result<&'a Plugin, String> {
    let path = Path::new(path);
    let name = path.file_name().and_then(|s| s.to_str()).unwrap_or("");
    let extension = path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_lowercase();
    manifest
        .plugins
        .iter()
        .find(|p| {
            p.extensions.contains(&extension)
                || p.file_names.iter().any(|n| n.eq_ignore_ascii_case(name))
                || (p.id == "dockerfile" && name.to_lowercase().starts_with("dockerfile."))
        })
        .ok_or_else(|| {
            if extension == "rs" {
                "Rust formatting is not included in this WASM-only implementation.".into()
            } else {
                format!(
                    "Format Document does not support {} yet.",
                    if extension.is_empty() {
                        name
                    } else {
                        &extension
                    }
                )
            }
        })
}

fn resources(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    #[cfg(debug_assertions)]
    {
        let _ = app;
        Ok(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("formatting"))
    }
    #[cfg(not(debug_assertions))]
    {
        app.path()
            .resource_dir()
            .map(|p| p.join("formatting"))
            .map_err(|e| e.to_string())
    }
}
fn binary() -> Result<PathBuf, String> {
    #[cfg(debug_assertions)]
    {
        Ok(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(format!(
            "binaries/dprint-{}{}",
            env!("OMB_TARGET"),
            std::env::consts::EXE_SUFFIX
        )))
    }
    #[cfg(not(debug_assertions))]
    {
        std::env::current_exe()
            .map_err(|e| e.to_string())
            .and_then(|p| {
                p.parent()
                    .map(|p| p.join(format!("dprint{}", std::env::consts::EXE_SUFFIX)))
                    .ok_or("Cannot locate bundled dprint.".into())
            })
    }
}
fn verify_plugins(manifest: &Manifest, ids: &[String], resources: &Path) -> Result<(), String> {
    for id in ids {
        let p = manifest
            .plugins
            .iter()
            .find(|p| p.id == *id)
            .ok_or("Unknown bundled plugin.")?;
        let path = resources.join(format!("plugins/{id}.wasm"));
        let bytes = std::fs::read(path).map_err(|_| format!("Bundled {id} formatter is missing. Reinstall OMB or run pnpm formatters:prepare in a development checkout."))?;
        if !bytes.starts_with(b"\0asm")
            || Sha256::digest(&bytes)
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect::<String>()
                != p.sha256
        {
            return Err(format!("Bundled {id} formatter failed its checksum check."));
        }
    }
    Ok(())
}

async fn run(
    binary: &Path,
    base: &Path,
    cache: &Path,
    config: &serde_json::Value,
    path: &Path,
    content: &str,
) -> Result<String, String> {
    // This temporary configuration lives outside the project and contains no remote references.
    let temporary = tempfile::tempdir_in(cache).map_err(|e| e.to_string())?;
    let config_path = temporary.path().join("dprint.json");
    let mut local_config = config.clone();
    let includes = local_config.as_object_mut().unwrap().remove("includes");
    let excludes = local_config.as_object_mut().unwrap().remove("excludes");
    std::fs::write(
        &config_path,
        serde_json::to_vec(&local_config).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    let mut command = Command::new(binary);
    command
        .current_dir(base)
        .env_clear()
        .env("DPRINT_CACHE_DIR", cache.join("compiled"))
        .env("DPRINT_CONFIG_DIR", temporary.path())
        .env("DPRINT_CONFIG_DISCOVERY", "false")
        .env("DPRINT_AUTO_INSTALL", "0")
        .env("DPRINT_ALLOWED_HOSTS", "")
        .env("DPRINT_TLS_CA_STORE", "mozilla")
        .env("DPRINT_NODE_MODULES_CACHE", "0")
        .env("DPRINT_MAX_THREADS", "2")
        .env("NO_COLOR", "1")
        .args([
            "fmt",
            "--config-discovery=false",
            "--no-gitignore",
            "--incremental=false",
            "--log-level",
            "warn",
            "--config",
        ])
        .arg(&config_path)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    for (flag, patterns) in [
        ("--includes-override", includes),
        ("--excludes-override", excludes),
    ] {
        if let Some(patterns) = patterns {
            command.arg(flag).args(
                patterns
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|p| p.as_str().unwrap()),
            );
        }
    }
    command.arg("--stdin").arg(path);
    #[cfg(windows)]
    {
        if let Some(root) = std::env::var_os("SystemRoot") {
            command.env("SystemRoot", root);
        }
        command.creation_flags(0x08000000);
    }
    let mut child = command
        .spawn()
        .map_err(|e| format!("Cannot start bundled dprint: {e}"))?;
    let mut stdin = child.stdin.take().ok_or("Cannot open formatter input.")?;
    let stdout = child.stdout.take().ok_or("Cannot open formatter output.")?;
    let stderr = child
        .stderr
        .take()
        .ok_or("Cannot open formatter diagnostics.")?;
    let work = async {
        let write = async move {
            stdin.write_all(content.as_bytes()).await?;
            stdin.shutdown().await
        };
        let output = async {
            let mut bytes = Vec::new();
            stdout
                .take((MAX_CONTENT * 2 + 1) as u64)
                .read_to_end(&mut bytes)
                .await?;
            Ok::<_, std::io::Error>(bytes)
        };
        let errors = async {
            let mut bytes = Vec::new();
            stderr.take(65537).read_to_end(&mut bytes).await?;
            Ok::<_, std::io::Error>(bytes)
        };
        let (write, output, errors, status) = tokio::join!(write, output, errors, child.wait());
        let output = output.map_err(|e| e.to_string())?;
        let errors = errors.map_err(|e| e.to_string())?;
        let status = status.map_err(|e| e.to_string())?;
        if !status.success() {
            let reason = String::from_utf8_lossy(&errors);
            if reason.trim().is_empty() {
                return Err(format!(
                    "Formatting failed: dprint stopped without diagnostics ({status})."
                ));
            }
            return Err(format!(
                "Formatting failed: {}",
                reason.trim().chars().take(1200).collect::<String>()
            ));
        }
        write.map_err(|e| e.to_string())?;
        if output.len() > MAX_CONTENT * 2 || errors.len() > 65536 {
            return Err("Formatter output exceeded its limit.".into());
        }
        if !errors.is_empty() {
            return Err(format!(
                "Formatting skipped: {}",
                String::from_utf8_lossy(&errors)
                    .trim()
                    .chars()
                    .take(1200)
                    .collect::<String>()
            ));
        }
        String::from_utf8(output).map_err(|_| "Formatter returned invalid UTF-8.".into())
    };
    match tokio::time::timeout(Duration::from_secs(30), work).await {
        Ok(result) => result,
        Err(_) => {
            let _ = child.kill().await;
            Err("Formatting timed out; the document was not changed.".into())
        }
    }
}

#[tauri::command]
pub async fn format_document(
    app: tauri::AppHandle,
    state: crate::window_state::WindowState<Workspace>,
    workspace: String,
    path: String,
    content: String,
) -> Result<String, String> {
    if content.len() > MAX_CONTENT {
        return Err("Files larger than 5 MB cannot be formatted.".into());
    }
    let _permit = FORMATTING
        .try_acquire()
        .map_err(|_| "Another formatting request is running. Try again in a moment.")?;
    let manifest = manifest()?;
    let main = plugin_for(&manifest, &path)?;
    let (mut config, config_dir) =
        state.with_root(&workspace, |root| config::load(root, &path, main))?;
    let resources = resources(&app)?;
    let binary = binary()?;
    let base = PathBuf::from(&workspace).join(config_dir);
    let ids = config::resolve(&mut config, &manifest, main, &resources)?;
    let plugin_resources = resources.clone();
    tauri::async_runtime::spawn_blocking(move || {
        verify_plugins(&manifest, &ids, &plugin_resources)
    })
    .await
    .map_err(|e| e.to_string())??;
    let cache = app
        .path()
        .app_cache_dir()
        .map_err(|e| e.to_string())?
        .join("formatting");
    std::fs::create_dir_all(&cache).map_err(|e| e.to_string())?;
    let result = run(
        &binary,
        &base,
        &cache,
        &config,
        &PathBuf::from(&workspace).join(&path),
        &content,
    )
    .await?;
    state.with_root(&workspace, |_| Ok(()))?;
    Ok(result)
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;

    #[tokio::test(flavor = "current_thread")]
    async fn silent_failure_includes_exit_status() {
        let dir = tempfile::tempdir().unwrap();
        let error = run(
            Path::new("/usr/bin/false"),
            dir.path(),
            dir.path(),
            &serde_json::json!({}),
            &dir.path().join("page.tsx"),
            "",
        )
        .await
        .unwrap_err();
        assert!(error.contains("exit status: 1"), "{error}");
    }

    // A signature check alone cannot detect macOS killing Wasmtime at plugin load.
    #[tokio::test(flavor = "current_thread")]
    #[ignore = "requires a signed macOS app bundle"]
    async fn bundled_formatter_runs_tsx() {
        let contents =
            PathBuf::from(std::env::var_os("BUILD_TEST_APP").expect("Set BUILD_TEST_APP"))
                .join("Contents");
        let resources = contents.join("Resources/formatting");
        let manifest = manifest().unwrap();
        let main = plugin_for(&manifest, "page.tsx").unwrap();
        let mut config = serde_json::json!({});
        let ids = config::resolve(&mut config, &manifest, main, &resources).unwrap();
        verify_plugins(&manifest, &ids, &resources).unwrap();
        let dir = tempfile::tempdir().unwrap();
        let output = run(
            &contents.join("MacOS/dprint"),
            dir.path(),
            dir.path(),
            &config,
            &dir.path().join("page.tsx"),
            "const view=<div/>",
        )
        .await
        .unwrap();
        assert_eq!(output.trim(), "const view = <div />;");
    }
}
