//! Startup evidence must survive even when the normal page evaluator is stuck.
use std::{sync::OnceLock, time::Instant};

pub fn trace(message: &str) {
    static START: OnceLock<Instant> = OnceLock::new();
    let elapsed = START.get_or_init(Instant::now).elapsed().as_millis();
    eprintln!("[startup +{elapsed}ms] {message}");
}

/// Record what a window loads. With `BUILD_E2E_BLANK`, the first load is lost, as it can be on Windows.
pub fn navigation(label: &str, url: &tauri::Url) -> bool {
    static LOST: OnceLock<()> = OnceLock::new();
    let lost = std::env::var_os("BUILD_E2E_BLANK").is_some() && LOST.set(()).is_ok();
    trace(&format!("{label} {} {}", if lost { "does not load" } else { "loads" }, url.origin().ascii_serialization()));
    !lost
}

#[cfg(windows)]
pub fn watch_webview(app: &tauri::AppHandle) {
    use tauri::Manager;
    use webview2_com::ProcessFailedEventHandler;

    let Some(view) = app.get_webview("main") else {
        return;
    };
    let _ = view.with_webview(|platform| unsafe {
        let Ok(webview) = platform.controller().CoreWebView2() else {
            return;
        };
        let mut pid = 0;
        let _ = webview.BrowserProcessId(&mut pid);
        trace(&format!("WebView2 browser pid={pid}"));
        let failed = ProcessFailedEventHandler::create(Box::new(|_, args| {
            if let Some(args) = args {
                let mut kind = Default::default();
                args.ProcessFailedKind(&mut kind)?;
                trace(&format!("WebView2 ProcessFailed kind={}", kind.0));
            }
            Ok(())
        }));
        if let Err(error) = webview.add_ProcessFailed(&failed, &mut 0) {
            trace(&format!("cannot watch WebView2: {error}"));
        }
    });
}

// Queue separate UI-thread and renderer probes without waiting on either. A
// response here is diagnostic only and can never satisfy a failed assertion.
pub fn diagnose_timeout(view: &tauri::Webview) {
    trace(&format!("{} script callback timed out", view.label()));
    let _ = view.run_on_main_thread(|| trace("native UI thread responded"));
    #[cfg(windows)]
    if let Err(error) = view.with_webview(|platform| unsafe {
        use webview2_com::CallDevToolsProtocolMethodCompletedHandler;
        use windows_core::HSTRING;

        let Ok(webview) = platform.controller().CoreWebView2() else {
            return trace("WebView2 controller unavailable");
        };
        trace("checking renderer through WebView2 DevTools");
        let params = serde_json::json!({
            "expression": "({state:document.readyState, root:!!document.querySelector('#root > *'), painted:performance.getEntriesByType('paint').length})",
            "returnByValue": true,
        });
        let done = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(|result, reply| {
            let json = serde_json::from_str::<serde_json::Value>(&reply).unwrap_or_default();
            trace(&format!("renderer replied {result:?} {}", json["result"]["value"]));
            Ok(())
        }));
        if let Err(error) = webview.CallDevToolsProtocolMethod(
            &HSTRING::from("Runtime.evaluate"), &HSTRING::from(params.to_string()), &done,
        ) {
            trace(&format!("renderer probe failed: {error}"));
        }
    }) {
        trace(&format!("could not queue renderer probe: {error}"));
    }
}
