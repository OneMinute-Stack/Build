use crate::{
    research::safe_directory,
    workspace::{validate_name, Workspace},
};
use serde::Deserialize;
use std::{
    collections::HashMap,
    fs,
    io::Write,
    path::Path,
    sync::{Mutex, OnceLock},
    time::{Duration, Instant},
};

const CATALOG: &str =
    "https://api.github.com/repos/OneMinute-Stack/Build/contents/.oneminute/skills?ref=master";
const RAW: &str =
    "https://raw.githubusercontent.com/OneMinute-Stack/Build/master/.oneminute/skills/";
#[cfg(not(feature = "e2e"))]
fn address(url: &str) -> &str {
    url
}
#[cfg(feature = "e2e")]
use crate::e2e::address;
const INTERVAL: Duration = Duration::from_secs(6 * 60 * 60);
const MAX_SKILL_BYTES: usize = 256 * 1024;

struct Checked {
    at: Instant,
    etag: Option<String>,
}
static CHECKS: OnceLock<Mutex<HashMap<String, Checked>>> = OnceLock::new();

#[derive(Deserialize)]
struct Entry {
    name: String,
    #[serde(rename = "type")]
    kind: String,
    size: usize,
}

fn is_skill(entry: &Entry) -> bool {
    entry.kind == "file"
        && entry.size <= MAX_SKILL_BYTES
        && !entry.name.starts_with('.')
        && entry.name.to_ascii_lowercase().ends_with(".md")
        && validate_name(&entry.name).is_ok()
}

async fn read_limited(mut response: reqwest::Response, limit: usize) -> Result<Vec<u8>, String> {
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|e| e.to_string())? {
        if bytes.len() + chunk.len() > limit {
            return Err("Skill download exceeds the size limit.".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

fn exists(workspace: &str, name: &str) -> Result<bool, String> {
    let Some(dir) = crate::research::existing_storage(workspace, "skills")? else {
        return Ok(false);
    };
    match fs::symlink_metadata(dir.join(name)) {
        Ok(_) => Ok(true), // Never replace local files, folders or links.
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e.to_string()),
    }
}

fn install(workspace: &str, name: &str, bytes: &[u8]) -> Result<bool, String> {
    validate_name(name)?;
    if bytes.len() > MAX_SKILL_BYTES || bytes.contains(&0) || std::str::from_utf8(bytes).is_err() {
        return Err("Skill must be a UTF-8 Markdown file.".into());
    }
    if exists(workspace, name)? {
        return Ok(false);
    }
    let metadata = safe_directory(Path::new(workspace), ".oneminute")?;
    let dir = safe_directory(&metadata, "skills")?;
    let mut file = tempfile::NamedTempFile::new_in(&dir).map_err(|e| e.to_string())?;
    file.write_all(bytes).map_err(|e| e.to_string())?;
    file.as_file().sync_all().map_err(|e| e.to_string())?;
    match file.persist_noclobber(dir.join(name)) {
        Ok(_) => Ok(true),
        Err(e) if e.error.kind() == std::io::ErrorKind::AlreadyExists => Ok(false),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub async fn project_skills_sync(
    state: crate::window_state::WindowState<Workspace>,
    workspace: String,
) -> Result<usize, String> {
    state.with_root(&workspace, |_| Ok(()))?;
    let key = fs::canonicalize(&workspace)
        .map_err(|e| e.to_string())?
        .to_string_lossy()
        .into_owned();
    let checks = CHECKS.get_or_init(|| Mutex::new(HashMap::new()));
    let etag = {
        let mut checks = checks.lock().map_err(|e| e.to_string())?;
        if checks
            .get(&key)
            .is_some_and(|check| check.at.elapsed() < INTERVAL)
        {
            return Ok(0);
        }
        let etag = checks.get(&key).and_then(|check| check.etag.clone());
        // Reserve the check before networking, including failures and concurrent windows.
        checks.insert(
            key.clone(),
            Checked {
                at: Instant::now(),
                etag: etag.clone(),
            },
        );
        etag
    };
    let client = reqwest::Client::builder()
        .user_agent("OneMinute-Build")
        .timeout(Duration::from_secs(20))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| e.to_string())?;
    let mut request = client
        .get(address(CATALOG))
        .header("Accept", "application/vnd.github+json");
    if let Some(etag) = etag {
        request = request.header("If-None-Match", etag);
    }
    let response = request.send().await.map_err(|e| e.to_string())?;
    if response.status() == reqwest::StatusCode::NOT_MODIFIED
        || response.status() == reqwest::StatusCode::NOT_FOUND
    {
        return Ok(0);
    }
    let response = response.error_for_status().map_err(|e| e.to_string())?;
    let etag = response
        .headers()
        .get("etag")
        .and_then(|v| v.to_str().ok())
        .map(str::to_owned);
    let entries: Vec<Entry> = serde_json::from_slice(&read_limited(response, 1024 * 1024).await?)
        .map_err(|e| e.to_string())?;
    let mut added = 0;
    for entry in entries.iter().filter(|entry| is_skill(entry)) {
        if state.with_root(&workspace, |_| exists(&workspace, &entry.name))? {
            continue;
        }
        let mut url = reqwest::Url::parse(&address(RAW)).map_err(|e| e.to_string())?;
        url.path_segments_mut()
            .map_err(|_| "Invalid skills URL")?
            .pop_if_empty()
            .push(&entry.name);
        let response = client
            .get(url)
            .send()
            .await
            .map_err(|e| e.to_string())?
            .error_for_status()
            .map_err(|e| e.to_string())?;
        let bytes = read_limited(response, MAX_SKILL_BYTES).await?;
        if state.with_root(&workspace, |_| install(&workspace, &entry.name, &bytes))? {
            added += 1;
        }
    }
    // Only cache the catalog version after all missing files were copied successfully.
    if let Some(check) = checks.lock().map_err(|e| e.to_string())?.get_mut(&key) {
        check.etag = etag;
    }
    Ok(added)
}
