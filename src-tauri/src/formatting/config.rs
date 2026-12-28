use super::{Manifest, Plugin};
use crate::workspace;
use cap_std::fs::Dir;
use serde_json::{Value, json};
use std::{
    io::Read,
    path::{Path, PathBuf},
};

const CONFIG_NAMES: &[&str] = &[
    "dprint.json",
    "dprint.jsonc",
    ".dprint.json",
    ".dprint.jsonc",
];
const OTHER_CONFIGS: &[&str] = &[
    ".editorconfig",
    ".prettierrc",
    ".prettierrc.json",
    ".prettierrc.json5",
    ".prettierrc.yml",
    ".prettierrc.yaml",
    ".prettierrc.toml",
    ".prettierrc.js",
    ".prettierrc.cjs",
    ".prettierrc.mjs",
    ".prettierrc.ts",
    "prettier.config.js",
    "prettier.config.cjs",
    "prettier.config.mjs",
    "prettier.config.ts",
    "biome.json",
    "biome.jsonc",
];

fn read(root: &Dir, path: &Path) -> Result<Option<String>, String> {
    let metadata = match root.symlink_metadata(path) {
        Ok(value) => value,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.to_string()),
    };
    if !metadata.is_file() {
        return Err(format!(
            "Formatting config must be a regular file: {}",
            path.display()
        ));
    }
    if metadata.len() > 256 * 1024 {
        return Err("Formatting configuration is too large.".into());
    }
    let mut content = String::new();
    root.open(path)
        .map_err(|e| e.to_string())?
        .take(256 * 1024 + 1)
        .read_to_string(&mut content)
        .map_err(|e| e.to_string())?;
    if content.len() > 256 * 1024 {
        return Err("Formatting configuration is too large.".into());
    }
    Ok(Some(content))
}

fn parse(text: &str) -> Result<Value, String> {
    jsonc_parser::parse_to_serde_value(text, &Default::default())
        .map_err(|e| format!("Invalid formatting configuration: {e}"))?
        .ok_or_else(|| "Formatting configuration is empty.".into())
}

fn unsupported(path: &Path) -> String {
    format!(
        "Formatting skipped: {} is not supported by OMB's offline dprint integration. Add a compatible dprint configuration; existing settings were not overridden.",
        path.display()
    )
}

pub fn load(root: &Dir, path: &str, plugin: &Plugin) -> Result<(Value, PathBuf), String> {
    let file = workspace::relative(path, false)?;
    let mut directory = file.parent().unwrap_or(Path::new("")).to_path_buf();
    let mut incompatible = None;
    loop {
        let mut found = None;
        for name in CONFIG_NAMES {
            let candidate = directory.join(name);
            if let Some(content) = read(root, &candidate)? {
                if found.is_some() {
                    return Err(format!(
                        "Multiple dprint configurations in {}.",
                        directory.display()
                    ));
                }
                found = Some(parse(&content)?);
            }
        }
        if let Some(config) = found {
            return Ok((config, directory));
        }
        let native: &[&str] = match plugin.id.as_str() {
            "ruff" => &["ruff.toml", ".ruff.toml"],
            "mago" => &[
                "mago.toml",
                ".php-cs-fixer.php",
                ".php-cs-fixer.dist.php",
                "phpcs.xml",
                "phpcs.xml.dist",
            ],
            "clang-format" => &[".clang-format", "_clang-format"],
            "csharpier" => &[
                ".csharpierrc",
                ".csharpierrc.json",
                ".csharpierrc.yaml",
                ".csharpierrc.yml",
            ],
            "stylua" => &["stylua.toml", ".stylua.toml"],
            "toml" => &["taplo.toml", ".taplo.toml"],
            "sql" => &[".sqlfluff", ".sql-formatter.json"],
            _ => &[],
        };
        for name in OTHER_CONFIGS.iter().chain(native.iter()) {
            let candidate = directory.join(name);
            if read(root, &candidate)?.is_some() {
                incompatible.get_or_insert(candidate);
            }
        }
        if let Some(package) = read(root, &directory.join("package.json"))? {
            if serde_json::from_str::<Value>(&package)
                .map(|v| v.get("prettier").is_some())
                .unwrap_or(false)
            {
                incompatible.get_or_insert(directory.join("package.json"));
            }
        }
        for name in ["deno.json", "deno.jsonc"] {
            if let Some(text) = read(root, &directory.join(name))? {
                if parse(&text)
                    .map(|value| value.get("fmt").is_some())
                    .unwrap_or(false)
                {
                    incompatible.get_or_insert(directory.join(name));
                }
            }
        }
        if plugin.id == "ruff" {
            if let Some(pyproject) = read(root, &directory.join("pyproject.toml"))? {
                if pyproject.contains("tool.ruff")
                    || pyproject.contains("tool.black")
                    || pyproject.contains("tool.autopep8")
                {
                    incompatible.get_or_insert(directory.join("pyproject.toml"));
                }
            }
        }
        if !directory.pop() {
            break;
        }
    }
    if let Some(path) = incompatible {
        return Err(unsupported(&path));
    }
    Ok((
        json!({"lineWidth": 100, "indentWidth": 2, "newLineKind": "auto", "typescript": {"quoteStyle": "preferDouble", "semicolons": "prefer"}}),
        PathBuf::new(),
    ))
}

fn validate(value: &Value) -> Result<(), String> {
    match value {
        Value::Object(map) => {
            for (key, value) in map {
                if matches!(key.as_str(), "extends" | "plugins") {
                    return Err(format!(
                        "Nested {key} is not supported for offline formatting."
                    ));
                }
                validate(value)?;
            }
        }
        Value::Array(items) => {
            for item in items {
                validate(item)?;
            }
        }
        Value::String(s) if s.contains("${") => {
            return Err("Formatting configuration variables are not supported yet.".into());
        }
        _ => {}
    }
    Ok(())
}

pub fn resolve(
    config: &mut Value,
    manifest: &Manifest,
    main: &Plugin,
    resources: &Path,
) -> Result<Vec<String>, String> {
    let object = config
        .as_object_mut()
        .ok_or("Formatting configuration must be an object.")?;
    object.remove("$schema");
    if object.contains_key("extends") {
        return Err("Formatting skipped: inherited configurations are not supported yet. Remote configuration downloads are disabled.".into());
    }
    let mut ids = Vec::new();
    if let Some(references) = object.remove("plugins") {
        for reference in references.as_array().ok_or("plugins must be an array.")? {
            let reference = reference
                .as_str()
                .ok_or("Plugin references must be strings.")?;
            let plugin = manifest.plugins.iter().find(|plugin| plugin.references().contains(&reference.to_owned()))
                .ok_or_else(|| format!("Formatting skipped: plugin {reference} is not an approved pinned WASM plugin. No plugins were downloaded or executed."))?;
            if !ids.contains(&plugin.id) {
                ids.push(plugin.id.clone());
            }
        }
        if ids.is_empty() {
            return Err("Project formatting configuration has no plugins.".into());
        }
    } else {
        ids.push(main.id.clone());
        ids.extend(main.dependencies.clone());
    }
    let global = [
        "lineWidth",
        "indentWidth",
        "useTabs",
        "newLineKind",
        "includes",
        "excludes",
        "incremental",
    ];
    for (key, value) in object.iter() {
        if !global.contains(&key.as_str()) && !manifest.plugins.iter().any(|p| p.config_key == *key)
        {
            return Err(format!("Unsupported dprint configuration option: {key}"));
        }
        validate(value)?;
    }
    // File globs are supplied as CLI overrides relative to the original config directory.
    for key in ["includes", "excludes"] {
        if let Some(patterns) = object.get(key) {
            let patterns = patterns
                .as_array()
                .ok_or("includes/excludes must be arrays.")?;
            if patterns.is_empty() {
                return Err("Empty includes/excludes arrays are not supported yet.".into());
            }
            for pattern in patterns {
                let raw = pattern.as_str().ok_or("File patterns must be strings.")?;
                let raw = raw.strip_prefix('!').unwrap_or(raw);
                if raw.is_empty()
                    || raw.starts_with('-')
                    || raw.contains("..")
                    || Path::new(raw).is_absolute()
                {
                    return Err(
                        "Formatting patterns must stay within the project configuration directory."
                            .into(),
                    );
                }
            }
        }
    }
    // Two different markup plugins share a config key; do not silently pick one.
    let mut keys = std::collections::HashSet::new();
    let mut paths = Vec::new();
    for id in &ids {
        let p = manifest
            .plugins
            .iter()
            .find(|p| p.id == *id)
            .ok_or("Invalid bundled plugin registry.")?;
        if !keys.insert(&p.config_key) {
            return Err("The configured plugins have conflicting configuration keys.".into());
        }
        paths.push(format!(
            "{}@{}",
            resources.join(format!("plugins/{id}.wasm")).display(),
            p.sha256
        ));
    }
    object.insert("plugins".into(), json!(paths));
    object.insert("incremental".into(), json!(false));
    Ok(ids)
}
