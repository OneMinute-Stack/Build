use tauri::{AppHandle, Manager, Webview};

fn trusted_url(app: &AppHandle, url: &tauri::Url) -> bool {
    #[cfg(debug_assertions)]
    if let Some(dev) = &app.config().build.dev_url {
        return url.origin() == dev.origin();
    }
    url.username().is_empty()
        && url.password().is_none()
        && ((url.scheme() == "tauri" && url.host_str() == Some("localhost"))
            || (matches!(url.scheme(), "http" | "https")
                && url.host_str() == Some("tauri.localhost")))
}

pub fn trusted_caller(webview: &Webview) -> bool {
    crate::desktop::is_ide(webview.label())
        && webview
            .url()
            .is_ok_and(|url| trusted_url(webview.app_handle(), &url))
}

pub fn plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri::plugin::Builder::new("webview-boundary")
        // Must be added to the app before the plugins it guards against.
        .js_init_script(include_str!("browser_guard.js").to_string())
        .on_navigation(|webview, url| {
            if crate::desktop::is_ide(webview.label()) {
                #[cfg(feature = "e2e")]
                if !crate::e2e::startup::navigation(webview.label(), url) {
                    return false;
                }
                trusted_url(webview.app_handle(), url) || creative_preview_url(url)
            } else {
                let browser = webview.label().starts_with("browser-");
                if project_preview(url) || browser_home(url) {
                    return browser;
                }
                browser_url(url) || (browser && embedded_page(url))
            }
        })
        .on_webview_ready(|webview| {
            #[cfg(target_os = "linux")]
            if crate::desktop::is_ide(webview.label()) {
                allow_microphone(&webview);
            }
            crate::diagnostics::interface(&webview);
            if crate::desktop::is_ide(webview.label()) {
                crate::first_load::watch(&webview);
            }
        })
        .build()
}

// macOS and Windows ask the user. On Linux the request goes to the app, and is
// refused if nobody answers. Only Build's own interface may listen, for dictation.
#[cfg(target_os = "linux")]
fn allow_microphone(webview: &Webview) {
    use webkit2gtk::{PermissionRequestExt, UserMediaPermissionRequest, UserMediaPermissionRequestExt, WebViewExt, glib::prelude::Cast};
    let owner = webview.clone();
    let _ = webview.with_webview(move |platform| {
        platform.inner().connect_permission_request(move |_, request| {
            let Some(media) = request.downcast_ref::<UserMediaPermissionRequest>() else { return false; };
            if media.is_for_audio_device() && !media.is_for_video_device() && trusted_caller(&owner) {
                request.allow();
            } else {
                request.deny();
            }
            true
        });
    });
}

// Only the native history placeholder can load this inert document. Typed
// addresses and citation URLs must still pass the HTTP(S) policy below.
pub const BROWSER_HOME: &str = "build-home://localhost/";

pub fn browser_home(url: &tauri::Url) -> bool {
    url.as_str() == BROWSER_HOME
        || (cfg!(target_os = "windows") && url.as_str() == "http://build-home.localhost/")
}

// WKWebView sends iframe srcdoc loads through the navigation guard too.
// This permits the document load, NOT IPC: trusted_url and the capability
// origins remain unchanged, and the preview iframe has no allow-same-origin.
fn creative_preview_url(url: &tauri::Url) -> bool {
    url.as_str() == "about:srcdoc"
}

// Documents that a website makes itself: frames for payments and sign-in, empty
// new tabs and generated files. They have no more access than the website.
pub fn embedded_page(url: &tauri::Url) -> bool {
    matches!(url.as_str(), "about:blank" | "about:srcdoc")
        || (url.scheme() == "blob" && url.path().parse().is_ok_and(|source| browser_url(&source)))
}

// Only the integrated browser can preview a development server. Its per-tab
// navigation guard also requires an origin explicitly opened from Build.
pub fn project_preview(url: &tauri::Url) -> bool {
    matches!(url.scheme(), "http" | "https")
        && url.username().is_empty()
        && url.password().is_none()
        && matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"))
        && matches!(url.port_or_known_default(), Some(port) if port > 0 && !matches!(port, 1420 | 1421))
}

pub type PreviewOrigins = std::collections::HashMap<String, std::collections::HashSet<String>>;

pub fn preview_allowed(origins: &PreviewOrigins, tab: &str, url: &tauri::Url) -> bool {
    origins.get(tab).is_some_and(|allowed| allowed.contains(&url.origin().ascii_serialization()))
}

pub fn browser_url(url: &tauri::Url) -> bool {
    if !matches!(url.scheme(), "https" | "http")
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return false;
    }
    if project_preview(url) {
        return true;
    }
    let Some(host) = url.host_str() else {
        return false;
    };
    let host = host
        .trim_end_matches('.')
        .trim_matches(['[', ']'])
        .to_ascii_lowercase();
    if host == "localhost" || host.ends_with(".localhost") || host == "0.0.0.0" {
        return false;
    }
    if let Ok(ip) = host.parse::<std::net::IpAddr>() {
        if ip.is_loopback() || ip.is_unspecified() {
            return false;
        }
        if let std::net::IpAddr::V6(ip) = ip {
            if ip
                .to_ipv4_mapped()
                .is_some_and(|ip| ip.is_loopback() || ip.is_unspecified())
            {
                return false;
            }
        }
    }
    true
}

#[cfg(test)]
mod tests {
    use super::embedded_page;

    #[test]
    fn websites_may_only_make_their_own_documents() {
        let allowed = |url: &str| embedded_page(&url.parse().unwrap());
        assert!(allowed("about:blank"));
        assert!(allowed("about:srcdoc"));
        assert!(allowed("blob:https://example.com/0b6c"));
        for url in ["about:config", "blob:null/0b6c", "blob:tauri://localhost/0b6c", "file:///etc/hosts", "data:text/html,x", "tauri://localhost/", "javascript:alert(1)"] {
            assert!(!allowed(url), "{url}");
        }
    }
}
