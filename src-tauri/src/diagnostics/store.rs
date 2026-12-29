//! Reports wait on disk, because most of them are written by a process that is about to end.
use super::{event::{Event, Phase}, system};
use aws_lc_rs::{rand::SystemRandom, signature::Ed25519KeyPair};
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, File, OpenOptions},
    io::{self, Read, Write},
    path::{Path, PathBuf},
};

const QUEUED: usize = 200;
const KEPT_DAYS: i64 = 7;
const BATCH_EVENTS: usize = 20;
const BATCH_BYTES: usize = 16 * 1024;
/// A panic already described how this session ended.
pub const REPORTED: &str = "reported";

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Serialize)]
pub struct Settings {
    pub enabled: bool,
    /// The user has seen what is sent. Until then, reports only wait on this computer.
    pub noticed: bool,
}

#[derive(Clone)]
pub struct Store(PathBuf);

pub struct Ended {
    pub version: String,
    pub phase: Phase,
    pub reported: bool,
}

/// The file stays locked while Build runs. The system releases the lock however the process ends.
pub struct Session {
    file: File,
    path: PathBuf,
}
impl Session {
    pub fn note(&mut self, line: &str) {
        let _ = self.file.write_all(format!("{line}\n").as_bytes());
    }
    pub fn close(self) {
        // Still locked, so that another Build cannot take it for a crash.
        let _ = fs::remove_file(&self.path);
        system::forget_termination();
    }
}

#[derive(Deserialize, Serialize)]
struct Header {
    version: String,
    boot: Option<i64>,
}

/// Known before Tauri starts, and the same folder that Tauri uses.
fn directory() -> Option<PathBuf> {
    if cfg!(feature = "e2e") {
        return Some(PathBuf::from(std::env::var_os("BUILD_E2E_DIR")?).join("diagnostics"));
    }
    Some(dirs::data_local_dir()?.join(IDENTIFIER).join(if cfg!(debug_assertions) { "diagnostics-development" } else { "diagnostics" }))
}
const IDENTIFIER: &str = "com.oneminutestack.build";

fn write(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let mut file = tempfile::NamedTempFile::new_in(path.parent().ok_or(io::ErrorKind::NotFound)?)?;
    file.write_all(bytes)?;
    file.persist(path)?;
    Ok(())
}
fn small(path: &Path) -> io::Result<Vec<u8>> {
    let mut bytes = Vec::new();
    File::open(path)?.take(8192).read_to_end(&mut bytes)?;
    Ok(bytes)
}
fn json_files(directory: &Path) -> Vec<PathBuf> {
    let mut files: Vec<_> = fs::read_dir(directory).into_iter().flatten().flatten()
        .map(|entry| entry.path())
        .filter(|path| path.extension().is_some_and(|extension| extension == "json"))
        .collect();
    files.sort();
    files
}

impl Store {
    pub fn open() -> Option<Self> {
        Self::at(directory()?)
    }
    fn at(directory: PathBuf) -> Option<Self> {
        for folder in ["queue", "sessions"] {
            fs::create_dir_all(directory.join(folder)).ok()?;
        }
        Some(Self(directory))
    }

    pub fn settings(&self) -> Settings {
        match small(&self.0.join("settings.json")) {
            Ok(bytes) => serde_json::from_slice(&bytes).ok(),
            // Development builds do not report unless somebody turns it on.
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                let released = !cfg!(debug_assertions) || cfg!(feature = "e2e");
                Some(Settings { enabled: released, noticed: !released })
            }
            Err(_) => None,
        }
        // An unreadable choice must not turn reports back on.
        .unwrap_or(Settings { enabled: false, noticed: true })
    }
    pub fn set_settings(&self, settings: Settings) -> io::Result<()> {
        write(&self.0.join("settings.json"), &serde_json::to_vec(&settings)?)
    }
    /// Turning reports off also removes what was not sent and the key behind it.
    pub fn clear(&self) {
        for path in json_files(&self.0.join("queue")) {
            let _ = fs::remove_file(path);
        }
        let _ = fs::remove_file(self.0.join("key"));
        self.set_installing(false);
    }

    pub fn add(&self, event: &Event) -> bool {
        let queue = self.0.join("queue");
        json_files(&queue).len() < QUEUED
            && serde_json::to_vec(event).is_ok_and(|bytes| {
                write(&queue.join(format!("{:013}-{}.json", chrono::Utc::now().timestamp_millis(), event.id)), &bytes).is_ok()
            })
    }
    /// The oldest waiting reports. Files that are too old or damaged are removed.
    pub fn batch(&self, limit: usize) -> Vec<(PathBuf, Event)> {
        let oldest = chrono::Utc::now().timestamp_millis() - KEPT_DAYS * 86_400_000;
        let (mut batch, mut size) = (Vec::new(), 0);
        for path in json_files(&self.0.join("queue")) {
            let written = path.file_name().and_then(|name| name.to_str()).and_then(|name| name.split('-').next()?.parse::<i64>().ok());
            let event = small(&path).ok().and_then(|bytes| Some((bytes.len(), serde_json::from_slice(&bytes).ok()?)));
            let Some((length, event)) = event.filter(|_| written.is_some_and(|written| written >= oldest)) else {
                let _ = fs::remove_file(path);
                continue;
            };
            if batch.len() >= limit.min(BATCH_EVENTS) || size + length > BATCH_BYTES {
                break;
            }
            size += length;
            batch.push((path, event));
        }
        batch
    }

    pub fn open_session(&self, phase: Phase) -> Option<Session> {
        let folder = self.0.join("sessions");
        let name = crate::installation_auth::random_id().ok()?;
        let (temporary, path) = (folder.join(format!("{name}.tmp")), folder.join(format!("{name}.json")));
        let file = OpenOptions::new().create_new(true).read(true).append(true).open(&temporary).ok()?;
        // Locked before other processes can see it under its final name.
        let locked = file.try_lock().is_ok();
        let mut session = Session { file, path };
        let header = Header { version: env!("CARGO_PKG_VERSION").into(), boot: system::boot_time() };
        session.note(&serde_json::to_string(&header).ok()?);
        session.note(phase.name());
        if !locked || fs::rename(&temporary, &session.path).is_err() {
            let _ = fs::remove_file(temporary);
            return None;
        }
        system::remove_on_termination(&session.path);
        Some(session)
    }
    /// Sessions that ended without closing. Each one is returned once, to a single process.
    pub fn ended_sessions(&self) -> Vec<Ended> {
        json_files(&self.0.join("sessions")).into_iter().filter_map(|path| {
            let mut file = OpenOptions::new().read(true).write(true).open(&path).ok()?;
            file.try_lock().ok()?; // another Build is running
            let mut text = String::new();
            let read = Read::by_ref(&mut file).take(8192).read_to_string(&mut text);
            fs::remove_file(&path).ok()?;
            read.ok()?;
            let mut lines = text.lines();
            let header: Header = serde_json::from_str(lines.next()?).ok()?;
            // The computer was switched off or lost power. That says nothing about Build.
            if let (Some(then), Some(now)) = (header.boot, system::boot_time())
                && (then - now).abs() > 60
            {
                return None;
            }
            let notes: Vec<_> = lines.collect();
            Some(Ended {
                version: header.version,
                phase: notes.iter().rev().find_map(|line| Phase::named(line)).unwrap_or(Phase::Launch),
                reported: notes.contains(&REPORTED),
            })
        }).collect()
    }

    pub fn set_installing(&self, active: bool) {
        let path = self.0.join("update.json");
        let _ = if active { write(&path, format!("\"{}\"", env!("CARGO_PKG_VERSION")).as_bytes()) } else { fs::remove_file(path) };
    }
    /// The last session started an installation, and this is still the same version.
    pub fn installation_failed(&self) -> bool {
        let path = self.0.join("update.json");
        let from = small(&path).ok().and_then(|bytes| serde_json::from_slice::<String>(&bytes).ok());
        let _ = fs::remove_file(path);
        from.is_some_and(|version| version == env!("CARGO_PKG_VERSION"))
    }

    pub fn key(&self) -> Result<Ed25519KeyPair, &'static str> {
        let path = self.0.join("key");
        if !path.exists() {
            let key = Ed25519KeyPair::generate_pkcs8(&SystemRandom::new()).map_err(|_| "key-generation")?;
            // Temporary files are created for their owner only, and an existing key always wins.
            let mut file = tempfile::NamedTempFile::new_in(&self.0).map_err(|_| "credential-store")?;
            file.write_all(key.as_ref()).map_err(|_| "credential-store")?;
            let _ = file.persist_noclobber(&path);
        }
        let bytes = zeroize::Zeroizing::new(small(&path).map_err(|_| "credential-access")?);
        Ed25519KeyPair::from_pkcs8(&bytes).map_err(|_| {
            // Only this key can be replaced: nothing but reports depends on it.
            let _ = fs::remove_file(&path);
            "credential-key"
        })
    }
}

#[cfg(test)]
mod tests {
    use super::{super::event::{Details, Kind, Role}, *};
    use aws_lc_rs::signature::KeyPair;

    fn store() -> (tempfile::TempDir, Store) {
        let directory = tempfile::tempdir().unwrap();
        let store = Store::at(directory.path().join("diagnostics")).unwrap();
        (directory, store)
    }
    fn event() -> Event {
        Event::new(Kind::Session, "panic", Details::default(), Role::App, Phase::Ready).unwrap()
    }

    /// Other tests start programs, which hold copies of open files for a moment.
    fn after_crash(store: &Store) -> Vec<Ended> {
        for _ in 0..200 {
            let ended = store.ended_sessions();
            if !ended.is_empty() {
                return ended;
            }
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        Vec::new()
    }

    #[test]
    fn uses_the_folder_of_the_app() {
        let config: serde_json::Value = serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
        assert_eq!(config["identifier"], IDENTIFIER);
    }

    #[test]
    fn a_damaged_choice_never_turns_reports_on() {
        let (_directory, store) = store();
        for enabled in [true, false] {
            let settings = Settings { enabled, noticed: true };
            store.set_settings(settings).unwrap();
            assert_eq!(store.settings(), settings);
        }
        for damaged in ["", "{", "{\"enabled\":true}"] {
            fs::write(store.0.join("settings.json"), damaged).unwrap();
            assert!(!store.settings().enabled);
        }
    }

    #[test]
    fn the_queue_is_limited_and_survives_damaged_files() {
        let (_directory, store) = store();
        let events: Vec<_> = (0..QUEUED + 5).map(|_| event()).collect();
        assert_eq!(events.iter().filter(|event| store.add(event)).count(), QUEUED);
        assert_eq!(store.batch(usize::MAX).len(), BATCH_EVENTS);
        assert_eq!(store.batch(1).len(), 1);

        store.clear();
        let queue = store.0.join("queue");
        assert!(store.add(&event()));
        let old = chrono::Utc::now().timestamp_millis() - (KEPT_DAYS + 1) * 86_400_000;
        fs::write(queue.join(format!("{old:013}-a.json")), serde_json::to_vec(&event()).unwrap()).unwrap();
        fs::write(queue.join("0-damaged.json"), "{").unwrap();
        assert_eq!(store.batch(20).len(), 1);
        assert_eq!(json_files(&queue).len(), 1);
    }

    #[test]
    fn finds_sessions_that_did_not_close() {
        let (_directory, store) = store();
        let mut running = store.open_session(Phase::Launch).unwrap();
        assert!(store.ended_sessions().is_empty(), "a running Build is not a crash");
        running.note("window");
        drop(running); // releases the lock without closing
        let ended = after_crash(&store);
        assert_eq!(ended.len(), 1);
        assert!(ended[0].phase == Phase::Window && !ended[0].reported && ended[0].version == env!("CARGO_PKG_VERSION"));
        assert!(store.ended_sessions().is_empty(), "reported once");

        let mut panicked = store.open_session(Phase::Ready).unwrap();
        panicked.note(REPORTED);
        drop(panicked);
        assert!(after_crash(&store)[0].reported);

        store.open_session(Phase::Ready).unwrap().close();
        assert!(store.ended_sessions().is_empty());
    }

    #[test]
    fn a_restart_of_the_computer_is_not_a_crash() {
        let (_directory, store) = store();
        let Some(boot) = system::boot_time() else { return };
        let header = serde_json::to_string(&Header { version: "0.1.2".into(), boot: Some(boot - 3600) }).unwrap();
        fs::write(store.0.join("sessions/a.json"), format!("{header}\nready\n")).unwrap();
        assert!(store.ended_sessions().is_empty());
    }

    #[test]
    fn an_installation_must_change_the_version() {
        let (_directory, store) = store();
        assert!(!store.installation_failed());
        store.set_installing(true);
        assert!(store.installation_failed());
        assert!(!store.installation_failed(), "reported once");
        fs::write(store.0.join("update.json"), "\"0.0.1\"").unwrap();
        assert!(!store.installation_failed());
    }

    #[test]
    fn the_key_is_private_stable_and_replaceable() {
        let (_directory, store) = store();
        let public = |store: &Store| store.key().map(|key| key.public_key().as_ref().to_vec());
        let first = public(&store).unwrap();
        assert_eq!(public(&store).unwrap(), first);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(store.0.join("key")).unwrap().permissions().mode() & 0o777, 0o600);
        }
        fs::write(store.0.join("key"), "damaged").unwrap();
        assert!(public(&store).is_err());
        assert_ne!(public(&store).unwrap(), first);
        store.clear();
        assert!(!store.0.join("key").exists());
    }
}
