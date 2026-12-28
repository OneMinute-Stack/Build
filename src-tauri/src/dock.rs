//! Tauri exposes menu bars, but not NSApplication's Dock-menu delegate hook.
//! Add only the missing selectors; keep Tao's application delegate intact.
use crate::projects::Project;
use objc2::{
    MainThreadMarker, MainThreadOnly, ffi,
    rc::Retained,
    runtime::{AnyObject, Imp, Sel},
    sel,
};
use objc2_app_kit::{NSApplication, NSMenu, NSMenuItem};
use objc2_foundation::NSString;
use std::cell::RefCell;

struct Dock {
    app: tauri::AppHandle,
    menu: Option<Retained<NSMenu>>,
    projects: Vec<Project>,
}
thread_local! { static DOCK: RefCell<Option<Dock>> = const { RefCell::new(None) }; }

unsafe extern "C-unwind" fn dock_menu(
    delegate: &AnyObject,
    _: Sel,
    _: &NSApplication,
) -> *const NSMenu {
    let Some(mtm) = MainThreadMarker::new() else {
        return std::ptr::null();
    };
    DOCK.with_borrow_mut(|state| {
        let Some(state) = state else {
            return std::ptr::null();
        };
        let menu =
            NSMenu::initWithTitle(NSMenu::alloc(mtm), &NSString::from_str("OneMinute Build"));
        menu.setAutoenablesItems(false);
        let add = |title: &str, action: Sel| {
            // These selectors are installed on the retained application delegate
            // below, with the exact target/action signature expected by AppKit.
            let item = unsafe {
                NSMenuItem::initWithTitle_action_keyEquivalent(
                    NSMenuItem::alloc(mtm),
                    &NSString::from_str(title),
                    Some(action),
                    &NSString::new(),
                )
            };
            unsafe {
                item.setTarget(Some(delegate));
            }
            menu.addItem(&item);
            item
        };
        state.projects = crate::desktop::recent_projects(&state.app);
        for (index, project) in state.projects.iter().enumerate() {
            let item = add(&format!("📁 {}", project.name), recent_actions()[index].0);
            item.setToolTip(Some(&NSString::from_str(&project.path)));
        }
        if !state.projects.is_empty() {
            menu.addItem(&NSMenuItem::separatorItem(mtm));
        }
        add("New Window", sel!(ombNewWindow:));
        let pointer = Retained::as_ptr(&menu);
        state.menu = Some(menu); // AppKit borrows this menu; retain through tracking.
        pointer
    })
}

unsafe extern "C-unwind" fn new_window(_: &AnyObject, _: Sel, _: *mut AnyObject) {
    let app = DOCK.with_borrow(|state| state.as_ref().map(|state| state.app.clone()));
    if let Some(app) = app {
        if let Err(error) = crate::desktop::new_window(&app, None) {
            crate::desktop::report_error(&app, error);
        }
    }
}
// Dock actions can arrive with a nil sender, so each slot has its own
// selector. Never depend on an NSMenuItem sender or its tag/representedObject.
unsafe extern "C-unwind" fn open_recent<const INDEX: usize>(
    _: &AnyObject,
    _: Sel,
    _: *mut AnyObject,
) {
    let selected = DOCK.with_borrow(|state| {
        let state = state.as_ref()?;
        state
            .projects
            .get(INDEX)
            .map(|project| (state.app.clone(), project.path.clone()))
    });
    if let Some((app, path)) = selected {
        if !std::path::Path::new(&path).is_dir() {
            crate::desktop::report_error(
                &app,
                "The project folder is unavailable. It may have been moved or deleted.".into(),
            );
        } else {
            crate::desktop::open_folders(&app, None, vec![path.into()]);
        }
    }
}

type DockAction = unsafe extern "C-unwind" fn(&AnyObject, Sel, *mut AnyObject);
fn recent_actions() -> [(Sel, DockAction); 7] {
    [
        (sel!(ombOpenRecent0:), open_recent::<0>),
        (sel!(ombOpenRecent1:), open_recent::<1>),
        (sel!(ombOpenRecent2:), open_recent::<2>),
        (sel!(ombOpenRecent3:), open_recent::<3>),
        (sel!(ombOpenRecent4:), open_recent::<4>),
        (sel!(ombOpenRecent5:), open_recent::<5>),
        (sel!(ombOpenRecent6:), open_recent::<6>),
    ]
}

pub fn install(app: &tauri::AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let mtm = MainThreadMarker::new().ok_or("Dock setup requires the main thread")?;
    let application = NSApplication::sharedApplication(mtm);
    let delegate = application
        .delegate()
        .ok_or("Missing application delegate")?;
    // class_addMethod never overwrites Tao's implementation. Function-pointer
    // casts are paired with Objective-C encodings matching the Rust callbacks.
    let installed = unsafe {
        let object: &AnyObject = (*delegate).as_ref();
        let class = std::ptr::from_ref(object.class()).cast_mut();
        let menu_installed = ffi::class_addMethod(
            class,
            sel!(applicationDockMenu:),
            std::mem::transmute::<
                unsafe extern "C-unwind" fn(&AnyObject, Sel, &NSApplication) -> *const NSMenu,
                Imp,
            >(dock_menu),
            c"@@:@".as_ptr(),
        )
        .as_bool()
            && ffi::class_addMethod(
                class,
                sel!(ombNewWindow:),
                std::mem::transmute::<
                    unsafe extern "C-unwind" fn(&AnyObject, Sel, *mut AnyObject),
                    Imp,
                >(new_window),
                c"v@:@".as_ptr(),
            )
            .as_bool();
        let actions_installed = recent_actions().into_iter().all(|(selector, action)| {
            ffi::class_addMethod(
                class,
                selector,
                std::mem::transmute::<DockAction, Imp>(action),
                c"v@:@".as_ptr(),
            )
            .as_bool()
        });
        menu_installed && actions_installed
    };
    if !installed {
        return Err("Unable to install Dock menu selectors".into());
    }
    DOCK.with_borrow_mut(|state| {
        *state = Some(Dock {
            app: app.clone(),
            menu: None,
            projects: Vec::new(),
        })
    });
    Ok(())
}
