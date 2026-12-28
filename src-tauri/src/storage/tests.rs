use super::manager::{Record, delete, list, preview};
use super::project::{restore, snapshot};
use super::*;

#[test]
fn backup_round_trip_and_workspace_priority() -> Result<()> {
    let root = tempfile::tempdir()?;
    let mut db = open(&root.path().join("local/build.sqlite"))?;
    let project = root.path().to_str().unwrap();
    let dir = root.path().join(".oneminute");
    assert!(!restore(&mut db, project)?);
    fs::create_dir_all(dir.join("designs"))?;
    fs::create_dir_all(dir.join("research/images"))?;
    fs::write(dir.join("designs/a.json"), b"first")?;
    fs::write(dir.join("research/images/b.png"), [0, 1, 2, 255])?;
    fs::write(dir.join("research/.session.json"), b"first")?;
    snapshot(&mut db, project)?;
    assert_eq!(
        db.query_row("SELECT count(*) FROM objects", [], |r| r.get::<_, i32>(0))?,
        2
    );
    fs::write(dir.join("designs/a.json"), b"changed on disk")?;
    fs::remove_file(dir.join("research/.session.json"))?;
    assert!(!restore(&mut db, project)?);
    snapshot(&mut db, project)?;
    fs::remove_dir_all(&dir)?;
    assert!(snapshot(&mut db, project).is_err());
    drop(db);
    let mut db = open(&root.path().join("local/build.sqlite"))?;
    assert!(restore(&mut db, project)?);
    assert_eq!(fs::read(dir.join("designs/a.json"))?, b"changed on disk");
    assert_eq!(fs::read(dir.join("research/images/b.png"))?, [0, 1, 2, 255]);
    assert!(!dir.join("research/.session.json").exists());
    assert!(!restore(&mut db, project)?);
    Ok(())
}

#[test]
fn manager_preview_and_confirmed_delete() -> Result<()> {
    let root = tempfile::tempdir()?;
    let db_path = root.path().join("private/build.sqlite");
    let mut db = open(&db_path)?;
    let project = root.path().to_str().unwrap();
    let dir = root.path().join(".oneminute");
    fs::create_dir_all(dir.join("designs"))?;
    fs::write(dir.join("designs/test.json"), "a document")?;
    snapshot(&mut db, project)?;
    update(&db, "oms.ide.preferences.v1", Some("{}"))?;
    let page = list(&mut db, "", "", "size", 0)?;
    assert_eq!(page["count"], 2);
    let rows: Vec<Record> = serde_json::from_value(page["rows"].clone())?;
    assert_eq!(preview(&db, &rows[0])?["text"], "a document");
    delete(&mut db, &rows)?;
    snapshot(&mut db, project)?;
    assert_eq!(list(&mut db, "", "", "size", 0)?["count"], 0);
    assert!(dir.join("designs/test.json").exists());
    fs::write(dir.join("designs/test.json"), "a new version")?;
    snapshot(&mut db, project)?;
    assert_eq!(
        list(&mut db, "test", "Design backups", "name", 0)?["count"],
        1
    );
    assert!(delete(&mut db, &rows).is_err());
    Ok(())
}

#[test]
fn corrupt_backup_never_publishes_a_partial_folder() -> Result<()> {
    let root = tempfile::tempdir()?;
    let mut db = open(&root.path().join("private/build.sqlite"))?;
    let project = root.path().to_str().unwrap();
    let dir = root.path().join(".oneminute");
    fs::create_dir(&dir)?;
    fs::write(dir.join("a"), "first")?;
    fs::write(dir.join("b"), "second")?;
    snapshot(&mut db, project)?;
    fs::remove_dir_all(&dir)?;
    db.execute("UPDATE objects SET data=zeroblob(50) WHERE id=2", [])?;
    assert!(restore(&mut db, project).is_err());
    assert!(!dir.exists());
    db.execute("UPDATE files SET name='../escape' WHERE name='a'", [])?;
    assert!(restore(&mut db, project).is_err());
    assert!(!root.path().join("escape").exists());
    Ok(())
}

#[test]
fn copies_committed_sqlite_wal_and_skips_links() -> Result<()> {
    let root = tempfile::tempdir()?;
    let mut db = open(&root.path().join("private/build.sqlite"))?;
    let project = root.path().to_str().unwrap();
    let dir = root.path().join(".oneminute");
    fs::create_dir(&dir)?;
    #[cfg(unix)]
    std::os::unix::fs::symlink(root.path().join("private"), dir.join("link"))?;
    let live = Connection::open(dir.join("changes.sqlite"))?;
    live.execute_batch(
        "PRAGMA journal_mode=WAL; CREATE TABLE notes(id INTEGER); INSERT INTO notes VALUES(42);",
    )?;
    snapshot(&mut db, project)?;
    drop(live);
    fs::remove_dir_all(&dir)?;
    assert!(restore(&mut db, project)?);
    assert!(!dir.join("link").exists());
    let recovered = Connection::open(dir.join("changes.sqlite"))?;
    assert_eq!(
        recovered.query_row("SELECT id FROM notes", [], |r| r.get::<_, i64>(0))?,
        42
    );
    Ok(())
}

#[test]
fn migration_is_once_only_and_recovers_uncommitted_writes() -> Result<()> {
    let root = tempfile::tempdir()?;
    let mut db = open(&root.path().join("private/build.sqlite"))?;
    let key = "build.chat.threads./fixture";
    let legacy = HashMap::from([
        (key.to_string(), "first".to_string()),
        ("unrelated".to_string(), "secret".to_string()),
    ]);
    let initial = load(&mut db, legacy.clone(), HashMap::new())?;
    assert_eq!(initial.len(), 1);
    assert_eq!(initial[key], "first");
    let rows: Vec<Record> =
        serde_json::from_value(list(&mut db, "", "", "date", 0)?["rows"].clone())?;
    update(&db, key, Some("other"))?;
    assert!(delete(&mut db, &rows).is_err());
    let recovered = load(
        &mut db,
        legacy.clone(),
        HashMap::from([(key.to_string(), Some("recovered".to_string()))]),
    )?;
    assert_eq!(recovered[key], "recovered");
    update(&db, key, None)?;
    assert!(load(&mut db, legacy, HashMap::new())?.is_empty());
    Ok(())
}

#[test]
fn watch_flushes_edits_and_restores_only_same_project() -> Result<()> {
    let fixture = tempfile::tempdir()?;
    let project = fixture.path().join("workspace");
    let root = project.to_str().unwrap();
    let dir = project.join(".oneminute");
    let path = fixture.path().join("data/build.sqlite");
    fs::create_dir_all(&dir)?;
    let monitor = Monitor::default();
    fs::write(dir.join("note"), "older")?;
    monitor.watch(path.clone(), root)?;
    fs::write(dir.join("note"), "last edit")?;
    drop(monitor);
    fs::remove_dir_all(&dir)?;
    let opened = Monitor::default();
    opened.watch(path.clone(), root)?;
    assert_eq!(fs::read(dir.join("note"))?, b"last edit");
    drop(opened);
    fs::rename(&project, fixture.path().join("previous"))?;
    fs::create_dir(&project)?;
    assert!(!restore(&mut open(&path)?, root)?);
    assert!(!dir.exists());
    Ok(())
}

#[test]
fn workspace_created_after_open_is_protected_while_running() -> Result<()> {
    let fixture = tempfile::tempdir()?;
    let workspace = fixture.path().join("project");
    fs::create_dir(&workspace)?;
    let project = workspace.to_str().unwrap();
    let path = fixture.path().join("data/build.sqlite");
    let dir = workspace.join(".oneminute");
    let monitor = Monitor::default();
    monitor.watch(path.clone(), project)?;
    assert!(!dir.exists());
    fs::create_dir_all(dir.join("research"))?;
    fs::write(dir.join("research/board.json"), "first board")?;
    let mut db = open(&path)?;
    let deadline = std::time::Instant::now() + Duration::from_secs(22);
    for version in ["first board", "updated from another editor"] {
        if version != "first board" {
            fs::write(dir.join("research/board.json"), version)?;
        }
        loop {
            let page = list(&mut db, "board.json", "", "date", 0)?;
            let rows: Vec<Record> = serde_json::from_value(page["rows"].clone())?;
            if let Some(row) = rows.first()
                && preview(&db, row)?["text"] == version
            {
                break;
            }
            assert!(
                std::time::Instant::now() < deadline,
                "Background snapshot was not updated"
            );
            std::thread::sleep(Duration::from_millis(100));
        }
    }
    fs::remove_dir_all(&dir)?;
    drop(monitor);
    assert!(!dir.exists());
    assert!(restore(&mut db, project)?);
    assert_eq!(
        fs::read(dir.join("research/board.json"))?,
        b"updated from another editor"
    );
    Ok(())
}
