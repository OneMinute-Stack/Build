//! Project trust is local to this installation. A project, recent-project
//! entry or imported backup must never be able to grant itself permission.
use super::{Connection, Result, project::identity, run};
use crate::native_ui::{Question, confirm};
use std::{
    collections::HashMap,
    path::Path,
    sync::{Arc, LazyLock, Mutex, Weak},
};
use tauri::{AppHandle, Window};
use tokio::sync::Mutex as AsyncMutex;

const CHANGED: &str = "The project folder changed. Open it again to review permissions.";
const DENIED: &str = "Build can’t open this project without your permission.";

fn trusted(db: &Connection, path: &str, owner: &str) -> Result<bool> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS trusted_projects(
        path TEXT PRIMARY KEY, identity TEXT NOT NULL
    ) WITHOUT ROWID;",
    )?;
    Ok(db.query_row(
        "SELECT EXISTS(SELECT 1 FROM trusted_projects WHERE path=?1 AND identity=?2)",
        [path, owner],
        |row| row.get(0),
    )?)
}

fn remember(db: &Connection, path: &str, owner: &str) -> Result<()> {
    if identity(Path::new(path))? != owner {
        return Err(CHANGED.into());
    }
    db.execute(
        "INSERT OR REPLACE INTO trusted_projects(path, identity) VALUES(?1, ?2)",
        [path, owner],
    )?;
    Ok(())
}

// Only requests for the same folder wait for each other. Never hold a
// database connection or a global lock while waiting for the user's answer.
fn prompt_lock(path: &str) -> Arc<AsyncMutex<()>> {
    static PROMPTS: LazyLock<Mutex<HashMap<String, Weak<AsyncMutex<()>>>>> =
        LazyLock::new(Default::default);
    let mut prompts = PROMPTS.lock().unwrap();
    prompts.retain(|_, lock| lock.strong_count() > 0);
    if let Some(lock) = prompts.get(path).and_then(Weak::upgrade) {
        return lock;
    }
    let lock = Arc::new(AsyncMutex::new(()));
    prompts.insert(path.to_owned(), Arc::downgrade(&lock));
    lock
}

pub(crate) async fn require_project_trust(
    app: &AppHandle,
    window: &Window,
    path: &str,
) -> std::result::Result<(), String> {
    let _guard = prompt_lock(path).lock_owned().await;
    let root = path.to_owned();
    let (owner, approved) = run(app.clone(), move |db| {
        let owner = identity(Path::new(&root))?;
        let approved = trusted(db, &root, &owner)?;
        Ok((owner, approved))
    })
    .await?;
    if approved {
        return Ok(());
    }

    let question = Question {
        title: "Do you trust the authors of this project?",
        message: format!(
            "{path}\n\nOpening this project lets Build read and edit files in this folder. Project scripts can run code on your computer. Only open projects from sources you trust.\n\nIf you trust this folder, Build won’t ask again on this device."
        ),
        accept: "Trust and Open",
        warning: true,
    };
    if !confirm(app, window, question).await {
        return Err(DENIED.into());
    }
    let root = path.to_owned();
    run(app.clone(), move |db| remember(db, &root, &owner)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prompts_only_wait_for_the_same_project() {
        let first = prompt_lock("first").try_lock_owned().unwrap();
        assert!(prompt_lock("first").try_lock_owned().is_err());
        assert!(prompt_lock("other").try_lock_owned().is_ok());
        drop(first);
        assert!(prompt_lock("first").try_lock_owned().is_ok());
    }

    #[test]
    fn approval_is_persistent_and_bound_to_the_original_folder() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let db_path = dir.path().join("build.sqlite");
        let root = dir.path().join("project");
        let path = root.to_str().unwrap();
        std::fs::create_dir(&root)?;
        let owner = identity(&root)?;
        let db = Connection::open(&db_path)?;
        assert!(!trusted(&db, path, &owner)?);
        remember(&db, path, &owner)?;
        drop(db);

        let db = Connection::open(db_path)?;
        assert!(trusted(&db, path, &owner)?);
        assert!(!trusted(&db, "other", &owner)?);
        std::fs::rename(&root, dir.path().join("original"))?;
        std::fs::create_dir(&root)?;
        assert!(!trusted(&db, path, &identity(&root)?)?);
        assert!(remember(&db, path, &owner).is_err());
        Ok(())
    }
}
