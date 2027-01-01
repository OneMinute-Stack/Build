//! Tabs that websites open, such as links to a new tab and sign-in windows. They stay connected
//! to the page that opened them: it can receive the result, and they can close themselves.
use crate::{
    browser::{BrowserSession, Start},
    window_state::WindowStates,
};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use tauri::{Emitter, Manager, Webview};

/// What the system needs to connect a new page to the one that opened it.
#[cfg(target_os = "macos")]
pub type Opener = objc2::rc::Retained<objc2_web_kit::WKWebViewConfiguration>;
#[cfg(windows)]
pub type Opener = webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Environment;
#[cfg(target_os = "linux")]
pub type Opener = webkit2gtk::WebView;

/// Passes something of the interface thread through a task that returns to that thread.
struct Main<T>(T);
unsafe impl<T> Send for Main<T> {}
impl<T> Main<T> {
    // A method, because closures would otherwise capture only the field.
    fn take(self) -> T {
        self.0
    }
}

/// Answer website `view` when it opens and closes tabs, and when it asks a question.
pub fn watch(view: &Webview) -> tauri::Result<()> {
    let site = view.clone();
    view.with_webview(move |platform| system::watch(site, &platform))
}

/// Hand a link for an email to the mail app. Pages can also follow one by themselves, so ask.
pub fn mail(site: &Webview, url: &tauri::Url) -> bool {
    if url.scheme() != "mailto" {
        return false;
    }
    static ASKING: AtomicBool = AtomicBool::new(false);
    if ASKING.swap(true, Ordering::Relaxed) {
        return true;
    }
    let (site, url) = (site.clone(), url.to_string());
    tauri::async_runtime::spawn(async move {
        let host = site.url().ok().and_then(|url| url.host_str().map(str::to_owned)).unwrap_or_else(|| "This page".into());
        let to: String = url.trim_start_matches("mailto:").split('?').next().unwrap_or_default().chars().take(200).collect();
        let question = crate::native_ui::Question {
            title: "Open your email app?",
            message: format!("{host} wants to write an email{}{to}.", if to.is_empty() { "" } else { " to " }),
            accept: "Open",
            warning: false,
        };
        if crate::native_ui::confirm(site.app_handle(), &site.window(), question).await {
            if let Err(error) = crate::native_ui::open_url(site.app_handle(), &url) {
                crate::browser::notice(&site, &format!("Could not open your email app: {error}"));
            }
        }
        ASKING.store(false, Ordering::Relaxed);
    });
    true
}

/// Open a tab for a website. Runs on the interface thread, in place of the system's own window.
fn open(site: &Webview, address: &str, opener: Opener) -> Option<Webview> {
    static SEQUENCE: AtomicU64 = AtomicU64::new(1);
    let window = site.window();
    let session = site.state::<WindowStates<BrowserSession>>().get(window.label());
    // Pages often open an empty tab first and fill it later.
    let address = if address.is_empty() { "about:blank" } else { address };
    let url = address.parse::<tauri::Url>().ok();
    if url.as_ref().is_some_and(|url| mail(site, url)) {
        return None;
    }
    let Some(url) = url.filter(|url| session.may_open(site.label(), url)) else {
        crate::browser::notice(site, "Build can’t open this kind of link in a tab.");
        return None;
    };
    let id = format!("opened-{}", SEQUENCE.fetch_add(1, Ordering::Relaxed));
    let label = crate::browser::label(&format!("{}--{id}", window.label())).ok()?;
    session.inherit(site.label(), &label);
    let tab = match crate::browser::create(&window, &session, &id, Start::Opened(opener)) {
        Ok(tab) => tab,
        Err(error) => {
            crate::browser::notice(site, &format!("Could not open the new tab: {error}"));
            return None;
        }
    };
    let (_, from) = site.label().split_once("--")?;
    let _ = site.app_handle().emit_to(
        tauri::EventTarget::webview(window.label()),
        "browser-opened",
        serde_json::json!({ "id": id, "opener": from, "url": url.as_str() }),
    );
    Some(tab)
}

/// A page asked to close its own tab, as sign-in windows do at the end.
fn close(site: &Webview) {
    eprintln!("[download] page asks to close {}", site.label());
    let site = site.clone();
    tauri::async_runtime::spawn(async move {
        // Windows closes a new tab that only began a download, and reports the download
        // shortly after. Without the tab, nobody would learn that the file was saved.
        #[cfg(windows)]
        if site.state::<crate::browser_presentation::Presentation>().empty(site.label()) {
            tokio::time::sleep(std::time::Duration::from_secs(1)).await;
        }
        let Some((_, id)) = site.label().split_once("--") else { return; };
        let _ = site.app_handle().emit_to(
            tauri::EventTarget::webview(site.window().label()),
            "browser-closed",
            serde_json::json!({ "id": id }),
        );
    });
}

#[cfg(target_os = "macos")]
mod system {
    use super::{Main, close, open};
    use block2::{Block, RcBlock};
    use objc2::{
        DefinedClass, MainThreadMarker, MainThreadOnly, define_class, ffi, msg_send,
        rc::{Retained, Weak}, runtime::{AnyObject, Bool, NSObject, Sel},
    };
    use objc2_foundation::NSString;
    use objc2_web_kit::WKWebViewConfiguration;
    use tauri::{Manager, Webview};

    struct Site {
        view: Webview,
        wry: Weak<AnyObject>,
    }

    define_class!(
        // Stands in front of Wry's delegate and hands it everything else.
        #[unsafe(super(NSObject))]
        #[thread_kind = MainThreadOnly]
        #[ivars = Site]
        struct Requests;

        impl Requests {
            #[unsafe(method_id(webView:createWebViewWithConfiguration:forNavigationAction:windowFeatures:))]
            fn create(&self, _page: &AnyObject, configuration: &WKWebViewConfiguration, action: &AnyObject, _features: &AnyObject) -> Option<Retained<AnyObject>> {
                self.tab(configuration, action)
            }

            #[unsafe(method(webViewDidClose:))]
            fn close(&self, _page: &AnyObject) {
                close(&self.ivars().view);
            }

            #[unsafe(method(webView:runJavaScriptAlertPanelWithMessage:initiatedByFrame:completionHandler:))]
            fn alert(&self, _page: &AnyObject, message: &NSString, frame: &AnyObject, done: &Block<dyn Fn()>) {
                self.ask(message, frame, false, done.copy(), |done, _| done.call(()));
            }

            #[unsafe(method(webView:runJavaScriptConfirmPanelWithMessage:initiatedByFrame:completionHandler:))]
            fn confirm(&self, _page: &AnyObject, message: &NSString, frame: &AnyObject, done: &Block<dyn Fn(Bool)>) {
                self.ask(message, frame, true, done.copy(), |done, answer| done.call((Bool::new(answer),)));
            }

            #[unsafe(method(respondsToSelector:))]
            fn responds(&self, method: Sel) -> Bool {
                let own: Bool = unsafe { msg_send![super(self), respondsToSelector: method] };
                Bool::new(own.as_bool() || self.ivars().wry.load().is_some_and(|wry| {
                    let responds: Bool = unsafe { msg_send![&*wry, respondsToSelector: method] };
                    responds.as_bool()
                }))
            }

            #[unsafe(method(forwardingTargetForSelector:))]
            fn forward(&self, _method: Sel) -> *mut AnyObject {
                self.ivars().wry.load().map_or(std::ptr::null_mut(), Retained::autorelease_return)
            }
        }
    );

    impl Requests {
        fn tab(&self, configuration: &WKWebViewConfiguration, action: &AnyObject) -> Option<Retained<AnyObject>> {
            let address = unsafe {
                let request: Retained<AnyObject> = msg_send![action, request];
                let url: Option<Retained<AnyObject>> = msg_send![&*request, URL];
                url.and_then(|url| -> Option<Retained<NSString>> { msg_send![&*url, absoluteString] })
            };
            let address = address.map(|text| text.to_string()).unwrap_or_default();
            let tab = open(&self.ivars().view, &address, configuration.into())?;
            // Runs at once on this thread. The system needs the page as its answer.
            let (send, receive) = std::sync::mpsc::channel();
            tab.with_webview(move |platform| {
                let _ = send.send(Main(unsafe { Retained::retain(platform.inner().cast::<AnyObject>()) }));
            }).ok()?;
            receive.try_recv().ok()?.take()
        }

        /// Show a question of the page. macOS leaves this to the app, and the page waits for it.
        fn ask<F: ?Sized + 'static>(&self, message: &NSString, frame: &AnyObject, choice: bool, done: RcBlock<F>, answer: fn(&Block<F>, bool)) {
            let host: Option<Retained<NSString>> = unsafe {
                let origin: Retained<AnyObject> = msg_send![frame, securityOrigin];
                msg_send![&*origin, host]
            };
            let host = host.map(|host| host.to_string()).filter(|host| !host.is_empty()).unwrap_or_else(|| "This page".into());
            let message: String = message.to_string().chars().take(2000).collect();
            let (view, done) = (self.ivars().view.clone(), Main(done));
            tauri::async_runtime::spawn(async move {
                let (app, window, title) = (view.app_handle(), view.window(), format!("{host} says"));
                let accepted = if choice {
                    let question = crate::native_ui::Question { title: &title, message, accept: "OK", warning: false };
                    crate::native_ui::confirm(app, &window, question).await
                } else {
                    crate::native_ui::tell(app, &window, &title, message).await;
                    true
                };
                let _ = app.run_on_main_thread(move || answer(&done.take(), accepted));
            });
        }
    }

    pub fn watch(view: Webview, platform: &tauri::webview::PlatformWebview) {
        static KEY: u8 = 0;
        let Some(thread) = MainThreadMarker::new() else { return; };
        unsafe {
            let page = &*platform.inner().cast::<AnyObject>();
            // Only a click may open a tab. Other apps allow it at any time by default.
            let configuration: Retained<WKWebViewConfiguration> = msg_send![page, configuration];
            let preferences: Retained<AnyObject> = msg_send![&*configuration, preferences];
            let _: () = msg_send![&*preferences, setJavaScriptCanOpenWindowsAutomatically: Bool::NO];
            let wry: Option<Retained<AnyObject>> = msg_send![page, UIDelegate];
            let Some(wry) = wry else { return; };
            let requests = Requests::alloc(thread).set_ivars(Site { view, wry: Weak::from_retained(&wry) });
            let requests: Retained<Requests> = msg_send![super(requests), init];
            let _: () = msg_send![page, setUIDelegate: &*requests];
            // The page only refers to its delegate. Keep it for as long as the page.
            ffi::objc_setAssociatedObject(
                std::ptr::from_ref(page).cast_mut(), (&raw const KEY).cast(),
                Retained::as_ptr(&requests).cast_mut().cast(), ffi::OBJC_ASSOCIATION_RETAIN_NONATOMIC,
            );
        }
    }
}

#[cfg(windows)]
mod system {
    use super::{Main, close, open};
    use tauri::{Manager, Webview};
    use webview2_com::{NewWindowRequestedEventHandler, WindowCloseRequestedEventHandler, take_pwstr};
    use windows_core::{BOOL, PWSTR};

    pub fn watch(view: Webview, platform: &tauri::webview::PlatformWebview) {
        let environment = platform.environment();
        let mut token = 0;
        unsafe {
            let Ok(page) = platform.controller().CoreWebView2() else { return; };
            let site = view.clone();
            let _ = page.add_NewWindowRequested(&NewWindowRequestedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()); };
                args.SetHandled(true)?;
                let mut clicked = BOOL::default();
                args.IsUserInitiated(&mut clicked)?;
                if !clicked.as_bool() {
                    crate::browser::notice(&site, "Build blocked a pop-up from this page.");
                    return Ok(());
                }
                let mut address = PWSTR::null();
                args.Uri(&mut address)?;
                let address = take_pwstr(address);
                let request = Main((args.GetDeferral()?, args, environment.clone()));
                let site = site.clone();
                // Creating a page inside this callback would block forever. Return first.
                tauri::async_runtime::spawn(async move {
                    let app = site.app_handle().clone();
                    let _ = app.run_on_main_thread(move || {
                        let (deferral, args, environment) = request.take();
                        let Some(tab) = open(&site, &address, environment) else {
                            let _ = deferral.Complete();
                            return;
                        };
                        let request = Main((deferral, args));
                        let _ = tab.with_webview(move |platform| {
                            let (deferral, args) = request.take();
                            if let Ok(page) = platform.controller().CoreWebView2() {
                                let _ = args.SetNewWindow(&page);
                            }
                            let _ = deferral.Complete();
                        });
                    });
                });
                Ok(())
            })), &mut token);
            let _ = page.add_WindowCloseRequested(&WindowCloseRequestedEventHandler::create(Box::new(move |_, _| {
                close(&view);
                Ok(())
            })), &mut token);
        }
    }
}

#[cfg(target_os = "linux")]
mod system {
    use super::{Main, close, open};
    use tauri::Webview;
    use webkit2gtk::{URIRequestExt, WebViewExt, glib::prelude::Cast};

    pub fn watch(view: Webview, platform: &tauri::webview::PlatformWebview) {
        let page = platform.inner();
        crate::browser_downloads::watch(&view, &page);
        let site = view.clone();
        // Without a click, WebKitGTK already refuses.
        page.connect_create(move |page, action| {
            let address = action.request().and_then(|request| request.uri()).unwrap_or_default();
            let tab = open(&site, &address, page.clone())?;
            // Runs at once on this thread. The system needs the page as its answer.
            let (send, receive) = std::sync::mpsc::channel();
            tab.with_webview(move |platform| {
                let _ = send.send(Main(platform.inner()));
            }).ok()?;
            receive.try_recv().ok().map(|page| page.take().upcast())
        });
        page.connect_close(move |_| close(&view));
    }
}
