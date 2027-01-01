use std::{collections::HashMap, sync::Mutex};
use tauri::{Manager, Webview};

#[derive(Default)]
struct Page {
    revision: u64,
    ready: bool,
    // Shown before it finished loading.
    early: bool,
    // Its explanation has not begun loading yet.
    failed: bool,
}
#[derive(Default)]
pub struct Presentation(Mutex<HashMap<String, Page>>);
impl Presentation {
    pub fn begin(&self, view: &Webview) {
        if let Ok(mut pages) = self.0.lock() {
            let page = pages.entry(view.label().into()).or_default();
            page.revision += 1;
            page.ready = false;
            page.early = false;
            page.failed = false;
        }
        let _ = view.hide();
    }
    /// A website opened this tab. It can be empty without ever loading.
    pub fn opened(&self, label: &str) {
        if let Ok(mut pages) = self.0.lock() {
            pages.entry(label.into()).or_default().ready = true;
        }
    }
    /// Nothing ever began loading in this tab.
    #[cfg(windows)]
    pub fn empty(&self, label: &str) -> bool {
        self.revision(label) == Some(0)
    }
    #[cfg(target_os = "linux")]
    pub fn fail(&self, label: &str) {
        if let Ok(mut pages) = self.0.lock() {
            pages.entry(label.into()).or_default().failed = true;
        }
    }
    pub fn failed(&self, label: &str) -> bool {
        self.0.lock().is_ok_and(|pages| pages.get(label).is_some_and(|page| page.failed))
    }
    pub fn ready(&self, label: &str) -> bool {
        self.0
            .lock()
            .is_ok_and(|pages| pages.get(label).is_some_and(|page| page.ready))
    }
    pub fn remove(&self, label: &str) {
        if let Ok(mut pages) = self.0.lock() {
            pages.remove(label);
        }
    }
    fn revision(&self, label: &str) -> Option<u64> {
        self.0.lock().ok()?.get(label).map(|page| page.revision)
    }
    fn refresh(&self, label: &str) -> bool {
        let Ok(mut pages) = self.0.lock() else {
            return false;
        };
        let Some(page) = pages.get_mut(label) else {
            return false;
        };
        // A pending navigation will apply the current theme when it finishes.
        if !page.ready {
            return false;
        }
        // Ignore callbacks from an earlier theme switch on the same document.
        page.revision += 1;
        true
    }
    fn pending(&self, label: &str, revision: u64) -> bool {
        self.0.lock().is_ok_and(|pages| {
            pages
                .get(label)
                .is_some_and(|page| page.revision == revision && !page.ready)
        })
    }
    fn settled(&self, label: &str) -> bool {
        self.0.lock().is_ok_and(|pages| pages.get(label).is_some_and(|page| page.ready && !page.early))
    }
    fn show_early(&self, label: &str, revision: u64) -> bool {
        let Ok(mut pages) = self.0.lock() else { return false; };
        let Some(page) = pages.get_mut(label) else { return false; };
        if page.revision != revision || page.ready || page.failed {
            return false;
        }
        page.ready = true;
        page.early = true;
        true
    }
    fn complete(&self, label: &str, revision: u64) -> bool {
        let Ok(mut pages) = self.0.lock() else {
            return false;
        };
        let Some(page) = pages.get_mut(label) else {
            return false;
        };
        if page.revision != revision {
            return false;
        }
        page.ready = true;
        page.early = false;
        true
    }
}
// Pages stay hidden while they load, so their theme does not flash. One slow
// picture or an open connection must not keep the rest hidden.
pub fn reveal(view: &Webview, id: String, url: tauri::Url, light: bool) {
    if google(&url) && url.path() == "/setprefs" {
        return;
    }
    let Some(revision) = view.state::<Presentation>().revision(view.label()) else {
        return;
    };
    let view = view.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(2)).await;
        if view.state::<Presentation>().show_early(view.label(), revision) {
            site_theme(&view, &url, light);
            // Loading continues. This only lets the shell lay the page out.
            crate::browser::update(view.app_handle(), &id, None, None, None, None);
        }
    });
}
// Navigation/evaluation callbacks can arrive while Google is replacing the
// bootstrap document. Only report a failure if that same page remains stuck.
fn report_pending(
    app: tauri::AppHandle,
    label: String,
    id: String,
    revision: u64,
    message: &'static str,
) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(1)).await;
        if app.state::<Presentation>().pending(&label, revision) {
            crate::browser::update(&app, &id, None, None, Some(false), Some(message.into()));
        }
    });
}
// Set the preference on each website view, leaving the IDE's System theme detector alone.
#[cfg(target_os = "macos")]
pub fn native_theme(view: &Webview, light: bool) {
    use objc2_app_kit::{NSAppearance, NSAppearanceNameAqua, NSAppearanceNameDarkAqua};
    let _ = view.with_webview(move |platform| unsafe {
        let name = if light {
            NSAppearanceNameAqua
        } else {
            NSAppearanceNameDarkAqua
        };
        if let Some(appearance) = NSAppearance::appearanceNamed(name) {
            let native = &*platform.inner().cast::<objc2::runtime::AnyObject>();
            let _: () = objc2::msg_send![native, setAppearance: &*appearance];
        }
    });
}

#[cfg(windows)]
pub fn native_theme(view: &Webview, light: bool) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        COREWEBVIEW2_PREFERRED_COLOR_SCHEME_DARK, COREWEBVIEW2_PREFERRED_COLOR_SCHEME_LIGHT,
        ICoreWebView2_13,
    };
    use windows_core::Interface;
    let _ = view.with_webview(move |platform| unsafe {
        let profile = platform
            .controller()
            .CoreWebView2()
            .and_then(|webview| webview.cast::<ICoreWebView2_13>())
            .and_then(|webview| webview.Profile());
        if let Ok(profile) = profile {
            let _ = profile.SetPreferredColorScheme(if light {
                COREWEBVIEW2_PREFERRED_COLOR_SCHEME_LIGHT
            } else {
                COREWEBVIEW2_PREFERRED_COLOR_SCHEME_DARK
            });
        }
    });
}

// WebKitGTK uses the desktop preference. Avoid changing the entire GTK application.
#[cfg(not(any(target_os = "macos", windows)))]
pub fn native_theme(_: &Webview, _: bool) {}

fn site_theme(view: &Webview, url: &tauri::Url, light: bool) {
    if url.scheme() == "https"
        && matches!(
            url.host_str(),
            Some("github.com" | "youtube.com" | "www.youtube.com" | "m.youtube.com")
        )
    {
        let _ = view.eval(format!(
            "{}({light})",
            include_str!("browser_site_theme.js")
        ));
    }
}

fn google(url: &tauri::Url) -> bool {
    matches!(url.host_str(), Some("google.com" | "www.google.com"))
        && matches!(url.path(), "/" | "/search" | "/setprefs")
}
pub fn refresh_theme(view: &Webview, url: tauri::Url, light: bool) {
    if !view.state::<Presentation>().refresh(view.label()) {
        return;
    }
    if google(&url) && url.path() != "/setprefs" {
        if let Some(id) = view.label().strip_prefix("browser-") {
            finish(view.clone(), id.to_owned(), url, light);
        }
    } else {
        site_theme(view, &url, light);
    }
}

pub fn finish(view: Webview, id: String, url: tauri::Url, light: bool) {
    let Some(revision) = view.state::<Presentation>().revision(view.label()) else {
        return;
    };
    // Google's preference endpoint can finish its document before redirecting.
    // It is an intermediate page, never the page to reveal.
    if google(&url) && url.path() == "/setprefs" {
        return;
    }
    if !google(&url) {
        site_theme(&view, &url, light);
        if view
            .state::<Presentation>()
            .complete(view.label(), revision)
        {
            crate::browser::update(
                view.app_handle(),
                &id,
                Some(url.to_string()),
                None,
                Some(false),
                Some(String::new()),
            );
        }
        return;
    }
    let callback_view = view.clone();
    let callback_id = id.clone();
    let script = format!("{}({light})", include_str!("browser_theme.js"));
    let result = view.eval_with_callback(script, move |result| {
        let view = &callback_view;
        // Discard results from an older document or a closed tab.
        if view.state::<Presentation>().revision(view.label()) != Some(revision) {
            return;
        }
        let response = serde_json::from_str::<serde_json::Value>(&result).unwrap_or_default();
        if let Some(target) = response["redirect"]
            .as_str()
            .and_then(|value| value.parse::<tauri::Url>().ok())
        {
            if target.origin() == url.origin()
                && target.path() == "/setprefs"
                && target
                    .query_pairs()
                    .any(|(key, value)| key == "cs" && value == if light { "1" } else { "2" })
            {
                // Theme setup is part of this search. Keeping the bootstrap
                // page in history makes Back reopen the same result.
                let href = serde_json::to_string(target.as_str()).unwrap();
                if view
                    .eval(format!("window.location.replace({href})"))
                    .is_ok()
                {
                    return;
                }
            }
        }
        // The page is asking Google for the theme and opens again by itself.
        // Show it as it is if that takes too long.
        if response["theming"] == true {
            let (view, id) = (view.clone(), callback_id.clone());
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_secs(3)).await;
                if view.state::<Presentation>().complete(view.label(), revision) {
                    crate::browser::update(view.app_handle(), &id, None, None, Some(false), Some(String::new()));
                }
            });
            return;
        }
        // A live appearance change isn't a new visit. If Google offers no
        // theme link (e.g. a consent screen), still let the user see the page.
        if view.state::<Presentation>().settled(view.label()) {
            return;
        }
        if response["ready"].is_boolean()
            && view
                .state::<Presentation>()
                .complete(view.label(), revision)
        {
            crate::browser::update(
                view.app_handle(),
                &callback_id,
                Some(url.to_string()),
                None,
                Some(false),
                Some(String::new()),
            );
        } else {
            report_pending(
                view.app_handle().clone(),
                view.label().into(),
                callback_id.clone(),
                revision,
                "Google's page could not be prepared. Reload or open a new tab to retry.",
            );
        }
    });
    if result.is_err() {
        report_pending(
            view.app_handle().clone(),
            view.label().into(),
            id,
            revision,
            "Could not prepare the browser page. Reload to retry.",
        );
    }
}
