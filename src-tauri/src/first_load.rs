//! A window can stay empty because the system's WebView never starts to load its page. This was
//! seen on Windows, where everything else in the app kept working. Loading again helps.
use std::{collections::HashSet, sync::Mutex, time::Duration};
use tauri::{Manager, Webview};

static STARTED: Mutex<Option<HashSet<String>>> = Mutex::new(None);

pub fn started(label: &str) {
    STARTED.lock().unwrap().get_or_insert_default().insert(label.to_owned());
}

pub fn watch(webview: &Webview) {
    let webview = webview.clone();
    tauri::async_runtime::spawn(async move {
        for pause in [10, 20] {
            tokio::time::sleep(Duration::from_secs(pause)).await;
            let label = webview.label();
            let loaded = STARTED.lock().unwrap().as_ref().is_some_and(|started| started.contains(label));
            if loaded || webview.app_handle().get_webview(label).is_none() {
                return;
            }
            #[cfg(feature = "e2e")]
            crate::e2e::startup::trace(&format!("{label} is still empty, loading it again"));
            let _ = webview.navigate(page(&webview));
        }
    });
}

fn page(webview: &Webview) -> tauri::Url {
    #[cfg(debug_assertions)]
    if let Some(address) = &webview.app_handle().config().build.dev_url {
        return address.clone();
    }
    let _ = webview;
    let address = if cfg!(windows) { "http://tauri.localhost/" } else { "tauri://localhost/" };
    address.parse().expect("a fixed address")
}
