//! Pages that cannot be reached. An explanation is loaded in their place. It keeps
//! the address, so Reload tries again and Back returns to the page before.
//! Windows shows its own explanation.

fn explanation(address: &tauri::Url, reason: &str) -> String {
    let hint = if crate::webview_security::project_preview(address) {
        "Check that your project is running, then reload this page."
    } else {
        "Check the address and your connection, then reload this page."
    };
    let escape = |text: &str| text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;");
    include_str!("browser_failure.html")
        .replace("{host}", &escape(address.host_str().unwrap_or_default()))
        .replace("{hint}", hint)
        .replace("{reason}", &escape(reason))
}

/// Report failed pages of this website view.
pub fn watch(view: &tauri::Webview) -> tauri::Result<()> {
    #[cfg(target_os = "linux")]
    {
        let owner = view.clone();
        return view.with_webview(move |platform| linux::watch(owner, &platform.inner()));
    }
    #[cfg(target_os = "macos")]
    return view.with_webview(|platform| unsafe { macos::watch(&*platform.inner().cast()) });
    #[cfg(not(any(target_os = "linux", target_os = "macos")))]
    {
        let _ = view;
        Ok(())
    }
}

#[cfg(target_os = "linux")]
mod linux {
    use tauri::Manager;
    use webkit2gtk::{LoadEvent, NetworkError, PolicyError, WebView, WebViewExt};

    pub fn watch(view: tauri::Webview, page: &WebView) {
        page.connect_load_failed(move |page, event, url, error| {
            // Show what has arrived when the connection drops after the page began.
            if event == LoadEvent::Committed
                || error.matches(NetworkError::Cancelled)
                || error.matches(PolicyError::FrameLoadInterruptedByPolicyChange)
            {
                return true;
            }
            let Ok(address) = url.parse() else { return false; };
            // The end of the failed page is reported too, after this returns.
            view.state::<crate::browser_presentation::Presentation>().fail(view.label());
            page.load_alternate_html(&super::explanation(&address, error.message()), url, Some(url));
            true
        });
    }
}

#[cfg(target_os = "macos")]
mod macos {
    // Wry only passes on the pages that load, so a tab would otherwise load forever.
    use objc2::{
        DefinedClass, MainThreadMarker, MainThreadOnly, define_class, ffi, msg_send,
        rc::{Retained, Weak}, runtime::{AnyObject, Bool, NSObject, Sel}, sel,
    };
    use objc2_foundation::NSString;

    define_class!(
        // Stands in front of Wry's delegate and hands it everything else.
        #[unsafe(super(NSObject))]
        #[thread_kind = MainThreadOnly]
        #[ivars = Weak<AnyObject>]
        struct Failures;

        impl Failures {
            #[unsafe(method(webView:didFailProvisionalNavigation:withError:))]
            fn unreachable(&self, page: &AnyObject, navigation: *mut AnyObject, error: &AnyObject) {
                match failure(error) {
                    Failure::Replaced => {}
                    Failure::Unreachable(url, reason) if explain(page, &url, &reason) => {}
                    _ => self.finish(page, navigation),
                }
            }

            // The connection dropped after the page began. Show what has arrived.
            #[unsafe(method(webView:didFailNavigation:withError:))]
            fn interrupted(&self, page: &AnyObject, navigation: *mut AnyObject, error: &AnyObject) {
                if !matches!(failure(error), Failure::Replaced) {
                    self.finish(page, navigation);
                }
            }

            #[unsafe(method(respondsToSelector:))]
            fn responds(&self, method: Sel) -> Bool {
                let own: Bool = unsafe { msg_send![super(self), respondsToSelector: method] };
                Bool::new(own.as_bool() || self.ivars().load().is_some_and(|wry| {
                    let responds: Bool = unsafe { msg_send![&*wry, respondsToSelector: method] };
                    responds.as_bool()
                }))
            }

            #[unsafe(method(forwardingTargetForSelector:))]
            fn forward(&self, _method: Sel) -> *mut AnyObject {
                self.ivars().load().map_or(std::ptr::null_mut(), Retained::autorelease_return)
            }
        }
    );

    impl Failures {
        /// Tell Build that loading has ended, as the other systems do.
        fn finish(&self, page: &AnyObject, navigation: *mut AnyObject) {
            if let Some(wry) = self.ivars().load() {
                let _: () = unsafe { msg_send![&*wry, webView: page, didFinishNavigation: navigation] };
            }
        }
    }

    enum Failure {
        /// Another address was opened meanwhile. That one reports for itself.
        Replaced,
        /// There is no page to show: a download, an empty answer or a refused address.
        Nothing,
        Unreachable(String, String),
    }

    fn failure(error: &AnyObject) -> Failure {
        let text = |value: Option<Retained<NSString>>| value.map(|text| text.to_string());
        let (code, domain, url, reason) = unsafe {
            let details: Retained<AnyObject> = msg_send![error, userInfo];
            let address: Option<Retained<AnyObject>> = msg_send![&*details, objectForKey: &*NSString::from_str("NSErrorFailingURLKey")];
            let code: isize = msg_send![error, code];
            (
                code,
                text(msg_send![error, domain]),
                address.and_then(|url| text(msg_send![&*url, absoluteString])),
                text(msg_send![error, localizedDescription]),
            )
        };
        match (domain.as_deref(), code, url) {
            (Some("NSURLErrorDomain"), -999, _) => Failure::Replaced,
            (Some("NSURLErrorDomain"), _, Some(url)) => Failure::Unreachable(url, reason.unwrap_or_default()),
            _ => Failure::Nothing,
        }
    }

    /// Safari shows its own explanations this way.
    fn explain(page: &AnyObject, url: &str, reason: &str) -> bool {
        let load = sel!(_loadAlternateHTMLString:baseURL:forUnreachableURL:);
        let Ok(address) = url.parse() else { return false; };
        let html = NSString::from_str(&super::explanation(&address, reason));
        unsafe {
            let supported: Bool = msg_send![page, respondsToSelector: load];
            let address: Option<Retained<AnyObject>> = msg_send![objc2::class!(NSURL), URLWithString: &*NSString::from_str(url)];
            let Some(address) = address.filter(|_| supported.as_bool()) else { return false; };
            let _: () = msg_send![page, _loadAlternateHTMLString: &*html, baseURL: &*address, forUnreachableURL: &*address];
        }
        true
    }

    pub unsafe fn watch(page: &AnyObject) {
        static KEY: u8 = 0;
        let Some(thread) = MainThreadMarker::new() else { return; };
        unsafe {
            let wry: Option<Retained<AnyObject>> = msg_send![page, navigationDelegate];
            let Some(wry) = wry else { return; };
            let failures = Failures::alloc(thread).set_ivars(Weak::from_retained(&wry));
            let failures: Retained<Failures> = msg_send![super(failures), init];
            let _: () = msg_send![page, setNavigationDelegate: &*failures];
            // The page only refers to its delegate. Keep it for as long as the page.
            ffi::objc_setAssociatedObject(
                std::ptr::from_ref(page).cast_mut(), (&raw const KEY).cast(),
                Retained::as_ptr(&failures).cast_mut().cast(), ffi::OBJC_ASSOCIATION_RETAIN_NONATOMIC,
            );
        }
    }
}
