//! Project-local, atomic copies of assistant conversations and resumable provider context.
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    fs,
    io::{BufRead, BufReader, Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    sync::{Arc, Mutex, OnceLock, Weak},
    time::{Duration, Instant, SystemTime},
};

const KIND: &str = "research-conversation";
const MAX_BYTES: u64 = 100 * 1024 * 1024;
/// How often a running turn is copied into the project. Its end is always copied.
const SAVE_EVERY: Duration = Duration::from_secs(60);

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
    runtime: Vec<serde::de::IgnoredAny>,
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
    replace(path, |writer| serde_json::to_writer(writer, value).map_err(|e| e.to_string()))
}
fn replace(path: &Path, content: impl FnOnce(&mut dyn Write) -> Result<(), String>) -> Result<(), String> {
    if path.symlink_metadata().is_ok() {
        regular(path)?;
    }
    let mut file =
        tempfile::NamedTempFile::new_in(path.parent().ok_or("Invalid conversation path")?)
            .map_err(|e| e.to_string())?;
    {
        let mut writer = std::io::BufWriter::new(&mut file);
        content(&mut writer)?;
        writer.flush().map_err(|e| e.to_string())?;
    }
    if file.as_file().metadata().map_err(|e| e.to_string())?.len() > MAX_BYTES {
        return Err("Research conversation exceeds 100 MB.".into());
    }
    file.as_file().sync_all().map_err(|e| e.to_string())?;
    crate::saved_file::replace(file, path).map_err(|e| e.to_string())?;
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

/// What was read of the native records so far. They are only ever appended, so
/// following a turn never reads the conversation again.
#[derive(Default)]
struct Progress {
    stamp: Option<(u64, SystemTime)>,
    offset: u64,
    records: usize,
    identified: bool,
    preview: Option<String>,
    activities: crate::research_activity::Activities,
    unsaved: bool,
    saved: Option<Instant>,
}
pub struct Backup {
    root: String,
    thread: Value,
    path: PathBuf,
    file_lock: Arc<Mutex<()>>,
    progress: Mutex<Progress>,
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
            file_lock: file_lock(&dest),
            progress: Mutex::default(),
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
        backup.progress.lock().unwrap().activities.skip_earlier_turns();
        Ok(backup)
    }
    /// Copy everything the provider has recorded into the project.
    pub fn checkpoint(&self) -> Result<(), String> {
        self.update(true)
    }
    /// Read what a running turn added. The project copy follows less often.
    pub fn follow(&self) -> Result<(), String> {
        self.update(false)
    }
    fn update(&self, save: bool) -> Result<(), String> {
        let _guard = self.file_lock.lock().unwrap();
        let mut progress = self.progress.lock().unwrap();
        if deleted(&self.root, self.id()?)? {
            return Ok(());
        }
        if !self.path.exists() {
            return Ok(());
        } // New native threads persist on their first turn.
        let metadata = regular(&self.path)?;
        let stamp = (
            metadata.len(),
            metadata.modified().map_err(|e| e.to_string())?,
        );
        if progress.stamp != Some(stamp) {
            if let Err(error) = self.read_added(&mut progress, stamp.0) {
                *progress = Progress::default();
                return Err(error);
            }
            progress.stamp = Some(stamp);
        }
        if progress.unsaved && (save || progress.saved.is_none_or(|at| at.elapsed() >= SAVE_EVERY)) {
            self.save(&progress, stamp.1)?;
            progress.unsaved = false;
            progress.saved = Some(Instant::now());
        }
        Ok(())
    }
    fn id(&self) -> Result<&str, String> {
        self.thread["id"].as_str().ok_or("Missing conversation ID".into())
    }
    fn read_added(&self, progress: &mut Progress, length: u64) -> Result<(), String> {
        let mut file = fs::File::open(&self.path).map_err(|e| e.to_string())?;
        if progress.offset > 0 {
            // Start over if the provider replaced the file instead of appending to it.
            let mut end = [0];
            let appended = length >= progress.offset
                && file.seek(SeekFrom::Start(progress.offset - 1)).is_ok()
                && file.read_exact(&mut end).is_ok()
                && end == *b"\n";
            if !appended {
                *progress = Progress::default();
                file.rewind().map_err(|e| e.to_string())?;
            }
        }
        let mut reader = BufReader::new(file);
        let mut line = Vec::new();
        loop {
            line.clear();
            let read = reader.read_until(b'\n', &mut line).map_err(|e| e.to_string())?;
            if !line.ends_with(b"\n") {
                break;
            } // A provider write may still be in progress.
            let row: Value = serde_json::from_slice(&line)
                .map_err(|e| format!("Cannot archive research conversation: {e}"))?;
            if row["type"] == "session_meta" && !progress.identified {
                self.identify(&row["payload"])?;
                progress.identified = true;
            }
            if progress.preview.is_none() {
                progress.preview = prompt(&row);
            }
            progress.activities.observe(&row);
            progress.offset += read as u64;
            progress.records += 1;
            progress.unsaved = true;
        }
        if progress.records > 0 && !progress.identified {
            return Err("Research conversation metadata is not ready.".into());
        }
        Ok(())
    }
    fn identify(&self, meta: &Value) -> Result<(), String> {
        let source = if meta["thread_source"] == crate::design_agent::SOURCE {
            Some(crate::design_agent::SOURCE)
        } else if research_metadata(meta) { Some(crate::research_agent::SOURCE) } else { None };
        if meta["id"] != self.id()? || source != self.thread["threadSource"].as_str() {
            return Err("Research conversation identity mismatch.".into());
        }
        Ok(())
    }
    fn save(&self, progress: &Progress, modified: SystemTime) -> Result<(), String> {
        let id = self.id()?;
        let mut thread = self.thread.clone();
        thread["updatedAt"] = json!(
            modified
                .duration_since(SystemTime::UNIX_EPOCH)
                .unwrap_or_default()
                .as_secs()
        );
        if thread["preview"].as_str().unwrap_or("").is_empty() {
            if let Some(preview) = &progress.preview {
                thread["preview"] = json!(preview.chars().take(240).collect::<String>());
            }
        }
        let previous = summary(&self.root, id)?;
        if previous.native_deleted { return Ok(()); }
        if previous.runtime.len() > progress.records {
            return Err("Native history is shorter than the saved research conversation; the project copy was preserved.".into());
        }
        // Reopening an unchanged conversation must not write and fsync it again.
        if previous.runtime.len() == progress.records && previous.thread == thread {
            return Ok(());
        }
        let mut header = json!({"version":1,"kind":KIND,"id":id,"provider":"codex","boardId":previous.board_id,"thread":thread}).to_string();
        header.pop();
        replace(&destination(&self.root, id)?, |writer| {
            // Every record was checked when it was read, so copy the lines as they are.
            let native = fs::File::open(&self.path).map_err(|e| e.to_string())?;
            let mut native = BufReader::new(native.take(progress.offset));
            let mut line = Vec::new();
            let mut records = 0;
            write!(writer, "{header},\"runtime\":[").map_err(|e| e.to_string())?;
            while native.read_until(b'\n', &mut line).map_err(|e| e.to_string())? > 0 {
                if records > 0 { writer.write_all(b",").map_err(|e| e.to_string())?; }
                writer.write_all(line.strip_suffix(b"\n").unwrap_or(&line)).map_err(|e| e.to_string())?;
                records += 1;
                line.clear();
            }
            if records != progress.records {
                return Err("The native history changed while it was being saved.".into());
            }
            writer.write_all(b"]}").map_err(|e| e.to_string())
        })
    }
    /// Activity that is new since the last call.
    pub fn activity_events(&self) -> Vec<Value> {
        self.progress.lock().unwrap().activities.take_changed().into_iter().map(|item| json!({"method":"build/researchActivity", "params":{"threadId":self.thread["id"], "turnId":item["turnId"], "item":item}})).collect()
    }
    pub fn supplement_history(&self, result: &mut Value) {
        crate::research_activity::supplement_history(result, self.progress.lock().unwrap().activities.items());
    }
}

/// The text of a user's message, which names a conversation without a title.
fn prompt(row: &Value) -> Option<String> {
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
    crate::saved_file::replace(file, &path).map_err(|e| e.to_string())?;
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Chat { folder: tempfile::TempDir, native: PathBuf, thread: Value }
    impl Chat {
        fn new() -> Self {
            let folder = tempfile::tempdir().unwrap();
            let sessions = folder.path().join("codex/sessions");
            fs::create_dir_all(&sessions).unwrap();
            fs::create_dir_all(folder.path().join("project")).unwrap();
            let native = sessions.join("rollout.jsonl");
            let thread = json!({"id":"chat-1","path":native,"preview":"","threadSource":crate::research_agent::SOURCE});
            let chat = Self { folder, native, thread };
            chat.add(json!({"type":"session_meta","payload":{"id":"chat-1","thread_source":crate::research_agent::SOURCE}}));
            chat
        }
        fn root(&self) -> String { self.folder.path().join("project").to_string_lossy().into_owned() }
        fn open(&self) -> Backup { Backup::new(&self.root(), &self.folder.path().join("codex"), &self.thread).unwrap() }
        fn append(&self, text: &str) { fs::OpenOptions::new().create(true).append(true).open(&self.native).unwrap().write_all(text.as_bytes()).unwrap(); }
        fn add(&self, row: Value) { self.append(&format!("{row}\n")); }
        fn call(&self, turn: &str, id: &str) {
            self.add(json!({"type":"event_msg","payload":{"type":"task_started","turn_id":turn}}));
            self.add(json!({"type":"response_item","payload":{"type":"custom_tool_call","call_id":id,"name":"exec"}}));
        }
        fn saved(&self) -> Value { read(&self.root(), "chat-1").unwrap() }
        fn native(&self) -> Vec<Value> { fs::read_to_string(&self.native).unwrap().lines().map(|line| serde_json::from_str(line).unwrap()).collect() }
    }

    #[test]
    fn the_project_copy_has_every_record_and_keeps_its_board() {
        let chat = Chat::new();
        let backup = chat.open();
        bind_board(&chat.root(), "chat-1", Some("board-1")).unwrap();
        chat.add(json!({"type":"event_msg","payload":{"type":"user_message","message":"Compare “prices”\nplease"}}));
        chat.call("turn-1", "a");
        backup.checkpoint().unwrap();
        let saved = chat.saved();
        assert_eq!(saved["runtime"], json!(chat.native()));
        assert_eq!(saved["boardId"], "board-1");
        assert_eq!(saved["thread"]["preview"], "Compare “prices”\nplease");
    }

    #[test]
    fn a_running_turn_is_followed_without_writing_the_copy_each_time() {
        let chat = Chat::new();
        let backup = chat.open();
        let copy = destination(&chat.root(), "chat-1").unwrap();
        let before = fs::read(&copy).unwrap();
        chat.call("turn-1", "a");
        backup.follow().unwrap();
        assert_eq!(backup.activity_events()[0]["params"]["item"]["status"], "running");
        assert!(backup.activity_events().is_empty());
        assert_eq!(fs::read(&copy).unwrap(), before);
        // A record that is still being written waits for its end.
        chat.append(r#"{"type":"response_item","payload":{"type":"custom_tool_call_output","call_id":"a","#);
        backup.follow().unwrap();
        assert!(backup.activity_events().is_empty());
        chat.append("\"output\":\"done\"}}\n");
        backup.follow().unwrap();
        assert_eq!(backup.activity_events()[0]["params"]["item"]["output"], "done");
        backup.checkpoint().unwrap();
        assert_eq!(chat.saved()["runtime"], json!(chat.native()));
    }

    #[test]
    fn opening_a_chat_reports_only_its_latest_turn() {
        let chat = Chat::new();
        chat.call("turn-1", "a");
        chat.call("turn-2", "b");
        let backup = chat.open();
        let turns: Vec<_> = backup.activity_events().iter().map(|event| event["params"]["turnId"].clone()).collect();
        assert_eq!(turns, ["turn-2"]);
        let mut history = json!({"data":[{"id":"turn-1","status":"completed","items":[]}]});
        backup.supplement_history(&mut history);
        assert_eq!(history["data"][0]["items"][0]["id"], "research-tool:a");
    }

    #[test]
    fn a_shorter_or_foreign_native_history_never_replaces_the_copy() {
        let chat = Chat::new();
        chat.call("turn-1", "a");
        let backup = chat.open();
        let saved = chat.saved();
        let rows = chat.native();
        fs::write(&chat.native, format!("{}\n", rows[0])).unwrap();
        assert!(backup.checkpoint().unwrap_err().contains("shorter"));
        fs::write(&chat.native, "{\"type\":\"session_meta\",\"payload\":{\"id\":\"another\"}}\n").unwrap();
        assert!(backup.checkpoint().unwrap_err().contains("identity mismatch"));
        assert_eq!(chat.saved(), saved);
    }
}
