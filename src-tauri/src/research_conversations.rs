//! Project-local, atomic copies of assistant conversations and resumable provider context.
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, OnceLock, Weak},
    time::SystemTime,
};

const KIND: &str = "research-conversation";
const MAX_BYTES: u64 = 100 * 1024 * 1024;

fn research_metadata(meta: &Value) -> bool {
    meta["thread_source"] == crate::research_agent::SOURCE
        || meta["dynamic_tools"].as_array().is_some_and(|tools| {
            tools
                .iter()
                .any(|tool| tool["name"] == "research_read_artifact")
        })
}

// Some native history summaries omit threadSource. Recover the profile from the
// session header, never from the conversation title or the user's message text.
pub fn restore_source(thread: &mut Value, home: &Path) -> Result<(), String> {
    if assistant_thread(thread) {
        return Ok(());
    }
    open_rollout(thread, home).map(|_| ())
}

/// Return the same reader whose path and session header were verified.
pub fn open_rollout(thread: &mut Value, home: &Path) -> Result<Option<std::io::BufReader<fs::File>>, String> {
    Ok(verified_rollout(thread, home)?.map(|(reader, _)| reader))
}

pub(crate) fn verified_rollout(thread: &mut Value, home: &Path) -> Result<Option<(std::io::BufReader<fs::File>, Value)>, String> {
    use std::io::{BufRead, BufReader, Read};
    let Some(path) = thread["path"].as_str().map(PathBuf::from) else {
        return Ok(None);
    };
    if !path.exists() {
        return Ok(None);
    }
    let sessions = home
        .join("sessions")
        .canonicalize()
        .map_err(|e| e.to_string())?;
    let path = path.canonicalize().map_err(|e| e.to_string())?;
    if !path.starts_with(sessions) {
        return Err("Conversation is outside Build's session storage.".into());
    }
    let mut header = String::new();
    let mut reader = BufReader::new(fs::File::open(path).map_err(|e| e.to_string())?);
    reader.by_ref().take(512 * 1024).read_line(&mut header).map_err(|e| e.to_string())?;
    let record: Value = serde_json::from_str(&header).map_err(|e| e.to_string())?;
    let meta = &record["payload"];
    if record["type"] != "session_meta" || meta["id"] != thread["id"] {
        return Err("Conversation metadata does not match its session ID.".into());
    }
    if meta["thread_source"] == crate::design_agent::SOURCE {
        thread["threadSource"] = json!(crate::design_agent::SOURCE);
    } else if research_metadata(meta) {
        thread["threadSource"] = json!(crate::research_agent::SOURCE);
    }
    Ok(Some((reader, record)))
}

pub fn assistant_thread(thread: &Value) -> bool {
    use crate::agent_profile::AgentProfile;
    AgentProfile::Research.matches(thread) || AgentProfile::Design.matches(thread)
}

fn file_lock(path: &Path) -> Arc<Mutex<()>> {
    static LOCKS: OnceLock<Mutex<HashMap<PathBuf, Weak<Mutex<()>>>>> = OnceLock::new();
    let mut locks = LOCKS.get_or_init(Mutex::default).lock().unwrap();
    locks.retain(|_, lock| lock.strong_count() > 0);
    if let Some(lock) = locks.get(path).and_then(Weak::upgrade) {
        return lock;
    }
    let lock = Arc::new(Mutex::new(()));
    locks.insert(path.to_owned(), Arc::downgrade(&lock));
    lock
}

// Serialize lifecycle changes across windows so deletion cannot race a new thread.
pub async fn lifecycle(root: &str) -> tokio::sync::OwnedMutexGuard<()> {
    static LOCKS: OnceLock<Mutex<HashMap<String, Weak<tokio::sync::Mutex<()>>>>> = OnceLock::new();
    let lock = {
        let mut locks = LOCKS.get_or_init(Mutex::default).lock().unwrap();
        locks.retain(|_, lock| lock.strong_count() > 0);
        if let Some(lock) = locks.get(root).and_then(Weak::upgrade) { lock } else {
            let lock = Arc::new(tokio::sync::Mutex::new(()));
            locks.insert(root.to_owned(), Arc::downgrade(&lock)); lock
        }
    };
    lock.lock_owned().await
}

// Access checks and the conversation list only need the envelope. IgnoredAny
// validates each runtime record without allocating its messages and image data.
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveSummary {
    version: u32,
    kind: String,
    id: String,
    pub thread: Value,
    board_id: Option<String>,
    #[serde(default)]
    pub native_deleted: bool,
    #[serde(rename = "runtime")]
    _runtime: Vec<serde::de::IgnoredAny>,
}

fn summary(root: &str, id: &str) -> Result<ArchiveSummary, String> {
    let path = destination(root, id)?;
    regular(&path)?;
    let archive: ArchiveSummary = serde_json::from_slice(&fs::read(path).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    if archive.version != 1 || archive.kind != KIND || archive.id != id {
        return Err("Invalid research conversation archive.".into());
    }
    Ok(archive)
}

pub fn require_board(root: &str, id: &str, board: Option<&str>) -> Result<ArchiveSummary, String> {
    if deleted(root, id)? { return Err("This conversation was deleted.".into()); }
    let archive = summary(root, id)?;
    if archive.board_id.as_deref() != board {
        return Err("This conversation belongs to another research board.".into());
    }
    Ok(archive)
}
pub fn mark_native_deleted(root: &str, id: &str) -> Result<(), String> {
    let path = destination(root, id)?;
    let lock = file_lock(&path); let _guard = lock.lock().unwrap();
    let mut archive = read(root, id)?;
    archive["nativeDeleted"] = json!(true);
    write(&path, &archive)
}

pub fn bind_board(root: &str, id: &str, board: Option<&str>) -> Result<(), String> {
    if let Some(board) = board { valid_id(board)?; }
    let path = destination(root, id)?;
    let lock = file_lock(&path); let _guard = lock.lock().unwrap();
    if deleted(root, id)? { return Err("This conversation was deleted.".into()); }
    let mut archive = read(root, id)?;
    if archive["boardId"].as_str().is_some_and(|previous| Some(previous) != board) {
        return Err("This conversation already belongs to another board.".into());
    }
    if archive["boardId"].as_str() == board { return Ok(()); }
    archive["boardId"] = json!(board);
    write(&path, &archive)
}

fn valid_id(id: &str) -> Result<(), String> {
    if id.is_empty() || id.len() > 64 || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
    {
        return Err("Invalid research conversation ID.".into());
    }
    Ok(())
}
fn directory(root: &str) -> Result<PathBuf, String> {
    let metadata = crate::research::safe_directory(Path::new(root), ".oneminute")?;
    crate::research::safe_directory(&metadata, "research")
}
fn destination(root: &str, id: &str) -> Result<PathBuf, String> {
    valid_id(id)?;
    Ok(directory(root)?.join(format!("{id}.json")))
}
fn regular(path: &Path) -> Result<fs::Metadata, String> {
    let meta = fs::symlink_metadata(path).map_err(|e| e.to_string())?;
    if !meta.is_file() || meta.len() > MAX_BYTES {
        return Err("Research conversation must be a regular file under 100 MB.".into());
    }
    Ok(meta)
}
fn write(path: &Path, value: &Value) -> Result<(), String> {
    if path.symlink_metadata().is_ok() {
        regular(path)?;
    }
    let mut file =
        tempfile::NamedTempFile::new_in(path.parent().ok_or("Invalid conversation path")?)
            .map_err(|e| e.to_string())?;
    {
        let mut writer = std::io::BufWriter::new(&mut file);
        serde_json::to_writer(&mut writer, value).map_err(|e| e.to_string())?;
        writer.flush().map_err(|e| e.to_string())?;
    }
    if file.as_file().metadata().map_err(|e| e.to_string())?.len() > MAX_BYTES {
        return Err("Research conversation exceeds 100 MB.".into());
    }
    file.as_file().sync_all().map_err(|e| e.to_string())?;
    file.persist(path).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    fs::File::open(path.parent().ok_or("Invalid conversation path")?)
        .and_then(|dir| dir.sync_all())
        .map_err(|e| e.to_string())?;
    Ok(())
}
pub fn read(root: &str, id: &str) -> Result<Value, String> {
    let path = destination(root, id)?;
    regular(&path)?;
    let value: Value = serde_json::from_slice(&fs::read(path).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    if value["version"] != 1
        || value["kind"] != KIND
        || value["id"] != id
        || !value["runtime"].is_array()
    {
        return Err("Invalid research conversation archive.".into());
    }
    Ok(value)
}
// The list pass validates each archive. Import only genuinely missing files.
pub fn archived(root: &str, id: &str) -> Result<bool, String> {
    destination(root, id)?.try_exists().map_err(|e| e.to_string())
}

// Keep only list metadata in memory. Archive files also contain the entire
// provider rollout, so avoid parsing unchanged archives again on each page.
#[derive(Default)]
pub struct HistoryIndex {
    root: String,
    entries: HashMap<String, (SystemTime, u64, Value)>,
}

#[derive(serde::Serialize, serde::Deserialize, Default)]
pub struct HistoryCursor {
    pub native: Option<String>,
    pub exhausted: bool,
    before: Option<(i64, String)>,
}

impl HistoryIndex {
    pub fn sync(&mut self, root: &str, refresh: bool, imported: Vec<String>) -> Result<(), String> {
        let Some(folder) = crate::research::existing_storage(root, "research")? else {
            self.entries.clear();
            self.root = root.to_owned();
            return Ok(());
        };
        let mut ids = imported;
        if refresh || root != self.root {
            if root != self.root {
                self.entries.clear();
                self.root = root.to_owned();
            }
            ids.clear();
            for entry in fs::read_dir(&folder).map_err(|e| e.to_string())? {
                let path = entry.map_err(|e| e.to_string())?.path();
                if path.extension().and_then(|v| v.to_str()) != Some("json") { continue; }
                let id = path.file_stem().and_then(|v| v.to_str()).unwrap_or("");
                if !id.starts_with('.') && !crate::research::is_board_file(&path) {
                    ids.push(id.to_owned());
                }
            }
            let seen: std::collections::HashSet<_> = ids.iter().collect();
            self.entries.retain(|id, _| seen.contains(id));
        }
        for id in ids {
            valid_id(&id)?;
            if folder.join(format!(".deleted-{id}.json")).exists() {
                self.entries.remove(&id);
                continue;
            }
            let meta = regular(&folder.join(format!("{id}.json")))?;
            let modified = meta.modified().map_err(|e| e.to_string())?;
            if self.entries.get(&id).is_some_and(|(stamp, size, _)| *stamp == modified && *size == meta.len()) { continue; }
            let archive = summary(root, &id)?;
            let thread = archive.thread;
            let row = json!({"id":id, "name":thread["name"], "preview":thread["preview"],
                "updatedAt":thread["updatedAt"], "threadSource":thread["threadSource"], "boardId":archive.board_id});
            self.entries.insert(id, (modified, meta.len(), row));
        }
        Ok(())
    }

    pub fn page(&self, profile: crate::agent_profile::AgentProfile, board: Option<&str>,
        mut cursor: HistoryCursor, oldest_native: Option<i64>, limit: usize) -> Result<Value, String> {
        // Keyset pagination keeps the boundary stable when another chat is created.
        let mut page = std::collections::BTreeMap::new();
        for (id, (_, _, thread)) in &self.entries {
            if thread["boardId"].as_str() != board || !profile.matches(thread) { continue; }
            let key = (thread["updatedAt"].as_i64().unwrap_or(0), id.clone());
            // Defer the boundary timestamp until all native ties have been imported.
            if oldest_native.is_some_and(|floor| key.0 <= floor) { continue; }
            if cursor.before.as_ref().is_some_and(|before| &key >= before) { continue; }
            page.insert(key, thread);
            if page.len() > limit + 1 { page.pop_first(); }
        }
        let more = page.len() > limit;
        if more { page.pop_first(); }
        if let Some((key, _)) = page.first_key_value() { cursor.before = Some(key.clone()); }
        let next = if more || !cursor.exhausted {
            Some(serde_json::to_string(&cursor).map_err(|e| e.to_string())?)
        } else { None };
        Ok(json!({"data":page.into_values().rev().collect::<Vec<_>>(), "nextCursor":next}))
    }
}

/// Board cleanup needs the complete archive list, including off-screen pages.
pub fn list(root: &str) -> Result<Vec<Value>, String> {
    let mut index = HistoryIndex::default();
    index.sync(root, true, Vec::new())?;
    let mut threads: Vec<_> = index.entries.into_values().map(|(_, _, row)| row).collect();
    threads.sort_by_key(|t| std::cmp::Reverse(t["updatedAt"].as_i64().unwrap_or(0)));
    Ok(threads)
}
pub fn remove(root: &str, id: &str) -> Result<(), String> {
    let path = destination(root, id)?;
    let lock = file_lock(&path);
    let _guard = lock.lock().unwrap();
    write(
        &directory(root)?.join(format!(".deleted-{id}.json")),
        &json!({"id":id}),
    )?;
    if path.exists() {
        regular(&path)?;
        fs::remove_file(path).map_err(|e| e.to_string())?;
    }
    Ok(())
}
pub fn deleted(root: &str, id: &str) -> Result<bool, String> {
    valid_id(id)?;
    Ok(directory(root)?
        .join(format!(".deleted-{id}.json"))
        .exists())
}

pub struct Backup {
    root: String,
    thread: Value,
    path: PathBuf,
    stamp: Mutex<Option<(u64, SystemTime)>>,
    file_lock: Arc<Mutex<()>>,
    activities: Mutex<Vec<Value>>,
    activity_changed: std::sync::atomic::AtomicBool,
}
impl Backup {
    pub fn new(root: &str, home: &Path, thread: &Value) -> Result<Self, String> {
        let id = thread["id"].as_str().ok_or("Missing conversation ID")?;
        valid_id(id)?;
        if !assistant_thread(thread) {
            return Err("Not a Build assistant conversation.".into());
        }
        let path = PathBuf::from(
            thread["path"]
                .as_str()
                .ok_or("Research runtime did not provide a conversation path.")?,
        );
        // Provider paths are accepted only under Build's own session directory.
        let sessions = home.join("sessions");
        if !path.starts_with(&sessions)
            || path
                .components()
                .any(|p| matches!(p, std::path::Component::ParentDir))
        {
            return Err("Research runtime returned an unexpected conversation path.".into());
        }
        if path.exists() {
            let actual = path.canonicalize().map_err(|e| e.to_string())?;
            if !actual.starts_with(sessions.canonicalize().map_err(|e| e.to_string())?) {
                return Err("Research conversation path escapes Build storage.".into());
            }
        }
        let dest = destination(root, id)?;
        let backup = Self {
            root: root.into(),
            thread: thread.clone(),
            path,
            stamp: Mutex::new(None),
            file_lock: file_lock(&dest),
            activities: Mutex::new(Vec::new()),
            activity_changed: std::sync::atomic::AtomicBool::new(false),
        };
        let guard = backup.file_lock.lock().unwrap();
        if deleted(root, id)? { return Err("This conversation was deleted.".into()); }
        if !dest.exists() {
            write(
                &dest,
                &json!({"version":1,"kind":KIND,"id":id,"provider":"codex","thread":thread,"runtime":[]}),
            )?;
        }
        drop(guard);
        backup.checkpoint()?;
        Ok(backup)
    }
    pub fn checkpoint(&self) -> Result<(), String> {
        let _guard = self.file_lock.lock().unwrap();
        let mut stamp = self.stamp.lock().unwrap();
        if deleted(
            &self.root,
            self.thread["id"]
                .as_str()
                .ok_or("Missing conversation ID")?,
        )? {
            return Ok(());
        }
        if !self.path.exists() {
            return Ok(());
        } // New native threads persist on their first turn.
        let metadata = regular(&self.path)?;
        let next = (
            metadata.len(),
            metadata.modified().map_err(|e| e.to_string())?,
        );
        if stamp.as_ref() == Some(&next) {
            return Ok(());
        }
        let bytes = fs::read(&self.path).map_err(|e| e.to_string())?;
        let mut runtime = Vec::new();
        for line in bytes.split_inclusive(|b| *b == b'\n') {
            if !line.ends_with(b"\n") {
                break;
            } // A provider write may still be in progress.
            runtime.push(
                serde_json::from_slice::<Value>(line)
                    .map_err(|e| format!("Cannot archive research conversation: {e}"))?,
            );
        }
        if runtime.is_empty() {
            return Ok(());
        }
        let id = self.thread["id"]
            .as_str()
            .ok_or("Missing conversation ID")?;
        let meta = runtime
            .iter()
            .find(|r| r["type"] == "session_meta")
            .ok_or("Research conversation metadata is not ready.")?;
        let source = if meta["payload"]["thread_source"] == crate::design_agent::SOURCE {
            Some(crate::design_agent::SOURCE)
        } else if research_metadata(&meta["payload"]) { Some(crate::research_agent::SOURCE) } else { None };
        if meta["payload"]["id"] != id || source != self.thread["threadSource"].as_str() {
            return Err("Research conversation identity mismatch.".into());
        }
        let mut thread = self.thread.clone();
        thread["updatedAt"] = json!(
            next.1
                .duration_since(SystemTime::UNIX_EPOCH)
                .unwrap_or_default()
                .as_secs()
        );
        if thread["preview"].as_str().unwrap_or("").is_empty() {
            let preview = runtime.iter().find_map(|row| {
                let p = &row["payload"];
                if row["type"] == "event_msg" && p["type"] == "user_message" {
                    return p["message"].as_str().map(str::to_owned);
                }
                if row["type"] == "response_item"
                    && p["role"] == "user"
                    && p["internal_chat_message_metadata_passthrough"]["content_item_kinds"]
                        .as_array()
                        .is_some_and(|kinds| kinds.iter().any(|kind| kind == "user.text"))
                {
                    return Some(
                        p["content"]
                            .as_array()?
                            .iter()
                            .filter_map(|c| c["text"].as_str())
                            .collect::<Vec<_>>()
                            .join("\n"),
                    );
                }
                None
            });
            if let Some(preview) = preview {
                thread["preview"] = json!(preview.chars().take(240).collect::<String>());
            }
        }
        let previous = read(&self.root, id)?;
        if previous["nativeDeleted"] == true { return Ok(()); }
        let saved = previous["runtime"].as_array().ok_or("Missing runtime history")?;
        if saved.len() > runtime.len() {
            return Err("Native history is shorter than the saved research conversation; the project copy was preserved.".into());
        }
        let activities = crate::research_activity::supplemental_items(&runtime);
        // Reopening an unchanged conversation must not serialize and fsync it again.
        if saved != &runtime || previous["thread"] != thread {
            let mut archive = json!({"version":1,"kind":KIND,"id":id,"provider":"codex","boardId":previous["boardId"],"thread":thread});
            archive["runtime"] = Value::Array(runtime);
            write(&destination(&self.root, id)?, &archive)?;
        }
        *stamp = Some(next);
        *self.activities.lock().unwrap() = activities;
        self.activity_changed
            .store(true, std::sync::atomic::Ordering::Release);
        Ok(())
    }
    pub fn activity_events(&self) -> Vec<Value> {
        if !self
            .activity_changed
            .swap(false, std::sync::atomic::Ordering::AcqRel)
        {
            return Vec::new();
        }
        self.activities.lock().unwrap().iter().map(|item| json!({"method":"build/researchActivity", "params":{"threadId":self.thread["id"], "turnId":item["turnId"], "item":item}})).collect()
    }
    pub fn supplement_history(&self, result: &mut Value) {
        crate::research_activity::supplement_history(result, &self.activities.lock().unwrap());
    }
}

// Reconstruct a provider-readable rollout without altering the project copy.
pub fn recovery_path(root: &str, home: &Path, id: &str) -> Result<PathBuf, String> {
    let archive = read(root, id)?;
    let runtime = archive["runtime"]
        .as_array()
        .ok_or("Missing runtime history")?;
    if runtime.is_empty() {
        return Err("This conversation has no saved provider context yet.".into());
    }
    let sessions = crate::research::safe_directory(home, "sessions")?;
    let restored = crate::research::safe_directory(&sessions, "build-recovered")?;
    // Keep this name stable for subsequent resume calls against the same thread.
    let path = restored.join(format!("rollout-2000-01-01T00-00-00-{id}.jsonl"));
    let mut file = tempfile::NamedTempFile::new_in(&restored).map_err(|e| e.to_string())?;
    let mut writer = std::io::BufWriter::new(&mut file);
    for row in runtime {
        let mut row = std::borrow::Cow::Borrowed(row);
        if row["type"] == "session_meta" {
            if row["payload"]["id"] != id {
                return Err("Archived conversation identity mismatch.".into());
            }
            row.to_mut()["payload"]["cwd"] = json!(root);
        }
        serde_json::to_writer(&mut writer, &row).map_err(|e| e.to_string())?;
        writer.write_all(b"\n").map_err(|e| e.to_string())?;
    }
    writer.flush().map_err(|e| e.to_string())?;
    drop(writer);
    file.as_file().sync_all().map_err(|e| e.to_string())?;
    file.persist(&path).map_err(|e| e.to_string())?;
    Ok(path)
}
