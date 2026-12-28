//! A user-requested snapshot is independent of the live SQLite WAL.
//! Import only missing records, never replace a project or grant permissions.
use super::*;

fn export(db: &Connection, path: &Path) -> Result<()> {
    let parent = path.parent().ok_or("Choose a local backup location.")?;
    if path.try_exists()? || path.components().any(|c| c.as_os_str() == ".oneminute") {
        return Err("Choose a new file outside .oneminute.".into());
    }
    let stage = tempfile::NamedTempFile::new_in(parent)?;
    db.backup("main", stage.path(), None)?;
    {
        let copy = Connection::open(stage.path())?;
        copy.execute_batch("PRAGMA journal_mode=DELETE; DROP TABLE IF EXISTS trusted_projects; DELETE FROM settings WHERE key='build.coding.approvals.v1'; VACUUM;")?;
    }
    stage.as_file().sync_all()?;
    stage.persist_noclobber(path)?;
    Ok(())
}

fn import(db: &mut Connection, path: &Path) -> Result<usize> {
    let source = Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    source.execute_batch("PRAGMA trusted_schema=OFF; BEGIN;")?;
    let check = |sql: &str| source.query_row(sql, [], |row| row.get::<_, i32>(0));
    if check("PRAGMA application_id")? != 0x4f4d4201
        || check("PRAGMA user_version")? != 1
        || source.query_row("PRAGMA quick_check", [], |row| row.get::<_, String>(0))? != "ok"
    {
        return Err("Select a valid Build database backup.".into());
    }
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let mut count = 0;
    let mut preferences = source.prepare("SELECT key,value,updated FROM settings")?;
    let mut records = preferences.query([])?;
    while let Some(row) = records.next()? {
        let key = row.get::<_, String>(0)?;
        if !valid_key(&key) || key == "build.coding.approvals.v1" {
            continue;
        }
        count += tx.execute(
            "INSERT OR IGNORE INTO settings VALUES(?1,?2,?3)",
            params![key, row.get::<_, String>(1)?, row.get::<_, i64>(2)?],
        )?;
    }
    let mut files = source.prepare(
        "SELECT project,identity,name,stamp,updated,objects.id,digest,length(data)
        FROM files JOIN projects USING(project) JOIN objects ON files.object=objects.id",
    )?;
    let mut records = files.query([])?;
    while let Some(row) = records.next()? {
        let project = row.get::<_, String>(0)?;
        let owner = row.get::<_, String>(1)?;
        let name = row.get::<_, String>(2)?;
        if !Path::new(&project).is_absolute() || !project::valid_path(&name) {
            return Err("Invalid backup entry".into());
        }
        tx.execute(
            "INSERT OR IGNORE INTO projects VALUES(?1,?2)",
            params![project, owner],
        )?;
        let skip: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM projects WHERE project=?1 AND identity<>?2)
            OR EXISTS(SELECT 1 FROM files WHERE project=?1 AND name=?3 AND object IS NOT NULL)",
            params![project, owner, name],
            |r| r.get(0),
        )?;
        if skip {
            continue;
        }
        let digest = row.get::<_, Vec<u8>>(6)?;
        let size = row.get::<_, i64>(7)?;
        if tx.execute(
            "INSERT OR IGNORE INTO objects(digest,data) VALUES(?1,zeroblob(?2))",
            params![digest, size],
        )? != 0
        {
            let mut src = source.blob_open("main", "objects", "data", row.get(5)?, true)?;
            project::unpack(&mut src, &digest, std::io::sink())?;
            std::io::Seek::rewind(&mut src)?;
            let mut dest =
                tx.blob_open("main", "objects", "data", tx.last_insert_rowid(), false)?;
            if std::io::copy(&mut src, &mut dest)? != size as u64 {
                return Err("Incomplete backup file.".into());
            }
            dest.close()?;
        }
        count += tx.execute(
            "INSERT OR REPLACE INTO files SELECT ?1,?2,?3,id,?4 FROM objects WHERE digest=?5",
            params![
                project,
                name,
                row.get::<_, String>(3)?,
                row.get::<_, i64>(4)?,
                digest
            ],
        )?;
    }
    tx.commit()?;
    Ok(count)
}

#[tauri::command]
pub async fn storage_transfer(
    app: tauri::AppHandle,
    window: tauri::Window,
    restore: bool,
) -> std::result::Result<Option<usize>, String> {
    let name = (!restore).then(|| format!("Build-{}.sqlite", chrono::Local::now().format("%Y%m%d-%H%M%S")));
    let Some(path) = crate::native_ui::pick_database(&app, &window, name).await? else {
        return Ok(None);
    };
    run(app, move |db| {
        if restore {
            Ok(Some(import(db, &path)?))
        } else {
            export(db, &path)?;
            Ok(Some(0))
        }
    })
    .await
}

#[test]
fn portable_backup_preserves_current_data_and_excludes_grants() -> Result<()> {
    let root = tempfile::tempdir()?;
    let project = root.path().to_str().unwrap();
    let mut first = open(&root.path().join("first/build.sqlite"))?;
    load(&mut first, HashMap::new(), HashMap::new())?;
    update(&first, "oms.ide.preferences.v1", Some("older"))?;
    update(&first, "build.coding.approvals.v1", Some("approval"))?;
    fs::create_dir(root.path().join(".oneminute"))?;
    fs::write(root.path().join(".oneminute/note"), "original")?;
    project::snapshot(&mut first, project)?;
    first.execute_batch("CREATE TABLE trusted_projects(path TEXT PRIMARY KEY, identity TEXT NOT NULL);
        INSERT INTO trusted_projects VALUES('local', 'approved');")?;
    let path = root.path().join("saved.sqlite");
    export(&first, &path)?;
    let exported = Connection::open(&path)?;
    assert!(!exported.table_exists(None, "trusted_projects")?);
    assert!(first.table_exists(None, "trusted_projects")?);
    drop(exported);
    assert!(export(&first, &path).is_err());
    let mut second = open(&root.path().join("second/build.sqlite"))?;
    update(&second, "oms.ide.preferences.v1", Some("newer"))?;
    assert_eq!(import(&mut second, &path)?, 1);
    assert_eq!(import(&mut second, &path)?, 0);
    let data = load(&mut second, HashMap::new(), HashMap::new())?;
    assert_eq!(data["oms.ide.preferences.v1"], "newer");
    assert!(!data.contains_key("build.coding.approvals.v1"));
    fs::remove_dir_all(root.path().join(".oneminute"))?;
    assert!(project::restore(&mut second, project)?);
    assert_eq!(fs::read(root.path().join(".oneminute/note"))?, b"original");
    Ok(())
}
