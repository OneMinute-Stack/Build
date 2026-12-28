use tauri::{
    AppHandle, Emitter, Manager,
    menu::{Menu, MenuItemBuilder, Submenu},
};

// App-local menu accelerators, never OS-wide global shortcuts. Editing, find-in-
// page and address-bar keys deliberately remain with their WebView. Browser
// actions route to the IDE even when the embedded website owns keyboard focus.
const SHORTCUTS: &[(&str, &str, &str)] = &[
    ("new-window", "New Window", "CmdOrCtrl+Shift+N"),
    ("open", "Open Project…", "CmdOrCtrl+O"),
    ("close-tab", "Close Active Tab", "CmdOrCtrl+Shift+X"),
    ("previous-tab", "Previous Tab", "CmdOrCtrl+Alt+ArrowLeft"),
    ("next-tab", "Next Tab", "CmdOrCtrl+Alt+ArrowRight"),
    ("search", "Search Codebase", "CmdOrCtrl+Shift+F"),
    ("profile", "Open Profile", "CmdOrCtrl+P"),
    ("command-palette", "Open Command Palette", "CmdOrCtrl+Shift+P"),
    ("page-1", "Go to Sidebar Item 1", "CmdOrCtrl+1"),
    ("page-2", "Go to Sidebar Item 2", "CmdOrCtrl+2"),
    ("page-3", "Go to Sidebar Item 3", "CmdOrCtrl+3"),
    ("page-4", "Go to Sidebar Item 4", "CmdOrCtrl+4"),
    ("page-5", "Go to Sidebar Item 5", "CmdOrCtrl+5"),
    ("page-6", "Go to Sidebar Item 6", "CmdOrCtrl+6"),
    ("page-7", "Go to Sidebar Item 7", "CmdOrCtrl+7"),
    ("sidebar", "Toggle Sidebar", "CmdOrCtrl+B"),
    ("terminal", "Toggle Terminal", "Ctrl+Backquote"),
    ("browser-reload", "Reload Webpage", "CmdOrCtrl+R"),
    ("browser-new-tab", "New Browser Tab", "CmdOrCtrl+T"),
    ("zoom-in", "Zoom In", "CmdOrCtrl+Equal"),
    ("zoom-in-shift", "Zoom In (+)", "CmdOrCtrl+Shift+Equal"),
    ("zoom-out", "Zoom Out", "CmdOrCtrl+Minus"),
];

pub fn menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    // Preserve macOS's existing Edit/Window menus. Other platforms previously
    // had no menu: do not add native editing accelerators over Monaco or sites.
    #[cfg(target_os = "macos")]
    let menu = Menu::default(app)?;
    #[cfg(not(target_os = "macos"))]
    let menu = Menu::new(app)?;
    // Native selectAll: only selects Monaco's small backing textarea on macOS.
    // Keep the Edit menu action, but let the focused editor handle the full model.
    #[cfg(target_os = "macos")]
    for entry in menu.items()? {
        if let Some(edit) = entry.as_submenu() {
            if edit.text()? != "Edit" { continue; }
            for (index, item) in edit.items()?.iter().enumerate() {
                if let Some(native) = item.as_predefined_menuitem() {
                    let (id, title, accelerator) = match native.text()?.as_str() {
                        "Select All" => ("editor-select-all", "Select All", "CmdOrCtrl+A"),
                        "Undo" => ("editor-undo", "Undo", "CmdOrCtrl+Z"),
                        "Redo" => ("editor-redo", "Redo", "CmdOrCtrl+Shift+Z"),
                        _ => continue,
                    };
                    {
                        edit.remove(native)?;
                        edit.insert(&MenuItemBuilder::with_id(id, title)
                            .accelerator(accelerator).build(app)?, index)?;

                    }
                }
            }
        }
    }
    let build = Submenu::with_id(app, "build-shortcuts", "Build", true)?;
    for &(action, title, accelerator) in SHORTCUTS {
        build.append(
            &MenuItemBuilder::with_id(format!("build-{action}"), title)
                .accelerator(accelerator)
                .build(app)?,
        )?;
    }
    // Cmd/Ctrl+D also belongs to the editor and terminal outside the browser.
    build.append(&MenuItemBuilder::with_id("build-browser-add-shortcut", "Add Page to Shortcuts")
        .enabled(false).build(app)?)?;
    menu.append(&build)?;
    Ok(menu)
}

fn active_site(window: &tauri::Window) -> Option<String> {
    window.state::<crate::window_state::WindowStates<crate::browser::BrowserSession>>()
        .get(window.label()).active_site()
}

pub fn sync_browser_shortcut(window: &tauri::Window) {
    let Some(item) = window.app_handle().menu()
        .and_then(|menu| menu.get("build-shortcuts"))
        .and_then(|item| item.as_submenu()?.get("build-browser-add-shortcut"))
        .and_then(|item| item.as_menuitem().cloned())
    else { return; };
    let enabled = active_site(window).is_some();
    let _ = item.set_accelerator(enabled.then_some("CmdOrCtrl+D"));
    let _ = item.set_enabled(enabled);
}

pub fn dispatch(app: &AppHandle, event: tauri::menu::MenuEvent) {
    if event.id().as_ref() == "build-new-window" {
        if let Err(error) = crate::desktop::new_window(app, None) { crate::desktop::report_error(app, error); }
        return;
    }
    if matches!(event.id().as_ref(), "editor-undo" | "editor-redo") {
        let action = if event.id().as_ref() == "editor-undo" { "undo" } else { "redo" };
        for view in app.webviews().values() {
            let _ = view.eval(format!("if (document.hasFocus() && document.dispatchEvent(new Event('oms-{action}', {{ cancelable: true }}))) document.execCommand('{action}');"));
        }
        return;
    }
    if event.id().as_ref() == "editor-select-all" {
        // Only the focused WebView acts. Other inputs and embedded websites keep
        // native selection; no workspace data or privileged APIs are exposed.
        for view in app.webviews().values() {
            let _ = view.eval("if (document.hasFocus() && document.dispatchEvent(new Event('oms-select-all', { cancelable: true }))) document.execCommand('selectAll');");
        }
        return;
    }
    let Some(action) = event.id().as_ref().strip_prefix("build-") else {
        return;
    };
    if action != "browser-add-shortcut" && !SHORTCUTS.iter().any(|(id, _, _)| *id == action) {
        return;
    }
    let Some(window) = app.windows().into_values().find(|window| crate::desktop::is_ide(window.label()) && window.is_focused().unwrap_or(false)) else {
        return;
    };
    run(app, &window, action);
}

pub(crate) fn run(app: &AppHandle, window: &tauri::Window, action: &str) {
    let Some(ide) = app.get_webview(window.label()) else {
        return;
    };
    if !crate::webview_security::trusted_caller(&ide) {
        return;
    }
    if action == "browser-add-shortcut" {
        // Read the actual page, including same-document navigation and fragments.
        let Some(label) = active_site(window) else { return; };
        let Some(view) = app.get_webview(&label) else { return; };
        let Ok(url) = view.url() else { return; };
        if !crate::webview_security::browser_url(&url) { return; }
        let Some((_, id)) = label.split_once("--") else { return; };
        let _ = app.emit_to(tauri::EventTarget::webview(window.label()), action,
            serde_json::json!({ "id": id, "url": url }));
        return;
    }
    if action.starts_with("page-") || matches!(action, "open" | "search" | "profile" | "command-palette" | "sidebar" | "terminal" | "browser-new-tab" | "close-tab" | "previous-tab" | "next-tab") {
        let _ = ide.set_focus();
    }
    let action = if action == "zoom-in-shift" {
        "zoom-in"
    } else {
        action
    };
    let _ = app.emit_to(tauri::EventTarget::webview(window.label()), "app-shortcut", action);
}

// On Windows/Linux these Ctrl combinations are PTY control sequences. Remove
// their accelerators while the trusted terminal owns keyboard focus. Websites
// cannot call this command or change the native menu.
#[tauri::command]
pub fn shortcut_context(app: AppHandle, terminal: bool) -> Result<(), String> {
    if cfg!(target_os = "macos") {
        return Ok(());
    }
    if let Some(menu) = app
        .menu()
        .and_then(|menu| menu.get("build-shortcuts"))
        .and_then(|item| item.as_submenu().cloned())
    {
        for &(action, _, accelerator) in SHORTCUTS {
            if !action.starts_with("page-") && !matches!(action, "open" | "search" | "profile" | "command-palette" | "sidebar" | "browser-reload" | "browser-new-tab" | "close-tab" | "previous-tab" | "next-tab") {
                continue;
            }
            if let Some(item) = menu
                .get(&format!("build-{action}"))
                .and_then(|item| item.as_menuitem().cloned())
            {
                item.set_accelerator(if terminal { None } else { Some(accelerator) })
                    .map_err(|e| e.to_string())?;
            }
        }
    }
    Ok(())
}
