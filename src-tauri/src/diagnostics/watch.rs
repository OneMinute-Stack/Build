//! Failures that do not end Build's own process.
use super::{Details, Kind, Phase, REPORTER, report};
use std::time::Duration;
use tauri::{AppHandle, Manager, Webview};
use tauri_plugin_updater::Error;

/// A window that stays empty looks like a failed start to the user.
pub fn startup(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(60)).await;
        if app.get_webview("main").is_some() && REPORTER.get().is_some_and(|reporter| reporter.phase() < Phase::Ready) {
            report(Kind::Startup, "interface_timeout", Details::default());
        }
    });
}

#[cfg(target_os = "macos")]
pub fn process_ended(webview: &Webview) {
    if crate::desktop::is_ide(webview.label()) {
        report(Kind::Webview, "process_ended", Details::default());
    }
}

/// Pages in the integrated browser may fail on their own. Only Build's interface counts.
pub fn interface(webview: &Webview) {
    if !crate::desktop::is_ide(webview.label()) {
        return;
    }
    #[cfg(windows)]
    let _ = webview.with_webview(|platform| unsafe {
        use webview2_com::ProcessFailedEventHandler;
        let Ok(webview) = platform.controller().CoreWebView2() else { return };
        let failed = ProcessFailedEventHandler::create(Box::new(|_, args| {
            if let Some(args) = args {
                let mut kind = Default::default();
                args.ProcessFailedKind(&mut kind)?;
                // The others are helper processes that restart on their own.
                let cause = match kind.0 {
                    0 => "browser_exited",
                    1 => "renderer_exited",
                    2 => "renderer_unresponsive",
                    _ => return Ok(()),
                };
                report(Kind::Webview, cause, Details::default());
            }
            Ok(())
        }));
        let _ = webview.add_ProcessFailed(&failed, &mut 0);
    });
    #[cfg(target_os = "linux")]
    let _ = webview.with_webview(|platform| {
        use webkit2gtk::{WebProcessTerminationReason, WebViewExt};
        platform.inner().connect_web_process_terminated(|_, reason| {
            let cause = match reason {
                WebProcessTerminationReason::Crashed => "process_ended",
                WebProcessTerminationReason::ExceededMemoryLimit => "out_of_memory",
                _ => return,
            };
            report(Kind::Webview, cause, Details::default());
        });
    });
}

/// Being offline or refusing a password prompt is not a failure of the update.
pub fn update_failed(error: &Error) {
    let (cause, code) = match error {
        Error::Reqwest(_) | Error::ReleaseNotFound | Error::AuthenticationFailed => return,
        Error::Minisign(_) | Error::Base64(_) | Error::SignatureUtf8(_) | Error::SignedVersionMismatch { .. } | Error::MissingSignedVersion => ("verification_failed", None),
        Error::Network(_) => ("download_rejected", None),
        Error::Serialization(_) | Error::TargetNotFound(_) | Error::TargetsNotFound(_) => ("invalid_release", None),
        Error::Io(error) => ("storage_failed", error.raw_os_error()),
        _ => ("install_failed", None),
    };
    report(Kind::Update, cause, Details { code: code.map(|code| format!("0x{code:08X}")), ..Details::default() });
}
