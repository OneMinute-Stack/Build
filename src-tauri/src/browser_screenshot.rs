// Capture only the child WebView, never the desktop or the IDE's chat and editor.
use base64::{Engine, engine::general_purpose::STANDARD};
use tauri::Webview;
use tokio::sync::oneshot;

const MAX_BYTES: usize = 4 * 1024 * 1024;
type Sender = oneshot::Sender<Option<Vec<u8>>>;

pub async fn capture(view: &Webview) -> Result<String, String> {
    let (send, receive) = oneshot::channel();
    view.with_webview(move |platform| snapshot(platform, send))
        .map_err(|e| e.to_string())?;
    let png = tokio::time::timeout(std::time::Duration::from_secs(6), receive)
        .await
        .ok()
        .and_then(Result::ok)
        .flatten()
        .filter(|bytes| !bytes.is_empty() && bytes.len() <= MAX_BYTES)
        .ok_or("Could not capture this preview. Try a smaller viewport or use snapshot.")?;
    Ok(format!("data:image/png;base64,{}", STANDARD.encode(png)))
}

#[cfg(target_os = "macos")]
fn snapshot(platform: tauri::webview::PlatformWebview, send: Sender) {
    use block2::RcBlock;
    use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSImage};
    use objc2_foundation::{NSDictionary, NSError};
    use objc2_web_kit::WKWebView;
    let pending = std::cell::RefCell::new(Some(send));
    // Tauri supplies a WKWebView on the main thread. The image is borrowed
    // from WebKit only for the duration of the completion handler.
    unsafe {
        let webview = &*platform.inner().cast::<WKWebView>();
        let callback = RcBlock::new(move |image: *mut NSImage, _: *mut NSError| {
            let Some(send) = pending.take() else { return };
            let png = image
                .as_ref()
                .and_then(|image| image.TIFFRepresentation())
                .and_then(|data| NSBitmapImageRep::imageRepWithData(&data))
                .and_then(|bitmap| {
                    bitmap.representationUsingType_properties(
                        NSBitmapImageFileType::PNG,
                        &NSDictionary::new(),
                    )
                })
                .filter(|data| data.length() <= MAX_BYTES)
                .map(|data| data.to_vec());
            let _ = send.send(png);
        });
        webview.takeSnapshotWithConfiguration_completionHandler(None, &callback);
    }
}

#[cfg(target_os = "linux")]
fn snapshot(platform: tauri::webview::PlatformWebview, send: Sender) {
    use webkit2gtk::{SnapshotOptions, SnapshotRegion, WebViewExt, gio};
    platform.inner().snapshot(
        SnapshotRegion::Visible,
        SnapshotOptions::empty(),
        None::<&gio::Cancellable>,
        move |result| {
            let mut png = Vec::new();
            let ok = result.is_ok_and(|surface| surface.write_to_png(&mut png).is_ok());
            let _ = send.send(ok.then_some(png));
        },
    );
}

#[cfg(windows)]
fn snapshot(platform: tauri::webview::PlatformWebview, send: Sender) {
    use webview2_com::{
        CapturePreviewCompletedHandler,
        Microsoft::Web::WebView2::Win32::COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG,
    };
    use windows::Win32::UI::Shell::{IStream_Read, IStream_Reset, IStream_Size, SHCreateMemStream};
    // WebView2 writes the viewport to a memory stream on the UI thread.
    unsafe {
        let Some(stream) = SHCreateMemStream(None) else {
            return;
        };
        let output = stream.clone();
        let done = CapturePreviewCompletedHandler::create(Box::new(move |result| {
            result?;
            let size = IStream_Size(&output)?;
            if size <= MAX_BYTES as u64 {
                let mut bytes = vec![0u8; size as usize];
                IStream_Reset(&output)?;
                IStream_Read(&output, bytes.as_mut_ptr().cast(), size as u32)?;
                let _ = send.send(Some(bytes));
            }
            Ok(())
        }));
        if let Ok(webview) = platform.controller().CoreWebView2() {
            let _ = webview.CapturePreview(
                COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG,
                &stream,
                &done,
            );
        }
    }
}
