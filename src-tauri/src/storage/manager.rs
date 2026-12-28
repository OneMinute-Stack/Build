use super::*;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::io::Read;

#[derive(Serialize, Deserialize)]
pub struct Record {
    project: String,
    name: String,
    stamp: String,
    bytes: i64,
    updated: i64,
    category: String,
}
const RECORDS:&str="WITH records AS (
    SELECT '' project,key name,cast(updated as text) stamp,length(CAST(value AS blob)) bytes,updated/1000 AS updated,
        CASE WHEN key LIKE 'build.chat.%' THEN 'Chat links and activity'
             WHEN key LIKE 'oms.browser.%' THEN 'Browser'
             WHEN key LIKE 'build.coding.%' THEN 'Saved permissions'
             WHEN key LIKE 'oms.brand-kit.%' THEN 'Brand Kit'
             WHEN key LIKE 'oms.design%' OR key LIKE 'oms.meshy.%' THEN 'Design settings'
             ELSE 'Preferences and workspace' END category
    FROM settings
    UNION ALL
    SELECT project,name,stamp,length(data),updated,
        CASE WHEN name LIKE 'designs/%' THEN 'Design backups'
             WHEN name LIKE 'research/images/%' THEN 'Research images'
             WHEN name LIKE 'research/%' THEN 'Research and chat backups'
             ELSE 'Other project backups' END
    FROM files JOIN objects ON files.object=objects.id
)";
pub(super) fn list(
    db: &mut Connection,
    search: &str,
    category: &str,
    sort: &str,
    page: u32,
) -> Result<Value> {
    let tx = db.transaction()?;
    let groups=tx.prepare(&format!("{RECORDS} SELECT category,count(*),sum(bytes) FROM records GROUP BY category ORDER BY 3 DESC"))?
        .query_map([],|r|Ok(json!({"name":r.get::<_,String>(0)?,"count":r.get::<_,i64>(1)?,"bytes":r.get::<_,i64>(2)?})))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let filter = "FROM records WHERE (?1='' OR category=?1) AND instr(lower(name||' '||project),lower(?2))>0";
    let count = tx.query_row(
        &format!("{RECORDS} SELECT count(*) {filter}"),
        params![category, search],
        |r| r.get::<_, i64>(0),
    )?;
    let order = match sort {
        "size" => "bytes DESC,",
        "name" => "",
        _ => "updated DESC,",
    };
    let rows = tx
        .prepare(&format!(
            "{RECORDS} SELECT * {filter} ORDER BY {order} name,project LIMIT 25 OFFSET ?3"
        ))?
        .query_map(params![category, search, i64::from(page) * 25], |r| {
            Ok(Record {
                project: r.get(0)?,
                name: r.get(1)?,
                stamp: r.get(2)?,
                bytes: r.get(3)?,
                updated: r.get(4)?,
                category: r.get(5)?,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let page_size = tx.query_row("PRAGMA page_size", [], |r| r.get::<_, i64>(0))?;
    let pages = tx.query_row("PRAGMA page_count", [], |r| r.get::<_, i64>(0))?;
    Ok(json!({"groups":groups,"rows":rows,"count":count,"bytes":page_size*pages}))
}
#[tauri::command]
pub async fn storage_list(
    app: tauri::AppHandle,
    monitor: crate::window_state::WindowState<Monitor>,
    search: String,
    category: String,
    sort: String,
    page: u32,
) -> std::result::Result<Value, String> {
    let mut result = run(app, move |db| list(db, &search, &category, &sort, page)).await?;
    result["warning"] = json!(*monitor.status.lock().unwrap());
    Ok(result)
}

pub(super) fn preview(db: &Connection, row: &Record) -> Result<Value> {
    if row.project.is_empty() {
        let value: String = db.query_row(
            "SELECT value FROM settings WHERE key=?1",
            [&row.name],
            |r| r.get(0),
        )?;
        return Ok(json!({"text":value}));
    }
    let id = db.query_row(
        "SELECT object FROM files WHERE project=?1 AND name=?2 AND stamp=?3",
        params![row.project, row.name, row.stamp],
        |r| r.get::<_, i64>(0),
    )?;
    let blob = db.blob_open("main", "objects", "data", id, true)?;
    let mut buf = Vec::new();
    let limit = if row.category == "Research images" {
        2 * 1024 * 1024
    } else {
        64 * 1024
    };
    flate2::read::ZlibDecoder::new(blob)
        .take(limit + 1)
        .read_to_end(&mut buf)?;
    let mime = if buf.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if buf.starts_with(&[255, 216, 255]) {
        Some("image/jpeg")
    } else if buf.starts_with(b"RIFF") && buf.get(8..12) == Some(b"WEBP") {
        Some("image/webp")
    } else {
        None
    };
    if let Some(mime) = mime {
        use base64::Engine;
        if buf.len() <= limit as usize {
            return Ok(
                json!({"image":format!("data:{mime};base64,{}",base64::engine::general_purpose::STANDARD.encode(&buf))}),
            );
        }
    }
    if buf.contains(&0) {
        return Ok(json!({"text":"Binary file. Preview unavailable."}));
    }
    let truncated = buf.len() > limit as usize;
    buf.truncate(limit as usize);
    Ok(json!({"text":String::from_utf8_lossy(&buf),"truncated":truncated}))
}
#[tauri::command]
pub async fn storage_preview(
    app: tauri::AppHandle,
    row: Record,
) -> std::result::Result<Value, String> {
    run(app, move |db| preview(db, &row)).await
}

pub(super) fn delete(db: &mut Connection, rows: &[Record]) -> Result<()> {
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    for row in rows {
        // Keep only the source fingerprint. Rebuild a deleted backup only after a new save.
        let n = if row.project.is_empty() {
            tx.execute("DELETE FROM settings WHERE key=?1 AND updated=?2 AND length(CAST(value AS blob))=?3",params![row.name,row.stamp,row.bytes])?
        } else {
            tx.execute("UPDATE files SET object=NULL WHERE project=?1 AND name=?2 AND stamp=?3 AND object IS NOT NULL",params![row.project,row.name,row.stamp])?
        };
        if n != 1 {
            return Err("The selection changed. Refresh before deleting.".into());
        }
    }
    collect(&tx)?;
    tx.commit()?;
    Ok(())
}
#[tauri::command]
pub async fn storage_delete(
    app: tauri::AppHandle,
    rows: Vec<Record>,
) -> std::result::Result<(), String> {
    run(app, move |db| delete(db, &rows)).await
}
#[tauri::command]
pub async fn storage_maintenance(
    app: tauri::AppHandle,
    action: String,
) -> std::result::Result<(), String> {
    if action == "reveal" {
        return crate::native_ui::reveal(&location(&app).map_err(|e| e.to_string())?);
    }
    run(app, move |db| {
        if action != "optimize" {
            return Err("Unknown database action".into());
        }
        db.execute_batch("VACUUM; PRAGMA optimize; PRAGMA wal_checkpoint(TRUNCATE)")?;
        Ok(())
    })
    .await
}
