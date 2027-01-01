//! Files that websites offer. They go to the Downloads folder, and the browser says so.
use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{Emitter, Manager, Webview};

struct File {
    key: u64,
    path: PathBuf,
}
#[derive(Default)]
struct Files {
    sequence: u64,
    /// By the tab and the address, which is all that the end of a download names.
    running: HashMap<(String, String), Vec<File>>,
    saved: HashMap<u64, PathBuf>,
    /// Tabs that the user no longer sees. They close after their last download.
    closing: HashSet<String>,
}
impl Files {
    fn busy(&self, label: &str) -> bool {
        self.running.keys().any(|(tab, _)| tab == label)
    }
    fn take(&mut self, key: u64) -> Option<File> {
        let (id, index) = self.running.iter().find_map(|(id, files)| {
            Some((id.clone(), files.iter().position(|file| file.key == key)?))
        })?;
        let files = self.running.get_mut(&id)?;
        let file = files.remove(index);
        if files.is_empty() {
            self.running.remove(&id);
        }
        Some(file)
    }
}
#[derive(Default)]
pub struct Downloads(Mutex<Files>);

#[derive(Clone, serde::Serialize)]
struct Update {
    id: String,
    key: u64,
    name: String,
    state: &'static str,
}

fn report(view: &Webview, file: &File, state: &'static str) {
    let Some((owner, id)) = view.label().split_once("--") else { return; };
    let owner = owner.trim_start_matches("browser-");
    let name = file.path.file_name().unwrap_or_default().to_string_lossy().into_owned();
    let _ = view.app_handle().emit_to(
        tauri::EventTarget::webview(owner),
        "browser-download",
        Update { id: id.into(), key: file.key, name, state },
    );
}

/// A name that stays inside the folder, is visible, and is not taken yet.
fn place(folder: &Path, suggested: &str, taken: impl Fn(&Path) -> bool) -> PathBuf {
    let name = suggested.rsplit(['/', '\\']).next().unwrap_or_default();
    let name: String = name.trim().trim_start_matches('.').chars().filter(|c| !c.is_control()).collect();
    let name = if name.is_empty() { "download" } else { &name };
    let (base, end) = match name.find('.') {
        Some(dot) => name.split_at(dot),
        None => (name, ""),
    };
    let first = folder.join(name);
    std::iter::once(first)
        .chain((1..).map(|number| folder.join(format!("{base} ({number}){end}"))))
        .find(|path| !taken(path))
        .expect("an unused name")
}

/// Where to save a file, or nothing if it cannot be saved.
pub fn begin(view: &Webview, address: &str, suggested: &str) -> Option<PathBuf> {
    eprintln!("[download] begin {} {address} {suggested}", view.label());
    let folder = crate::native_ui::downloads(view.app_handle()).ok()?;
    std::fs::create_dir_all(&folder).ok()?;
    let downloads = view.state::<Downloads>();
    let mut files = downloads.0.lock().ok()?;
    let running = &files.running;
    let path = place(&folder, suggested, |path| {
        path.exists() || running.values().flatten().any(|file| file.path == path)
    });
    files.sequence += 1;
    let file = File { key: files.sequence, path: path.clone() };
    report(view, &file, "started");
    #[cfg(windows)]
    follow(view, file.key, path.clone());
    files.running.entry((view.label().into(), address.into())).or_default().push(file);
    Some(path)
}

pub fn unsaved(view: &Webview) {
    crate::browser::notice(view, "This file could not be saved in your Downloads folder.");
}

pub fn finish(view: &Webview, address: &str, success: bool) {
    eprintln!("[download] event {} {address} {success}", view.label());
    let id = (view.label().to_owned(), address.to_owned());
    let key = view.state::<Downloads>().0.lock().ok().and_then(|files| Some(files.running.get(&id)?.first()?.key));
    if let Some(key) = key {
        settle(view, key, success);
    }
}

fn settle(view: &Webview, key: u64, success: bool) {
    let downloads = view.state::<Downloads>();
    let Ok(mut files) = downloads.0.lock() else { return; };
    let Some(file) = files.take(key) else { return; };
    eprintln!("[download] settled {key} {success}");
    report(view, &file, if success { "saved" } else { "failed" });
    if success {
        #[cfg(target_os = "macos")]
        quarantine(&file.path);
        files.saved.insert(file.key, file.path);
    }
    if !files.busy(view.label()) && files.closing.remove(view.label()) {
        // The page is still reporting this download. Let it finish first.
        let view = view.clone();
        tauri::async_runtime::spawn(async move { view.close() });
    }
}

/// WebView2 does not report the end of every download, above all when a link opened a new tab
/// for it (MicrosoftEdge/WebView2Feedback 5638 and 5857). Look at the file as well. It gets its
/// name once it is complete, and nobody writes to it any more.
#[cfg(windows)]
fn follow(view: &Webview, key: u64, path: PathBuf) {
    use std::{fs::OpenOptions, os::windows::fs::OpenOptionsExt, time::Duration};
    // Fails as long as another program can write to the file.
    const READ_OR_DELETE: u32 = 1 | 4;
    let view = view.clone();
    tauri::async_runtime::spawn(async move {
        let (mut complete, mut round) = (false, 0);
        loop {
            tokio::time::sleep(Duration::from_millis(500)).await;
            round += 1;
            if round < 12 || round % 10 == 0 {
                let files: Vec<_> = path.parent().and_then(|folder| std::fs::read_dir(folder).ok()).into_iter().flatten().flatten().map(|file| format!("{}={}", file.file_name().to_string_lossy(), file.metadata().map_or(0, |data| data.len()))).collect();
                eprintln!("[download] look {key} round {round} {files:?}");
            }
            let running = view.state::<Downloads>().0.lock()
                .is_ok_and(|files| files.running.values().flatten().any(|file| file.key == key));
            if !running {
                return;
            }
            // Leave the usual report some time to arrive first.
            let before = std::mem::replace(&mut complete, OpenOptions::new().read(true).share_mode(READ_OR_DELETE).open(&path).is_ok());
            if before && complete {
                return settle(&view, key, true);
            }
        }
    });
}

/// Close a tab. Its downloads go on, and only its page can tell when they end, so an
/// empty page stays behind until then.
pub fn close(view: &Webview) -> tauri::Result<()> {
    if let Ok(mut files) = view.state::<Downloads>().0.lock() {
        eprintln!("[download] close {} busy={}", view.label(), files.busy(view.label()));
        if files.busy(view.label()) {
            files.closing.insert(view.label().into());
            drop(files);
            view.hide()?;
            return view.navigate("about:blank".parse().unwrap());
        }
    }
    view.close()
}

/// Mark the file as downloaded, so macOS checks programs in it before they first open.
/// Windows does this itself.
#[cfg(target_os = "macos")]
fn quarantine(path: &Path) {
    use std::{ffi::CString, os::unix::ffi::OsStrExt, time::UNIX_EPOCH};
    let Ok(path) = CString::new(path.as_os_str().as_bytes()) else { return; };
    let seconds = UNIX_EPOCH.elapsed().unwrap_or_default().as_secs();
    let value = format!("0081;{seconds:x};OneMinute Build;");
    unsafe {
        libc::setxattr(path.as_ptr(), c"com.apple.quarantine".as_ptr(), value.as_ptr().cast(), value.len(), 0, libc::XATTR_CREATE);
    }
}

/// Show a file in its folder. Only files that the browser saved since Build started.
#[tauri::command]
pub async fn browser_show_download(downloads: tauri::State<'_, Downloads>, key: u64) -> Result<(), String> {
    let path = downloads.0.lock().map_err(|_| "Downloads unavailable")?.saved.get(&key).cloned();
    let path = path.filter(|path| path.exists()).ok_or("This file was moved or deleted.")?;
    crate::native_ui::reveal(&path)
}

/// All tabs share one connection to the system on Linux. With every tab, Wry adds a handler
/// to it that saves files in the current folder and tells nobody. Replace all of them.
#[cfg(target_os = "linux")]
pub fn watch(view: &Webview, page: &webkit2gtk::WebView) {
    use std::ptr::null_mut;
    use webkit2gtk::{
        DownloadExt, URIRequestExt, WebContextExt, WebViewExt,
        glib::{gobject_ffi, prelude::{ObjectExt, ObjectType}, subclass::signal::SignalId, translate::IntoGlib},
    };
    const TAB: &str = "build-tab";
    unsafe { page.set_data(TAB, view.clone()) };
    let Some(context) = page.context() else { return; };
    let Some(signal) = SignalId::lookup("download-started", context.type_()) else { return; };
    unsafe {
        gobject_ffi::g_signal_handlers_disconnect_matched(
            context.as_ptr().cast(), gobject_ffi::G_SIGNAL_MATCH_ID, signal.into_glib(), 0, null_mut(), null_mut(), null_mut(),
        );
    }
    context.connect_download_started(|_, download| {
        let tab = download.web_view().and_then(|page| unsafe { page.data::<Webview>(TAB).map(|tab| tab.as_ref().clone()) });
        let address = download.request().and_then(|request| request.uri()).unwrap_or_default().to_string();
        let Some(tab) = tab else {
            download.cancel();
            return;
        };
        let failed = std::rc::Rc::new(std::cell::Cell::new(false));
        download.connect_decide_destination({
            let (tab, address) = (tab.clone(), address.clone());
            move |download, suggested| {
                match begin(&tab, &address, suggested) {
                    Some(path) => download.set_destination(&path.to_string_lossy()),
                    None => {
                        unsaved(&tab);
                        download.cancel();
                    }
                }
                true
            }
        });
        download.connect_failed({
            let failed = failed.clone();
            move |_, _| failed.set(true)
        });
        download.connect_finished(move |_| finish(&tab, &address, !failed.get()));
    });
}

#[cfg(test)]
mod tests {
    use super::place;
    use std::path::Path;

    #[test]
    fn saves_inside_the_folder_without_replacing_a_file() {
        let folder = Path::new("/d");
        let free = |_: &Path| false;
        assert_eq!(place(folder, "notes.tar.gz", free), folder.join("notes.tar.gz"));
        assert_eq!(place(folder, "../../.ssh/config", free), folder.join("config"));
        assert_eq!(place(folder, "..\\..\\evil.exe", free), folder.join("evil.exe"));
        assert_eq!(place(folder, ".zshrc", free), folder.join("zshrc"));
        assert_eq!(place(folder, "..", free), folder.join("download"));
        assert_eq!(place(folder, "a\nb.txt", free), folder.join("ab.txt"));
        let taken = [folder.join("notes.tar.gz"), folder.join("notes (1).tar.gz")];
        assert_eq!(place(folder, "notes.tar.gz", |path| taken.iter().any(|used| used == path)), folder.join("notes (2).tar.gz"));
    }
}
