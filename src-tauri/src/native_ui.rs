//! Every place Build hands control to the operating system: dialogs, the
//! default browser, the clipboard, the trash and the user's own folders.
//! End-to-end tests answer these in `e2e.rs`.

pub struct Question<'a> {
    pub title: &'a str,
    pub message: String,
    pub accept: &'a str,
    pub warning: bool,
}

#[cfg(not(feature = "e2e"))]
mod system {
    use super::*;
    use std::path::{Path, PathBuf};
    use tauri::Manager;
    use tauri_plugin_clipboard_manager::ClipboardExt;
    use tauri_plugin_dialog::{DialogExt, FilePath, MessageDialogButtons, MessageDialogKind};
    use tauri_plugin_opener::OpenerExt;
    use tokio::sync::oneshot;

    fn local(path: Option<FilePath>) -> Result<Option<PathBuf>, String> {
        path.map(|path| path.into_path().map_err(|_| "Select a local folder.".into()))
            .transpose()
    }

    pub fn home(app: &tauri::AppHandle) -> Result<PathBuf, String> {
        app.path().home_dir().map_err(|e| e.to_string())
    }
    pub fn downloads(app: &tauri::AppHandle) -> Result<PathBuf, String> {
        app.path().download_dir().map_err(|e| e.to_string())
    }

    pub async fn confirm(app: &tauri::AppHandle, window: &tauri::Window, question: Question<'_>) -> bool {
        let (send, receive) = oneshot::channel();
        let mut dialog = app
            .dialog()
            .message(question.message)
            .title(question.title)
            .parent(window)
            .buttons(MessageDialogButtons::OkCancelCustom(question.accept.into(), "Cancel".into()));
        if question.warning {
            dialog = dialog.kind(MessageDialogKind::Warning);
        }
        dialog.show(move |answer| {
            let _ = send.send(answer);
        });
        receive.await.unwrap_or(false)
    }

    /// Show a message and wait until the user has read it.
    #[cfg(target_os = "macos")]
    pub async fn tell(app: &tauri::AppHandle, window: &tauri::Window, title: &str, message: String) {
        let (send, receive) = oneshot::channel();
        app.dialog().message(message).title(title).parent(window).show(move |_| {
            let _ = send.send(());
        });
        let _ = receive.await;
    }

    pub fn report(app: &tauri::AppHandle, title: &str, message: String) {
        app.dialog().message(message).title(title).show(|_| {});
    }

    pub async fn pick_folder(app: &tauri::AppHandle, window: &tauri::Window, title: &str) -> Result<Option<PathBuf>, String> {
        let (send, receive) = oneshot::channel();
        app.dialog().file().set_parent(window).set_title(title).pick_folder(move |folder| {
            let _ = send.send(folder);
        });
        local(receive.await.map_err(|_| "The folder picker closed unexpectedly.")?)
    }

    /// Choose a database to restore, or where to save a backup called `name`.
    pub async fn pick_database(app: &tauri::AppHandle, window: &tauri::Window, name: Option<String>) -> Result<Option<PathBuf>, String> {
        let dialog = app.dialog().file().set_parent(window).add_filter("Build database", &["sqlite"]);
        let (send, receive) = oneshot::channel();
        let done = move |path| {
            let _ = send.send(path);
        };
        match name {
            Some(name) => dialog.set_file_name(name).save_file(done),
            None => dialog.pick_file(done),
        }
        local(receive.await.map_err(|_| "The file picker closed unexpectedly.")?)
    }

    pub fn opener() -> impl tauri::plugin::Plugin<tauri::Wry> {
        tauri_plugin_opener::init()
    }

    pub fn open_url(app: &tauri::AppHandle, url: &str) -> Result<(), String> {
        app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
    }

    pub fn clipboard() -> impl tauri::plugin::Plugin<tauri::Wry> {
        tauri_plugin_clipboard_manager::init()
    }

    pub fn copy(app: &tauri::AppHandle, text: String) -> Result<(), String> {
        app.clipboard().write_text(text).map_err(|e| e.to_string())
    }

    pub fn reveal(path: &Path) -> Result<(), String> {
        tauri_plugin_opener::reveal_item_in_dir(path).map_err(|e| e.to_string())
    }

    pub fn trash(path: &Path) -> Result<(), String> {
        trash::delete(path).map_err(|e| e.to_string())
    }
}
#[cfg(not(feature = "e2e"))]
pub use system::*;
#[cfg(feature = "e2e")]
pub use crate::e2e::native_ui::*;
