//! Resolve Finder's native file URLs directly at the drop destination. This
//! avoids WebKit/Tauri losing file-reference URLs before the Rust drop event.
use objc2::{
    ClassType, ffi,
    runtime::{AnyClass, AnyObject, Bool, Imp, ProtocolObject, Sel},
    sel,
};
use objc2_app_kit::NSDraggingInfo;
use objc2_foundation::{NSArray, NSString, NSURL};
use std::{path::PathBuf, sync::OnceLock};
use tauri::Manager;

struct Handlers {
    enter: Imp,
    drop: Imp,
}
static HANDLERS: OnceLock<Handlers> = OnceLock::new();
static APP: OnceLock<tauri::AppHandle> = OnceLock::new();

pub fn file_path(url: &tauri::Url) -> Option<PathBuf> {
    if url.scheme() != "file" {
        return None;
    }
    let native = NSURL::URLWithString(&NSString::from_str(url.as_str()))?;
    native
        .filePathURL()?
        .path()
        .map(|path| PathBuf::from(path.to_string()))
}

fn folders(info: &ProtocolObject<dyn NSDraggingInfo>) -> Vec<PathBuf> {
    let pasteboard = info.draggingPasteboard();
    let classes = NSArray::from_slice(&[NSURL::class()]);
    let Some(items) = (unsafe { pasteboard.readObjectsForClasses_options(&classes, None) }) else {
        return Vec::new();
    };
    items
        .iter()
        .filter_map(|item| {
            let url = item.downcast_ref::<NSURL>()?;
            if !url.isFileURL() {
                return None;
            }
            let path = PathBuf::from(url.filePathURL()?.path()?.to_string());
            path.is_dir().then_some(path)
        })
        .collect()
}

type Enter =
    unsafe extern "C-unwind" fn(&AnyObject, Sel, &ProtocolObject<dyn NSDraggingInfo>) -> usize;
type Drop =
    unsafe extern "C-unwind" fn(&AnyObject, Sel, &ProtocolObject<dyn NSDraggingInfo>) -> Bool;

unsafe extern "C-unwind" fn enter(
    view: &AnyObject,
    selector: Sel,
    info: &ProtocolObject<dyn NSDraggingInfo>,
) -> usize {
    if !folders(info).is_empty() {
        return 1;
    } // NSDragOperationCopy
    let Some(handlers) = HANDLERS.get() else {
        return 0;
    };
    unsafe { std::mem::transmute::<Imp, Enter>(handlers.enter)(view, selector, info) }
}
unsafe extern "C-unwind" fn drop_folder(
    view: &AnyObject,
    selector: Sel,
    info: &ProtocolObject<dyn NSDraggingInfo>,
) -> Bool {
    let paths = folders(info);
    if !paths.is_empty() {
        if let Some(app) = APP.get() {
            crate::desktop::open_folders(app, None, paths);
            return Bool::YES;
        }
    }
    let Some(handlers) = HANDLERS.get() else {
        return Bool::NO;
    };
    unsafe { std::mem::transmute::<Imp, Drop>(handlers.drop)(view, selector, info) }
}

// class_replaceMethod returns None when adding an override for an inherited
// method. That is success, not a missing selector. Resolve both originals and
// their ABI encodings through the class hierarchy before changing either one.
unsafe fn install_hooks(class: &AnyClass, handlers: &OnceLock<Handlers>) -> bool {
    if handlers.get().is_some() {
        return true;
    }
    unsafe {
        let enter_method = ffi::class_getInstanceMethod(class, sel!(draggingEntered:));
        let drop_method = ffi::class_getInstanceMethod(class, sel!(performDragOperation:));
        if enter_method.is_null() || drop_method.is_null() {
            return false;
        }
        let (Some(original_enter), Some(original_drop)) = (
            ffi::method_getImplementation(enter_method),
            ffi::method_getImplementation(drop_method),
        ) else {
            return false;
        };
        let enter_encoding = ffi::method_getTypeEncoding(enter_method);
        let drop_encoding = ffi::method_getTypeEncoding(drop_method);
        if enter_encoding.is_null() || drop_encoding.is_null() {
            return false;
        }
        // Publish fallbacks before installing callbacks. Installation is on
        // the UI thread; subsequent page loads leave the originals untouched.
        if handlers
            .set(Handlers {
                enter: original_enter,
                drop: original_drop,
            })
            .is_err()
        {
            return true;
        }
        let class = std::ptr::from_ref(class).cast_mut();
        ffi::class_replaceMethod(
            class,
            sel!(draggingEntered:),
            std::mem::transmute::<Enter, Imp>(enter),
            enter_encoding,
        );
        ffi::class_replaceMethod(
            class,
            sel!(performDragOperation:),
            std::mem::transmute::<Drop, Imp>(drop_folder),
            drop_encoding,
        );
        true
    }
}

pub fn install(view: &tauri::Webview) {
    let _ = APP.set(view.app_handle().clone());
    if let Err(error) = view.with_webview(|platform| {
        let Some(view) = (unsafe { platform.inner().cast::<AnyObject>().as_ref() }) else {
            return;
        };
        if !unsafe { install_hooks(view.class(), &HANDLERS) } {
            eprintln!("Native folder hook unavailable; using Tauri drop events");
        }
    }) {
        eprintln!("Could not install native folder hook: {error}");
    }
}
