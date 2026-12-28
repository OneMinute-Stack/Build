use crate::workspace::Workspace;
use cap_std::fs::Dir;
use serde::Serialize;
use std::{
    collections::BTreeMap,
    io::Read,
    path::{Component, Path, PathBuf},
};

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LanguageConfig {
    base_url: String,
    #[serde(skip)]
    has_base_url: bool,
    paths: BTreeMap<String, Vec<String>>,
}
fn normalize(base: &Path, value: &str) -> Result<PathBuf, String> {
    let mut result = base.to_path_buf();
    for component in Path::new(value).components() {
        match component {
            Component::Normal(part) => result.push(part),
            Component::CurDir => {}
            Component::ParentDir if result.pop() => {}
            _ => return Err("TypeScript paths must stay inside the workspace.".into()),
        }
    }
    Ok(result)
}
fn config(root: &Dir, path: &Path, depth: usize) -> Result<LanguageConfig, String> {
    if depth > 8 {
        return Err("TypeScript configuration inheritance is too deep.".into());
    }
    let metadata = root.symlink_metadata(path).map_err(|e| e.to_string())?;
    if !metadata.is_file() || metadata.len() > 256 * 1024 {
        return Err("Invalid TypeScript configuration file.".into());
    }
    let mut text = String::new();
    root.open(path)
        .map_err(|e| e.to_string())?
        .take(256 * 1024 + 1)
        .read_to_string(&mut text)
        .map_err(|e| e.to_string())?;
    let value = jsonc_parser::parse_to_serde_value(&text, &Default::default())
        .map_err(|e| e.to_string())?
        .unwrap_or_default();
    let directory = path.parent().unwrap_or(Path::new(""));
    let mut result = LanguageConfig::default();
    // Only local configuration inheritance; no package installs or node_modules scans.
    if let Some(parent) = value
        .get("extends")
        .and_then(|v| v.as_str())
        .filter(|s| s.starts_with('.'))
    {
        let mut parent = normalize(directory, parent)?;
        if parent.extension().is_none() {
            parent.set_extension("json");
        }
        result = config(root, &parent, depth + 1)?;
    }
    if let Some(options) = value.get("compilerOptions") {
        if let Some(base) = options.get("baseUrl").and_then(|v| v.as_str()) {
            result.has_base_url = true;
            result.base_url = normalize(directory, base)?
                .to_string_lossy()
                .replace('\\', "/");
        }
        if let Some(paths) = options.get("paths").and_then(|v| v.as_object()) {
            let base = if result.has_base_url {
                Path::new(&result.base_url)
            } else {
                directory
            };
            result.paths = paths
                .iter()
                .filter_map(|(alias, targets)| {
                    let targets = targets.as_array()?;
                    let values = targets
                        .iter()
                        .filter_map(|v| v.as_str())
                        .map(|target| {
                            normalize(base, target).map(|p| p.to_string_lossy().replace('\\', "/"))
                        })
                        .collect::<Result<Vec<_>, _>>();
                    Some(values.map(|values| (alias.clone(), values)))
                })
                .collect::<Result<_, _>>()?;
        }
    }
    Ok(result)
}
#[tauri::command]
pub fn workspace_language_config(
    state: crate::window_state::WindowState<Workspace>,
    workspace: String,
) -> Result<LanguageConfig, String> {
    state.with_root(&workspace, |root| {
        for name in ["tsconfig.json", "jsconfig.json"] {
            if root.try_exists(name).map_err(|e| e.to_string())? {
                let mut result = config(root, Path::new(name), 0)?;
                if result.has_base_url && result.base_url.is_empty() {
                    result.base_url = ".".into();
                }
                return Ok(result);
            }
        }
        Ok(LanguageConfig::default())
    })
}
