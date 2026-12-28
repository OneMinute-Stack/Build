//! Build-owned state. Native provider transcripts remain in their own stores.
mod manager;
mod transfer;
pub use transfer::*;
mod project;
mod trust;
pub(crate) use trust::require_project_trust;
#[cfg(test)]
mod tests;

use rusqlite::{Connection, params};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    time::Duration,
};
use tauri::Manager;

pub use manager::*;
pub use project::Monitor;
type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;

fn location(app: &tauri::AppHandle) -> Result<PathBuf> {
    let mut root = app.path().app_local_data_dir()?;
    if cfg!(debug_assertions) {
        root.push("development");
    }
    Ok(root.join("storage").join("build.sqlite"))
}

fn open(path: &Path) -> Result<Connection> {
    let parent = path.parent().ok_or("Missing database directory")?;
    let mut builder = fs::DirBuilder::new();
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
    builder.recursive(true).create(parent)?;
    let db = Connection::open(path)?;
    db.busy_timeout(Duration::from_secs(15))?;
    db.execute_batch("PRAGMA foreign_keys=ON; PRAGMA secure_delete=ON;")?;
    match db.query_row("PRAGMA user_version", [], |row| row.get::<_, i32>(0))? {
        0 => db.execute_batch("
            PRAGMA auto_vacuum=INCREMENTAL;
            PRAGMA journal_mode=WAL;
            BEGIN IMMEDIATE;
            CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL, updated INTEGER NOT NULL);
            CREATE TABLE IF NOT EXISTS projects(project TEXT PRIMARY KEY, identity TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS objects(id INTEGER PRIMARY KEY, digest BLOB UNIQUE NOT NULL, data BLOB NOT NULL);
            CREATE TABLE IF NOT EXISTS files(
                project TEXT NOT NULL, name TEXT NOT NULL, stamp TEXT NOT NULL,
                object INTEGER REFERENCES objects(id), updated INTEGER NOT NULL,
                PRIMARY KEY(project,name)
            ) WITHOUT ROWID;
            CREATE INDEX IF NOT EXISTS file_objects ON files(object);
            PRAGMA user_version=1;
            COMMIT;")?,
        1 => (),
        _ => return Err("This database requires a newer version of Build.".into()),
    }
    Ok(db)
}

async fn run<T: Send + 'static>(
    app: tauri::AppHandle,
    task: impl FnOnce(&mut Connection) -> Result<T> + Send + 'static,
) -> std::result::Result<T, String> {
    tokio::task::spawn_blocking(move || task(&mut open(&location(&app)?)?))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

fn valid_key(key: &str) -> bool {
    key.starts_with("oms.")
        || key.starts_with("build.chat.")
        || matches!(
            key,
            "oneminute-build.recent-projects" | "build.coding.approvals.v1"
        )
}
fn update(db: &Connection, key: &str, value: Option<&str>) -> Result<()> {
    if !valid_key(key) {
        return Err("Unknown Build preference".into());
    }
    if let Some(value) = value {
        db.execute("INSERT INTO settings VALUES(?1,?2,cast(unixepoch('subsec')*1000 AS INTEGER)) ON CONFLICT(key)
            DO UPDATE SET value=excluded.value,updated=max(updated+1,excluded.updated) WHERE value<>excluded.value",params![key,value])?;
    } else {
        db.execute("DELETE FROM settings WHERE key=?1", [key])?;
    }
    Ok(())
}

#[tauri::command]
pub async fn storage_load(
    app: tauri::AppHandle,
    legacy: HashMap<String, String>,
    pending: HashMap<String, Option<String>>,
) -> std::result::Result<HashMap<String, String>, String> {
    run(app, move |db| load(db, legacy, pending)).await
}
fn load(
    db: &mut Connection,
    legacy: HashMap<String, String>,
    pending: HashMap<String, Option<String>>,
) -> Result<HashMap<String, String>> {
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    // Import only once. A stale WebKit cache must never resurrect deleted rows.
    if tx.query_row("PRAGMA application_id", [], |r| r.get::<_, i32>(0))? == 0 {
        for (key, value) in legacy {
            if valid_key(&key) {
                update(&tx, &key, Some(&value))?;
            }
        }
        tx.execute_batch("PRAGMA application_id=0x4f4d4201")?;
    }
    for (key, value) in pending {
        update(&tx, &key, value.as_deref())?;
    }
    let rows = tx
        .prepare("SELECT key,value FROM settings")?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<rusqlite::Result<HashMap<_, _>>>()?;
    tx.commit()?;
    Ok(rows)
}

#[tauri::command]
pub async fn storage_write(
    app: tauri::AppHandle,
    key: String,
    value: Option<String>,
) -> std::result::Result<(), String> {
    run(app, move |db| update(db, &key, value.as_deref())).await
}

fn collect(db: &Connection) -> Result<()> {
    db.execute(
        "DELETE FROM objects WHERE NOT EXISTS(SELECT 1 FROM files WHERE object=objects.id)",
        [],
    )?;
    Ok(())
}
