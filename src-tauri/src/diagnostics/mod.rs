//! Reports about crashes, failed starts and failed updates. They hold fixed names,
//! versions and code positions only: never error texts, paths or anything the user
//! wrote. Nothing leaves the computer before the user has seen the setting.
mod event;
mod send;
mod store;
mod system;
mod watch;

use event::Event;
pub use event::{Details, Kind, Phase, Role};
use serde::Deserialize;
use std::{
    collections::HashSet,
    panic::PanicHookInfo,
    sync::{Mutex, OnceLock, atomic::{AtomicU8, Ordering}, mpsc},
    time::Duration,
};
use store::{Settings, Store};
use tauri::{Emitter, Manager};
pub use watch::{interface, startup, update_failed};
#[cfg(target_os = "macos")]
pub use watch::process_ended;

/// Different problems reported by one process. The rest are most likely results of the first ones.
const PER_SESSION: usize = 20;

struct Reporter {
    store: Store,
    role: Role,
    phase: AtomicU8,
    seen: Mutex<HashSet<String>>,
    session: Mutex<Option<store::Session>>,
    wake: mpsc::Sender<send::Wake>,
}
static REPORTER: OnceLock<Reporter> = OnceLock::new();

/// Called before anything else can fail. It must never stop Build from starting.
pub fn begin(role: Role) {
    if !crate::build_backend::reports_enabled() {
        return;
    }
    let Some(store) = Store::open() else { return };
    let (wake, waiting) = mpsc::channel();
    let phase = if role == Role::App { Phase::Launch } else { Phase::Ready };
    let reporter = REPORTER.get_or_init(|| Reporter {
        store: store.clone(),
        role,
        phase: AtomicU8::new(phase as u8),
        seen: Mutex::default(),
        session: Mutex::default(),
        wake,
    });
    let next = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        next(info);
        reporter.panicked(info);
    }));
    if role == Role::App {
        // After a failed start, this one may fail too. Do not wait for a quiet moment.
        let failed = store.settings().enabled && reporter.look_back();
        reporter.open_session();
        send::start(store, waiting, failed);
    }
}

/// The current start got this far. A crash is then reported with the step it happened in.
pub fn reach(phase: Phase) {
    let Some(reporter) = REPORTER.get() else { return };
    if reporter.phase.fetch_max(phase as u8, Ordering::Relaxed) < phase as u8
        && let Ok(mut session) = reporter.session.lock()
        && let Some(session) = session.as_mut()
    {
        session.note(phase.name());
    }
}

/// Keep one report on disk for the next delivery. The same problem counts once per process.
pub fn report(kind: Kind, cause: &str, details: Details) {
    if let Some(reporter) = REPORTER.get() {
        reporter.report(kind, cause, details);
    }
}

/// Build is closing normally.
pub fn finish() {
    if let Some(reporter) = REPORTER.get()
        && let Ok(mut session) = reporter.session.lock()
        && let Some(session) = session.take()
    {
        session.close();
    }
}

/// Build closed down for an installer that did not start, and keeps running.
pub fn resume() {
    if let Some(reporter) = REPORTER.get() {
        reporter.open_session();
    }
}

/// Remember an installation, so that the next start can tell whether it worked.
pub fn installing(active: bool) {
    if let Some(reporter) = REPORTER.get() {
        reporter.store.set_installing(active && reporter.store.settings().enabled);
    }
}

/// The key that signs reports. It protects nothing of value, so it is a file only the
/// user can read. Computers without a working credential store can then report as well.
pub fn load_key() -> Result<aws_lc_rs::signature::Ed25519KeyPair, &'static str> {
    REPORTER.get().ok_or("credential-store")?.store.key()
}

impl Reporter {
    fn phase(&self) -> Phase {
        Phase::from(self.phase.load(Ordering::Relaxed))
    }

    fn report(&self, kind: Kind, cause: &str, details: Details) {
        let Some(event) = Event::new(kind, cause, details, self.role, self.phase()) else { return };
        // Never wait here: a panic may have interrupted the owner of this lock.
        if let Ok(mut seen) = self.seen.try_lock()
            && (seen.len() >= PER_SESSION || !seen.insert(event.identity()))
        {
            return;
        }
        if self.store.settings().enabled && self.store.add(&event) {
            let _ = self.wake.send(send::Wake::Soon);
        }
    }

    fn panicked(&self, info: &PanicHookInfo) {
        let fixed = info.payload().downcast_ref::<&'static str>().copied();
        // A formatted text can contain anything. It is only searched here, never kept.
        let text = fixed.or_else(|| info.payload().downcast_ref::<String>().map(String::as_str)).unwrap_or_default();
        let starting = self.phase() < Phase::Ready;
        let cause = match text {
            _ if !starting => "panic",
            text if text.to_ascii_lowercase().contains("webview") => "webview",
            text if text.starts_with("Failed to setup app") => "setup",
            _ => "panic",
        };
        self.report(if starting { Kind::Startup } else { Kind::Session }, cause, Details {
            code: event::error_code(text),
            location: info.location().and_then(|at| event::source_location(at.file(), at.line())),
            message: fixed,
        });
        if let Ok(mut session) = self.session.try_lock()
            && let Some(session) = session.as_mut()
        {
            session.note(store::REPORTED);
        }
        // The window never appeared and Build ends now. This may be the only chance to deliver.
        if starting && std::thread::current().name() != Some(send::THREAD) {
            let (done, waiting) = mpsc::channel();
            if self.wake.send(send::Wake::Now(done)).is_ok() {
                let _ = waiting.recv_timeout(Duration::from_secs(3));
            }
        }
    }

    fn open_session(&self) {
        if let Ok(mut session) = self.session.lock()
            && session.is_none()
            && self.store.settings().enabled
        {
            *session = self.store.open_session(self.phase());
        }
    }

    /// Report what earlier processes could not. Returns whether a start failed.
    fn look_back(&self) -> bool {
        let mut failed = false;
        for ended in self.store.ended_sessions() {
            let starting = ended.phase < Phase::Ready;
            failed |= starting;
            if ended.reported {
                continue;
            }
            // Being closed by force looks the same as a crash without a panic.
            let (kind, cause) = if starting { (Kind::Startup, "interrupted") } else { (Kind::Session, "unexpected_exit") };
            if let Some(mut event) = Event::new(kind, cause, Details::default(), Role::App, ended.phase) {
                event.version = ended.version;
                self.store.add(&event);
            }
        }
        if self.store.installation_failed() {
            self.report(Kind::Update, "not_applied", Details::default());
        }
        failed
    }
}

/// The interface is on screen and usable.
#[tauri::command(async)]
pub fn diagnostics_ready(webview: tauri::Webview) {
    if crate::webview_security::trusted_caller(&webview) {
        reach(Phase::Ready);
    }
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Source {
    Render,
    Error,
    Rejection,
}

/// Only the kind of error and its position in Build's own code. The page does not send
/// texts, and everything it sends is checked again here.
#[tauri::command(async)]
pub fn diagnostics_error(webview: tauri::Webview, name: String, location: Option<String>, source: Source) {
    if !crate::webview_security::trusted_caller(&webview) {
        return;
    }
    report(Kind::Interface, if event::is_name(&name) { &name } else { "Error" }, Details {
        location: location.filter(|location| event::is_location(location)),
        message: Some(match source {
            Source::Render => "The interface was replaced by the error page",
            Source::Error => "An error was not handled",
            Source::Rejection => "A rejected operation was not handled",
        }),
        ..Details::default()
    });
}

/// Setting a value also means that the user has seen what is sent.
#[tauri::command(async)]
pub fn diagnostics_settings(webview: tauri::Webview, enabled: Option<bool>) -> Result<Settings, &'static str> {
    const ERROR: &str = "Couldn’t update crash reports";
    if !crate::webview_security::trusted_caller(&webview) {
        return Err(ERROR);
    }
    if !crate::build_backend::reports_enabled() {
        return Ok(Settings { enabled: false, noticed: true });
    }
    let reporter = REPORTER.get().ok_or(ERROR)?;
    if let Some(enabled) = enabled {
        let settings = Settings { enabled, noticed: true };
        reporter.store.set_settings(settings).map_err(|_| ERROR)?;
        if enabled {
            reporter.open_session();
            let _ = reporter.wake.send(send::Wake::Soon);
        } else {
            finish();
            reporter.store.clear();
            tauri::async_runtime::spawn(crate::installation_auth::forget_reports());
        }
        let _ = webview.app_handle().emit("diagnostics-changed", settings);
    }
    Ok(reporter.store.settings())
}
