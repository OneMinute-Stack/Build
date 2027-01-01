//! The user's own browser data. Sign-ins and site settings are shared by all tabs and
//! kept after Build quits, apart from Build's own storage. Agent previews never use it.
use tauri::{Manager, webview::WebviewBuilder};

/// Names the storage on macOS. Changing it signs everyone out.
#[cfg(target_os = "macos")]
const PROFILE: [u8; 16] = *b"omb-browser-user";

/// A tab of the user, as opposed to one that an agent opened for testing.
pub fn owns(label: &str) -> bool {
    label.starts_with("browser-") && !label.contains("--preview-")
}

/// Whether the system can keep browser data apart from Build's own. macOS 13 cannot,
/// so its tabs stay private and forget everything when they close.
pub fn available() -> bool {
    #[cfg(target_os = "macos")]
    {
        use objc2::{class, msg_send, runtime::Bool, sel};
        let supported: Bool = unsafe {
            msg_send![class!(WKWebsiteDataStore), respondsToSelector: sel!(dataStoreForIdentifier:)]
        };
        supported.as_bool()
    }
    #[cfg(not(target_os = "macos"))]
    true
}

pub fn keep(app: &tauri::AppHandle, page: WebviewBuilder<tauri::Wry>) -> Result<WebviewBuilder<tauri::Wry>, String> {
    #[cfg(target_os = "macos")]
    {
        let _ = app;
        Ok(page.profile_identifier(PROFILE))
    }
    #[cfg(not(target_os = "macos"))]
    {
        let folder = app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("browser");
        std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
        // It holds sign-ins. Other accounts on this computer must not read them.
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&folder, std::fs::Permissions::from_mode(0o700)).map_err(|e| e.to_string())?;
        }
        Ok(page.data_directory(folder))
    }
}

/// On macOS, pages in other apps do not say which browser they use. Websites then answer
/// with pages for very old browsers, and searches find old results. Say what Safari says,
/// which has the same engine. Windows and Linux already name theirs.
#[cfg(target_os = "macos")]
pub fn user_agent() -> &'static str {
    static NAME: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    NAME.get_or_init(|| {
        let version = plist::Value::from_file("/Applications/Safari.app/Contents/Info.plist")
            .ok()
            .and_then(|info| Some(info.as_dictionary()?.get("CFBundleShortVersionString")?.as_string()?.to_owned()));
        safari(version.as_deref())
    })
}

#[cfg(target_os = "macos")]
fn safari(version: Option<&str>) -> String {
    let version = version
        .filter(|text| text.starts_with(|c: char| c.is_ascii_digit()) && text.bytes().all(|c| c.is_ascii_digit() || c == b'.'))
        .unwrap_or("26.0");
    format!("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/{version} Safari/605.1.15")
}

/// Sign out of every website and delete what they saved.
#[tauri::command]
pub async fn browser_clear(app: tauri::AppHandle, window: tauri::Window) -> Result<(), String> {
    static ONE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _one = ONE.lock().await;
    let text = |error: tauri::Error| error.to_string();
    let tabs: Vec<_> = app.webviews().into_values().filter(|view| owns(view.label())).collect();
    // The data can only be reached through a page that uses it.
    let hidden = if tabs.is_empty() && available() {
        let home = tauri::WebviewUrl::CustomProtocol(crate::webview_security::BROWSER_HOME.parse().unwrap());
        let page = keep(&app, WebviewBuilder::new("browser-clear", home).focused(false))?;
        let corner = tauri::LogicalPosition::new(-10000.0, -10000.0);
        let page = window.add_child(page, corner, tauri::LogicalSize::new(1.0, 1.0)).map_err(text)?;
        page.hide().map_err(text)?;
        Some(page)
    } else {
        None
    };
    let result = async {
        // Private tabs each have their own.
        let all = if available() { &tabs[..tabs.len().min(1)] } else { &tabs[..] };
        for page in all.iter().chain(&hidden) {
            page.clear_all_browsing_data().map_err(text)?;
            // It is deleted in the background. Pages must not open with the old sign-in.
            for _ in 0..60 {
                if page.cookies().map_err(text)?.is_empty() {
                    break;
                }
                tokio::time::sleep(std::time::Duration::from_millis(50)).await;
            }
        }
        for page in &tabs {
            if page.url().is_ok_and(|url| crate::webview_security::browser_url(&url)) {
                page.reload().map_err(text)?;
            }
        }
        Ok(())
    }
    .await;
    if let Some(page) = hidden {
        let _ = page.close();
    }
    result
}

#[cfg(test)]
mod tests {
    #[test]
    fn agent_previews_are_not_the_users_tabs() {
        assert!(super::owns("browser-main--0b6c"));
        assert!(super::owns("browser-main--opened-1"));
        assert!(!super::owns("browser-main--preview-0b6c"));
        assert!(!super::owns("main"));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn names_a_browser_that_websites_know() {
        assert!(super::safari(Some("27.2")).ends_with("Version/27.2 Safari/605.1.15"));
        assert!(super::safari(Some("27.2\r\nX: y")).ends_with("Version/26.0 Safari/605.1.15"));
        assert!(super::safari(None).ends_with("Version/26.0 Safari/605.1.15"));
    }
}
