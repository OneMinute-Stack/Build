//! The on-disk workspace is authoritative. Only a missing .oneminute directory
//! can trigger recovery, and only while opening the same project.
use super::*;
use flate2::{Compression, read::ZlibDecoder, write::ZlibEncoder};
use notify::{RecursiveMode, Watcher};
use rusqlite::OptionalExtension;
use sha2::{Digest, Sha256};
use std::{
    io::{self, Read, Seek, Write},
    sync::{Arc, Mutex, mpsc},
    time::UNIX_EPOCH,
};

static SYNC: Mutex<()> = Mutex::new(());

pub(super) fn identity(path: &Path) -> Result<String> {
    let m = fs::symlink_metadata(path)?;
    if !m.is_dir() {
        return Err("Project storage must be a regular directory.".into());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        Ok(format!("{}-{}", m.dev(), m.ino()))
    }
    #[cfg(not(unix))]
    {
        Ok(format!("{:?}", m.created()?))
    }
}
fn stamp(path: &Path) -> Result<String> {
    let m = fs::symlink_metadata(path)?;
    if !m.is_file() {
        return Err("A project file changed during backup.".into());
    }
    Ok(format!(
        "{}-{}",
        m.len(),
        m.modified()?.duration_since(UNIX_EPOCH)?.as_nanos()
    ))
}
fn fingerprint(path: &Path) -> Result<String> {
    let mut s = stamp(path)?;
    if path.file_name().is_some_and(|n| n == "changes.sqlite") {
        let wal = path.with_file_name("changes.sqlite-wal");
        if wal.try_exists()? {
            s.push_str(&stamp(&wal)?);
        }
    }
    Ok(s)
}
fn skipped(name: &str) -> bool {
    matches!(
        name,
        ".git"
            | ".DS_Store"
            | "changes.sqlite.graph"
            | "agents"
            | "changes.sqlite-shm"
            | "changes.sqlite-journal"
    ) || name.ends_with(".lock")
        || name.starts_with(".tmp")
        || name.starts_with(".oneminute-save-")
}
fn scan(root: &Path, dir: &Path, files: &mut HashMap<String, String>) -> Result<()> {
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let path = entry.path();
        let name = entry
            .file_name()
            .into_string()
            .map_err(|_| "Non-UTF8 filename in .oneminute")?;
        if skipped(&name) || name == "changes.sqlite-wal" {
            continue;
        }
        let kind = entry.file_type()?;
        if kind.is_dir() {
            scan(root, &path, files)?;
        } else if kind.is_file() {
            let key = path
                .strip_prefix(root)?
                .to_str()
                .ok_or("Invalid file path")?;
            #[cfg(windows)]
            let key = &key.replace('\\', "/");
            if !valid_path(key) {
                return Err("Invalid backup path".into());
            }
            files.insert(key.to_string(), fingerprint(&path)?);
        }
    }
    Ok(())
}

struct Packed {
    digest: Vec<u8>,
    offset: u64,
    size: u64,
}
fn pack(path: &Path, spool: &mut fs::File) -> Result<Packed> {
    // Never copy a live SQLite file independently of its WAL.
    let snapshot;
    let mut source = if path
        .file_name()
        .is_some_and(|name| name == "changes.sqlite")
    {
        snapshot = tempfile::NamedTempFile::new()?;
        let db = Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        db.backup("main", snapshot.path(), None)?;
        snapshot.reopen()?
    } else {
        fs::File::open(path)?
    };
    let offset = spool.stream_position()?;
    let mut z = ZlibEncoder::new(spool, Compression::fast());
    let mut hash = Sha256::new();
    let mut buf = [0; 65536];
    loop {
        let n = source.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hash.update(&buf[..n]);
        z.write_all(&buf[..n])?;
    }
    let size = z.finish()?.stream_position()? - offset;
    Ok(Packed {
        offset,
        size,
        digest: hash.finalize().to_vec(),
    })
}

fn store(db: &Connection, spool: &mut fs::File, packed: Packed) -> Result<i64> {
    if let Some(id) = db
        .query_row(
            "SELECT id FROM objects WHERE digest=?1",
            [&packed.digest],
            |r| r.get(0),
        )
        .optional()?
    {
        return Ok(id);
    }
    let size = packed.size;
    spool.seek(io::SeekFrom::Start(packed.offset))?;
    db.execute(
        "INSERT INTO objects(digest,data) VALUES(?1,zeroblob(?2))",
        params![packed.digest, size],
    )?;
    let id = db.last_insert_rowid();
    let mut blob = db.blob_open("main", "objects", "data", id, false)?;
    if io::copy(&mut spool.take(size), &mut blob)? != size {
        return Err("Incomplete backup".into());
    }
    blob.close()?;
    Ok(id)
}

#[cfg(test)]
pub(super) fn snapshot(db: &mut Connection, project: &str) -> Result<()> {
    checkpoint(db, project, true)
}
fn checkpoint(db: &mut Connection, project: &str, include_index: bool) -> Result<()> {
    let root = Path::new(project).join(".oneminute");
    let folder = identity(&root)?;
    let owner = identity(Path::new(project))?;
    let mut files = HashMap::new();
    scan(&root, &root, &mut files)?;
    let mut previous = db
        .prepare("SELECT name,stamp FROM files WHERE project=?1")?
        .query_map([project], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })?
        .collect::<rusqlite::Result<HashMap<_, _>>>()?;
    // Stage changed content before taking the SQLite write lock. One temporary
    // stream bounds RAM and open descriptors even for a folder with many images.
    let mut changed_files = Vec::new();
    let mut spool = None;
    let mut warning = None;
    let previous_owner = db
        .query_row(
            "SELECT identity FROM projects WHERE project=?1",
            [project],
            |r| r.get::<_, String>(0),
        )
        .optional()?;
    for (name, stamp) in files {
        let prior = previous.remove(&name);
        if previous_owner.as_ref() == Some(&owner)
            && (prior.as_ref() == Some(&stamp)
                || (name == "changes.sqlite" && !include_index && prior.is_some()))
        {
            continue;
        }
        let path = root.join(&name);
        if spool.is_none() {
            spool = Some(tempfile::tempfile()?);
        }
        let packed = match pack(&path, spool.as_mut().unwrap()) {
            // Keep the last good intelligence database while its writer is busy.
            Err(e) if name == "changes.sqlite" => {
                warning = Some(e);
                continue;
            }
            result => result?,
        };
        if name != "changes.sqlite" && stamp != fingerprint(&path)? {
            return Err("Project changed during backup. Retrying.".into());
        }
        changed_files.push((name, stamp, packed));
    }
    let changed = !previous.is_empty() || !changed_files.is_empty();
    if !changed && previous_owner.as_ref() == Some(&owner) {
        return warning.map_or(Ok(()), Err);
    }
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    if previous_owner.as_ref() != Some(&owner) {
        tx.execute("DELETE FROM files WHERE project=?1", [project])?;
        tx.execute(
            "INSERT OR REPLACE INTO projects VALUES(?1,?2)",
            params![project, owner],
        )?;
    }
    for (name, stamp, packed) in changed_files {
        let obj = store(&tx, spool.as_mut().unwrap(), packed)?;
        tx.execute(
            "INSERT OR REPLACE INTO files VALUES(?1,?2,?3,?4,unixepoch())",
            params![project, name, stamp, obj],
        )?;
    }
    // No partial snapshot, even when the folder disappears during enumeration.
    if identity(&root)? != folder {
        return Err("Project changed during backup".into());
    }
    for name in previous.keys() {
        tx.execute(
            "DELETE FROM files WHERE project=?1 AND name=?2",
            params![project, name],
        )?;
    }
    if changed {
        collect(&tx)?;
    }
    tx.commit()?;
    if changed {
        db.execute_batch("PRAGMA incremental_vacuum(256)")?;
    }
    if let Some(e) = warning {
        return Err(e);
    }
    Ok(())
}

fn publish(from: &Path, to: &Path) -> Result<()> {
    #[cfg(unix)]
    rustix::fs::renameat_with(
        rustix::fs::CWD,
        from,
        rustix::fs::CWD,
        to,
        rustix::fs::RenameFlags::NOREPLACE,
    )?;
    #[cfg(windows)]
    fs::rename(from, to)?;
    Ok(())
}

pub(super) fn unpack(blob: impl Read, expected: &[u8], mut output: impl Write) -> Result<()> {
    let mut reader = ZlibDecoder::new(blob);
    let mut hash = Sha256::new();
    let mut buf = [0; 65536];
    loop {
        let n = reader.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hash.update(&buf[..n]);
        output.write_all(&buf[..n])?;
    }
    if hash.finalize().as_slice() != expected {
        return Err("Damaged project backup. No files restored.".into());
    }
    Ok(())
}

pub(super) fn valid_path(name: &str) -> bool {
    !name.contains('\\')
        && name.split('/').all(|part| {
            !part.is_empty()
                && part != "."
                && part != ".."
                && !part.contains(':')
                && !part.contains('\0')
        })
}

pub(super) fn restore(db: &mut Connection, project: &str) -> Result<bool> {
    let root = Path::new(project);
    let dir = root.join(".oneminute");
    match fs::symlink_metadata(&dir) {
        Ok(m) if m.is_dir() => return Ok(false),
        Ok(_) => return Err("Cannot restore over a file or symlink at .oneminute.".into()),
        Err(e) if e.kind() == io::ErrorKind::NotFound => (),
        Err(e) => return Err(e.into()),
    }
    let tx = db.transaction()?;
    let owner = tx
        .query_row(
            "SELECT identity FROM projects WHERE project=?1",
            [project],
            |r| r.get::<_, String>(0),
        )
        .optional()?;
    if owner.as_ref() != Some(&identity(root)?) {
        return Ok(false);
    }
    let mut statement=tx.prepare("SELECT name,objects.id,digest FROM files JOIN objects ON object=objects.id WHERE project=?1")?;
    let mut rows = statement.query([project])?;
    let Some(mut row) = rows.next()? else {
        return Ok(false);
    };
    let stage = tempfile::Builder::new()
        .prefix(".build-restore-")
        .tempdir_in(root)?;
    loop {
        let name: String = row.get(0)?;
        if !valid_path(&name) {
            return Err("Unsafe project backup path.".into());
        }
        let target = stage.path().join(name);
        fs::create_dir_all(target.parent().ok_or("Invalid backup path")?)?;
        let mut output = fs::File::create_new(&target)?;
        let blob = tx.blob_open("main", "objects", "data", row.get(1)?, true)?;
        unpack(blob, &row.get::<_, Vec<u8>>(2)?, &mut output)?;
        output.sync_all()?;
        match rows.next()? {
            Some(next) => row = next,
            None => break,
        }
    }
    publish(stage.path(), &dir)?;
    Ok(true)
}

#[derive(Default)]
pub struct Monitor {
    active: Mutex<Option<Subscription>>,
    pub status: Arc<Mutex<Option<String>>>,
}
struct Subscription {
    worker: Option<std::thread::JoinHandle<()>>,
    stop: Arc<std::sync::atomic::AtomicBool>,
    wake: mpsc::SyncSender<()>,
}
impl Drop for Subscription {
    fn drop(&mut self) {
        self.stop.store(true, std::sync::atomic::Ordering::Release);
        let _ = self.wake.try_send(());
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}
fn sync(path: &Path, project: &str, include_index: bool) -> Result<()> {
    let _guard = SYNC.lock().map_err(|_| "Backup unavailable")?;
    let root = Path::new(project).join(".oneminute");
    if !root.try_exists()? {
        return Ok(());
    }
    checkpoint(&mut open(path)?, project, include_index)
}
impl Monitor {
    pub fn select(&self, app: &tauri::AppHandle, project: &str) -> Result<()> {
        self.watch(location(app)?, project)
    }
    pub(super) fn watch(&self, path: PathBuf, project: &str) -> Result<()> {
        let root = Path::new(project).join(".oneminute");
        if path.starts_with(&root) {
            return Err("Cannot back up the storage directory into itself".into());
        }
        let mut active = self.active.lock().unwrap();
        {
            let _guard = SYNC.lock().map_err(|_| "Backup unavailable")?;
            if !root.try_exists()? {
                restore(&mut open(&path)?, project)?;
            } else {
                identity(&root)?;
            }
        }
        active.take();
        *self.status.lock().unwrap() = None;
        let (send, receive) = mpsc::sync_channel(1);
        let wake = send.clone();
        // FSEvents reports canonical paths (including /private/var on macOS).
        let watched = fs::canonicalize(project)?.join(".oneminute");
        let mut watcher =
            notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
                if let Ok(event) = event
                    && !event.need_rescan()
                    && (event.kind.is_access()
                        || !event.paths.iter().any(|p| {
                            p.strip_prefix(&watched).is_ok_and(|rel| {
                                !rel.components()
                                    .any(|c| skipped(&c.as_os_str().to_string_lossy()))
                            })
                        }))
                {
                    return;
                }
                let _ = send.try_send(());
            })
            .ok();
        // A fresh project may not have a metadata directory until the first board is opened.
        let mut watching = root.try_exists()?;
        if watching {
            *self.status.lock().unwrap() = sync(&path, project, true).err().map(|e| e.to_string());
        }
        if watching && let Some(w) = watcher.as_mut() {
            let _ = w.watch(&root, RecursiveMode::Recursive);
        }
        let stop = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let closing = stop.clone();
        let status = self.status.clone();
        let project = project.to_owned();

        let worker = std::thread::Builder::new()
            .name("project-backup".into())
            .spawn(move || {
                // The intelligence index can change several times per second.
                // Coalesce its snapshots separately from user document saves.
                let mut last_index = std::time::Instant::now();
                let interval = Duration::from_secs(60);
                let mut retry = false;
                loop {
                    // Also reconcile periodically. FSEvents can coalesce or drop writes
                    // shortly after a new directory is registered. Some filesystems
                    // never support notifications at all.
                    let delay = Duration::from_secs(if retry || !watching { 3 } else { 15 });
                    let _ = receive.recv_timeout(delay);
                    if !closing.load(std::sync::atomic::Ordering::Acquire) {
                        std::thread::sleep(Duration::from_millis(400));
                    }
                    let _ = receive.try_recv();
                    if closing.load(std::sync::atomic::Ordering::Acquire) {
                        break;
                    }
                    if !watching && identity(&root).is_ok() {
                        watching = true;
                        if let Some(w) = watcher.as_mut() {
                            let _ = w.watch(&root, RecursiveMode::Recursive);
                        }
                    } else if watching && !root.is_dir() {
                        watching = false;
                        if let Some(w) = watcher.as_mut() {
                            let _ = w.unwatch(&root);
                        }
                    }
                    let include_index = retry || last_index.elapsed() >= interval;
                    let result = sync(&path, &project, include_index);
                    if include_index {
                        last_index = std::time::Instant::now();
                    }
                    retry = result.is_err();
                    *status.lock().unwrap() = result.err().map(|e| e.to_string());
                }
                // A change may not have reached the filesystem watcher before window close.
                if let Err(error) = sync(&path, &project, true) {
                    *status.lock().unwrap() = Some(error.to_string());
                    eprintln!("Could not finish project backup: {error}");
                }
            })?;
        let _ = wake.try_send(());
        *active = Some(Subscription {
            stop,
            wake,
            worker: Some(worker),
        });
        Ok(())
    }
}
