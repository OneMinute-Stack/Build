use crate::webview_security::{BROWSER_HOME, browser_home, browser_url, embedded_page, project_preview};
use crate::webview_security::PreviewOrigins;
use std::sync::{Arc, Mutex, atomic::{AtomicBool, Ordering}};
#[cfg(not(target_os = "linux"))]
use tauri::webview::DownloadEvent;
use tauri::{
    Emitter, Manager, WebviewUrl,
    webview::{NewWindowResponse, PageLoadEvent, PermissionResponse, WebviewBuilder},
};

#[derive(Default)]
pub struct BrowserSession {
    // A private temporary root, never the IDE/Codex data directory. Retain it
    // until exit because WebView2 may release its file handles asynchronously.
    directory: Mutex<Option<tempfile::TempDir>>,
    operations: tokio::sync::Mutex<()>,
    active_site: Mutex<Option<String>>,
    previews: Arc<Mutex<PreviewOrigins>>,
    // Kept separate from navigation permissions so a user can retain a
    // live local page while permanently revoking agent access to its tab.
    controlled: Arc<Mutex<std::collections::HashSet<String>>>,
    light: Arc<AtomicBool>,
}

impl BrowserSession {
    pub fn active_site(&self) -> Option<String> {
        self.active_site.lock().ok()?.clone()
    }

    pub fn owns_preview(&self, label: &str, origin: &str) -> bool {
        self.controlled.lock().is_ok_and(|tabs| tabs.contains(label))
            && self.previews.lock().is_ok_and(|allowed| {
                allowed.get(label).is_some_and(|origins| origins.contains(origin))
            })
    }

    /// A website may open public addresses, and the local projects that its own tab may use.
    pub fn may_open(&self, label: &str, url: &tauri::Url) -> bool {
        if project_preview(url) {
            return self.previews.lock().is_ok_and(|allowed| crate::webview_security::preview_allowed(&allowed, label, url));
        }
        browser_url(url) || embedded_page(url)
    }

    /// A sign-in window of a local project must be able to return to that project.
    pub fn inherit(&self, from: &str, label: &str) {
        if let Ok(mut previews) = self.previews.lock() {
            if let Some(origins) = previews.get(from).cloned() {
                previews.insert(label.into(), origins);
            }
        }
    }

    fn set_active_site(&self, window: &tauri::Window, next: Option<String>) {
        let Ok(mut active) = self.active_site.lock() else { return; };
        if *active == next { return; }
        let changed = active.is_some() != next.is_some();
        let previous = std::mem::replace(&mut *active, next);
        drop(active);
        if window.is_focused().unwrap_or(false) {
            // An offscreen test must not retain the user's keyboard focus.
            if previous.is_some_and(|id| self.controlled.lock().unwrap().contains(&id)) {
                if let Some(shell) = window.get_webview(window.label()) {
                    let _ = shell.set_focus();
                }
            }
            if changed {
                crate::shortcuts::sync_browser_shortcut(window);
            }
        }
    }
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct BrowserUpdate {
    id: String,
    url: Option<String>,
    title: Option<String>,
    loading: Option<bool>,
    error: Option<String>,
}
pub(crate) fn update(
    app: &tauri::AppHandle,
    id: &str,
    url: Option<String>,
    title: Option<String>,
    loading: Option<bool>,
    error: Option<String>,
) {
    let Some((owner, id)) = id.split_once("--") else { return; };
    // Never broadcast IDE events to website views.
    let _ = app.emit_to(
        tauri::EventTarget::webview(owner),
        "browser-update",
        BrowserUpdate {
            id: id.into(),
            url,
            title,
            loading,
            error,
        },
    );
}
// A denied secondary action does not change the current document's load state.
pub(crate) fn notice(view: &tauri::Webview, message: &str) {
    let label = view.label().strip_prefix("browser-").unwrap_or_default();
    let Some((owner, id)) = label.split_once("--") else { return; };
    let _ = view.app_handle().emit_to(
        tauri::EventTarget::webview(owner),
        "browser-update",
        serde_json::json!({ "id": id, "notice": message }),
    );
}
pub(crate) fn label(id: &str) -> Result<String, String> {
    if id.is_empty() || id.len() > 128 || !id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
    {
        return Err("Invalid browser tab".into());
    }
    Ok(format!("browser-{id}"))
}
pub fn close_all(app: &tauri::AppHandle, owner: &str) {
    if let Some(window) = app.get_window(owner) {
        let session = app.state::<crate::window_state::WindowStates<BrowserSession>>().get(owner);
        session.set_active_site(&window, None);
        session.previews.lock().unwrap().clear();
        session.controlled.lock().unwrap().clear();
    }
    for (label, view) in app.webviews() {
        if label.starts_with("browser-") && view.window().label() == owner {
            let _ = app.state::<crate::browser_citation::Citations>().set(&label, None);
            app.state::<crate::browser_presentation::Presentation>()
                .remove(&label);
            let _ = view.close();
        }
    }
}

// Async commands avoid WebView2's synchronous creation deadlock. Calls are
// serialized so close/navigation cannot race creation on another worker.
#[tauri::command]
pub async fn browser_action(
    app: tauri::AppHandle,
    window: tauri::Window,
    session: crate::window_state::WindowState<BrowserSession>,
    id: String,
    action: String,
    url: Option<String>,
    citation: Option<crate::browser_citation::Citation>,
) -> Result<(), String> {
    let _operation = session.operations.lock().await;
    label(&id)?;
    let agent_preview = id.starts_with("preview-");
    let page = id.clone();
    let id = format!("{}--{id}", window.label());
    let label = label(&id)?;
    let existing = app.get_webview(&label);
    app.state::<crate::browser_citation::Citations>().set(&label, None)?;
    if let Some(view) = &existing {
        let _ = view.eval("window.__oneminuteCitation?.clear?.()");
    }
    if action == "takeOver" {
        if !agent_preview {
            return Err("This is not an agent preview.".into());
        }
        let view = existing.ok_or("Preview closed.")?;
        session.controlled.lock().unwrap().remove(&label);
        return view.eval("window.__buildPreview?.stop()").map_err(|e| e.to_string());
    }
    if action == "close" {
        session.controlled.lock().unwrap().remove(&label);
        session.previews.lock().unwrap().remove(&label);
        if session.active_site().as_deref() == Some(&label) {
            session.set_active_site(&window, None);
        }
        app.state::<crate::browser_presentation::Presentation>()
            .remove(&label);
        if let Some(view) = existing {
            view.close().map_err(|e| e.to_string())?;
        }
        return Ok(());
    }
    if action == "navigate" {
        let mut url: tauri::Url = url
            .ok_or("Missing address")?
            .parse()
            .map_err(|_| "Invalid address")?;
        if !browser_url(&url) {
            return Err("Enter an HTTP or HTTPS address. Build’s internal addresses are reserved.".into());
        }
        if agent_preview {
            let allowed = session.previews.lock().unwrap();
            if !project_preview(&url) || citation.is_some() ||
                (existing.is_some() && !crate::webview_security::preview_allowed(&allowed, &label, &url)) {
                return Err("Agent preview tabs are limited to their original project server. Use a new tab for other sites.".into());
            }
        }
        if project_preview(&url) {
            if citation.is_some() {
                return Err("Open local previews directly in the address bar.".into());
            }
            session.previews.lock().unwrap().entry(label.clone()).or_default()
                .insert(url.origin().ascii_serialization());
        }
        if let Some(mut citation) = citation {
            // A model-provided directive must never highlight unchecked text.
            if let Some(fragment) = url.fragment() {
                let anchor = fragment.split(":~:").next().unwrap_or_default().to_owned();
                url.set_fragment(if anchor.is_empty() { None } else { Some(&anchor) });
            }
            citation.url = url.to_string();
            app.state::<crate::browser_citation::Citations>().set(&label, Some(citation))?;
        }
        if let Some(view) = existing {
            crate::browser_citation::deadline(view.clone(), id.clone());
            app.state::<crate::browser_presentation::Presentation>()
                .begin(&view);
            return view.navigate(url).map_err(|e| e.to_string());
        }
        let view = create(&window, &session, &page, Start::Address(url))?;
        crate::browser_citation::deadline(view, id);
        return Ok(());
    }
    let view = existing.ok_or("This tab has not loaded a website yet")?;
    match action.as_str() {
        "back" => view.eval("window.history.back()"),
        "forward" => view.eval("window.history.forward()"),
        // A blank page has no address to load again, and reports nothing if asked to.
        "reload" if !view.url().is_ok_and(|url| browser_url(&url)) => {
            return Err("This page can’t be reloaded. Enter its address again.".into());
        }
        "reload" => view.reload(),
        _ => return Err("Unknown browser action".into()),
    }
    .map_err(|e| e.to_string())
}

/// How a new tab begins.
pub(crate) enum Start {
    Address(tauri::Url),
    /// By a website, whose page stays connected to the tab.
    Opened(crate::browser_opened::Opener),
}

/// Create the page of a tab. It stays hidden until the shell lays it out.
pub(crate) fn create(
    window: &tauri::Window,
    session: &BrowserSession,
    id: &str,
    start: Start,
) -> Result<tauri::Webview, String> {
    let app = window.app_handle();
    let agent_preview = id.starts_with("preview-");
    let id = format!("{}--{id}", window.label());
    let label = label(&id)?;
    let light = session.light.clone();
    let page_id = id.clone();
    let title_id = id;
    let (url, opener) = match start {
        Start::Address(url) => (Some(url), None),
        Start::Opened(opener) => (None, Some(opener)),
    };
    // Commit Home first so WebKit's native back gesture has a destination
    // even for the first search. Only the initial visit opens this URL.
    let first_destination = Mutex::new(url);
    let home = match &opener {
        Some(_) => WebviewUrl::External("about:blank".parse().unwrap()),
        None => WebviewUrl::CustomProtocol(BROWSER_HOME.parse().unwrap()),
    };
    let previews = session.previews.clone();
    let controlled = session.controlled.clone();
    let preview_label = label.clone();
    let navigation_app = app.clone();
    let mut builder = WebviewBuilder::new(&label, home);
    #[cfg(target_os = "macos")]
    {
        builder = builder.user_agent(crate::browser_profile::user_agent());
    }
    // An agent tests with a storage of its own. It never meets the user's sign-ins.
    builder = if agent_preview || !crate::browser_profile::available() {
        let mut directory = session
            .directory
            .lock()
            .map_err(|_| "Browser storage unavailable")?;
        if directory.is_none() {
            *directory = Some(
                tempfile::Builder::new()
                    .prefix("oms-browser-")
                    .tempdir()
                    .map_err(|e| e.to_string())?,
            );
        }
        let directory = directory.as_ref().unwrap().path().join(&label);
        builder.incognito(true).data_directory(directory)
    } else {
        crate::browser_profile::keep(app, builder)?
    };
    if agent_preview {
        controlled.lock().unwrap().insert(label.clone());
        builder = builder
            .background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Disabled)
            .initialization_script(include_str!("browser_preview_init.js"))
            .on_new_window({
                let (app, label) = (app.clone(), label.clone());
                move |_, _| {
                    if let Some(view) = app.get_webview(&label) {
                        notice(&view, "Pop-up blocked. Open the destination directly in a tab.");
                    }
                    NewWindowResponse::Deny
                }
            })
            .on_download(|view, _| {
                notice(&view, "Downloads are not supported in agent previews.");
                false
            });
    } else {
        // Linux reports downloads for all tabs at once. See `browser_downloads::watch`.
        #[cfg(not(target_os = "linux"))]
        {
            builder = builder.on_download(|view, event| {
                match event {
                    DownloadEvent::Requested { url, destination } => {
                        let name = destination.file_name().unwrap_or_default().to_string_lossy().into_owned();
                        let Some(path) = crate::browser_downloads::begin(&view, url.as_str(), &name) else {
                            notice(&view, "This file could not be saved in your Downloads folder.");
                            return false;
                        };
                        *destination = path;
                    }
                    DownloadEvent::Finished { url, success, .. } => crate::browser_downloads::finish(&view, url.as_str(), success),
                    _ => {}
                }
                true
            });
        }
    }
    let opened = opener.is_some();
    if let Some(opener) = opener {
        #[cfg(target_os = "macos")]
        {
            builder = builder.with_webview_configuration(opener);
        }
        #[cfg(windows)]
        {
            builder = builder.with_environment(opener);
        }
        #[cfg(target_os = "linux")]
        {
            builder = builder.with_related_view(opener);
        }
        // It may stay empty for a while. Show it all the same.
        app.state::<crate::browser_presentation::Presentation>().opened(&label);
    }
    let builder = builder
        .initialization_script(include_str!("browser_guard_end.js"))
        .initialization_script(include_str!("browser_link_preview.js"))
        .focused(false)
        // Keep OS folder drops in the native IDE handler, including when
        // an embedded website covers the editor area.
        .on_permission_request(move |_, _| {
            // The system asks the user, for each website.
            if agent_preview { PermissionResponse::Deny } else { PermissionResponse::Default }
        })
        // App assets must not be accessible even through subresource requests.
        .on_web_resource_request(|_, response| {
            *response.status_mut() = tauri::http::StatusCode::FORBIDDEN;
            response.headers_mut().clear();
            *response.body_mut() = std::borrow::Cow::Borrowed(b"");
        })
        // This URL-only callback also receives subframe navigations. A denied
        // request does not mean the visible page failed. Keep enforcing the
        // policy without publishing a tab error; explicit addresses are
        // validated above and still return an error to the address bar.
        .on_navigation(move |url| {
            if project_preview(url) {
                return crate::webview_security::preview_allowed(&previews.lock().unwrap(), &preview_label, url);
            }
            if !agent_preview && url.scheme() == "mailto" {
                if let Some(view) = navigation_app.get_webview(&preview_label) {
                    crate::browser_opened::mail(&view, url);
                }
                return false;
            }
            (!agent_preview && (browser_url(url) || embedded_page(url))) || browser_home(url)
        })
        .on_page_load(move |view, event| {
            if matches!(event.event(), PageLoadEvent::Finished)
                && view.state::<crate::browser_presentation::Presentation>().failed(view.label())
            {
                return;
            }
            if browser_home(event.url()) {
                if matches!(event.event(), PageLoadEvent::Started) {
                    view.state::<crate::browser_presentation::Presentation>()
                        .begin(&view);
                    return;
                }
                let destination = first_destination.lock().unwrap().take();
                if let Some(url) = destination {
                    if let Err(error) = view.navigate(url) {
                        update(
                            view.app_handle(), &page_id, None, None,
                            Some(false), Some(error.to_string()),
                        );
                    }
                } else {
                    let _ = view.state::<crate::browser_citation::Citations>()
                        .set(view.label(), None);
                    update(
                        view.app_handle(), &page_id, Some(String::new()), None,
                        Some(false), Some(String::new()),
                    );
                }
                return;
            }
            if matches!(event.event(), PageLoadEvent::Started) {
                view.state::<crate::browser_citation::Citations>().begin(view.label());
                view.state::<crate::browser_presentation::Presentation>()
                    .begin(&view);
                update(
                    view.app_handle(),
                    &page_id,
                    Some(event.url().to_string()),
                    None,
                    Some(true),
                    None,
                );
                crate::browser_presentation::reveal(&view, page_id.clone(), event.url().clone(), light.load(Ordering::Relaxed));
            } else {
                if agent_preview {
                    let script = if controlled.lock().unwrap().contains(view.label()) {
                        include_str!("browser_preview_overlay.js")
                    } else {
                        "window.__buildPreview?.stop()"
                    };
                    let _ = view.eval(script);
                }
                crate::browser_citation::finish(view.clone(), page_id.clone());
                crate::browser_presentation::finish(view, page_id.clone(), event.url().clone(), light.load(Ordering::Relaxed));
            }
        })
        .on_document_title_changed(move |view, title| {
            let Ok(url) = view.url() else { return; };
            if !browser_url(&url) { return; }
            update(
                view.app_handle(),
                &title_id,
                Some(url.to_string()),
                Some(title.chars().take(256).collect()),
                None,
                None,
            );
        });
    // A background test may never be selected, and a website reads the size of
    // the tab it opened at once. Give them a usable viewport
    // until the trusted shell supplies the visible browser bounds.
    let initial_size = if agent_preview || opened {
        let scale = window.scale_factor().map_err(|e| e.to_string())?;
        window.inner_size().map_err(|e| e.to_string())?.to_logical::<f64>(scale)
    } else {
        tauri::LogicalSize::new(1.0, 1.0)
    };
    let view = window
        .add_child(
            builder,
            tauri::LogicalPosition::new(-10000.0, -10000.0),
            initial_size,
        )
        .map_err(|e| e.to_string())?;
    crate::browser_failure::watch(&view).map_err(|e| e.to_string())?;
    // Wry defaults this to false; enable WebKit's native trackpad navigation.
    #[cfg(target_os = "macos")]
    view.with_webview(|platform| unsafe {
        let native = &*platform.inner().cast::<objc2::runtime::AnyObject>();
        let _: () = objc2::msg_send![native, setAllowsBackForwardNavigationGestures: objc2::runtime::Bool::YES];
    })
    .map_err(|e| e.to_string())?;
    crate::browser_presentation::native_theme(&view, session.light.load(Ordering::Relaxed));
    view.hide().map_err(|e| e.to_string())?;
    if agent_preview {
        return Ok(view);
    }
    crate::browser_opened::watch(&view).map_err(|e| e.to_string())?;
    Ok(view)
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserBounds {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    viewport_width: f64,
}
#[tauri::command]
pub async fn browser_layout(
    app: tauri::AppHandle,
    window: tauri::Window,
    session: crate::window_state::WindowState<BrowserSession>,
    active: Option<String>,
    bounds: Option<BrowserBounds>,
    light: bool,
) -> Result<(), String> {
    let _operation = session.operations.lock().await;
    let active = active.map(|id| {
        label(&id)?;
        label(&format!("{}--{id}", window.label()))
    }).transpose()?;
    session.set_active_site(&window, active.clone().filter(|_| bounds.is_some()));
    let theme_changed = session.light.swap(light, Ordering::Relaxed) != light;
    for (label, view) in app.webviews() {
        if !label.starts_with("browser-") || view.window().label() != window.label() {
            continue;
        }
        if theme_changed {
            crate::browser_presentation::native_theme(&view, light);
            if let Ok(url) = view.url() {
                crate::browser_presentation::refresh_theme(&view, url, light);
            }
        }
        if active.as_deref() != Some(&label) || bounds.is_none() {
            if session.controlled.lock().unwrap().contains(&label) {
                // Keep the viewport and rendering surface for background screenshots.
                let width = view.size().map_err(|e| e.to_string())?.width;
                view.set_position(tauri::PhysicalPosition::new(-(width as f64) - 1.0, 0.0))
                    .map_err(|e| e.to_string())?;
                present(&view)?;
            } else {
                view.hide().map_err(|e| e.to_string())?;
            }
            continue;
        }
        let bounds = bounds.as_ref().unwrap();
        if ![
            bounds.x,
            bounds.y,
            bounds.width,
            bounds.height,
            bounds.viewport_width,
        ]
        .iter()
        .all(|v| v.is_finite())
            || bounds.viewport_width <= 0.0
            || bounds.width <= 0.0
            || bounds.height <= 0.0
        {
            return Err("Invalid browser bounds".into());
        }
        let size = view.window().inner_size().map_err(|e| e.to_string())?;
        // CSS viewport ratio includes both display DPI and the IDE's native zoom.
        let scale = size.width as f64 / bounds.viewport_width;
        let x = (bounds.x * scale).clamp(0.0, size.width as f64);
        let y = (bounds.y * scale).clamp(0.0, size.height as f64);
        let width = (bounds.width * scale).min(size.width as f64 - x).max(1.0);
        let height = (bounds.height * scale).min(size.height as f64 - y).max(1.0);
        view.set_bounds(tauri::Rect {
            position: tauri::PhysicalPosition::new(x, y).into(),
            size: tauri::PhysicalSize::new(width, height).into(),
        })
        .map_err(|e| e.to_string())?;
        present(&view)?;
    }
    Ok(())
}

fn present(view: &tauri::Webview) -> Result<(), String> {
    // Check readiness on the UI thread so a queued layout cannot reveal a
    // page after a newer navigation has hidden it.
    let presented = view.clone();
    view.run_on_main_thread(move || {
        if presented
            .state::<crate::browser_presentation::Presentation>()
            .ready(presented.label())
        {
            let _ = presented.show();
        } else {
            let _ = presented.hide();
        }
    })
    .map_err(|e| e.to_string())
}
