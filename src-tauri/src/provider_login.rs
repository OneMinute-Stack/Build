//! One sign-in per provider. Build owns it, not a window, so it always ends:
//! with an account, an error, a cancel, a time limit or Build quitting.
use serde::Serialize;
use std::{
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::{process::Child, sync::{mpsc, watch}, time::timeout};

/// How long someone has to finish in the browser.
pub(crate) const BROWSER_LIMIT: Duration = Duration::from_secs(600);

#[derive(Clone, Copy, Default, PartialEq, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Step {
    #[default]
    Preparing,
    Downloading,
    Installing,
    Browser,
    /// The provider checks what the browser or the user sent.
    Verifying,
    Cancelling,
}

#[derive(Clone, Default, PartialEq, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Progress {
    pub step: Step,
    pub received: u64,
    pub total: u64,
    /// Bytes per second.
    pub speed: u64,
    /// The connection is silent, or another program uses the new files. Build keeps trying.
    pub waiting: bool,
    /// The sign-in page, for when the browser did not open.
    pub link: Option<String>,
}
impl From<Step> for Progress {
    fn from(step: Step) -> Self {
        Self { step, ..Self::default() }
    }
}

#[derive(Default)]
struct State {
    progress: Option<Progress>,
    error: Option<String>,
    running: Option<(watch::Sender<bool>, tauri::async_runtime::JoinHandle<()>)>,
    code: Option<mpsc::Sender<String>>,
}

#[derive(Clone, Default)]
pub(crate) struct Login {
    state: Arc<Mutex<State>>,
    // Starting and stopping never overlap, also with several windows.
    turn: Arc<tokio::sync::Mutex<()>>,
}

/// What a running sign-in uses to report progress and to notice a cancel.
pub(crate) struct Attempt {
    state: Arc<Mutex<State>>,
    stop: watch::Receiver<bool>,
}
impl Attempt {
    pub fn report(&self, progress: impl Into<Progress>) {
        let mut state = self.state.lock().unwrap();
        if !*self.stop.borrow() {
            state.progress = Some(progress.into());
        }
    }
    /// The codes that the user copies from the sign-in page.
    pub fn codes(&self) -> mpsc::Receiver<String> {
        let (code, codes) = mpsc::channel(1);
        self.state.lock().unwrap().code = Some(code);
        codes
    }
    pub async fn stopped(&self) {
        // An error means that Build dropped the sign-in, which also ends it.
        let _ = self.stop.clone().wait_for(|stop| *stop).await;
    }
}

impl Login {
    /// Set while a sign-in is running.
    pub fn progress(&self) -> Option<Progress> {
        self.state.lock().unwrap().progress.clone()
    }
    /// Why the last sign-in failed. It stays until the next one.
    pub fn error(&self) -> Option<String> {
        self.state.lock().unwrap().error.clone()
    }
    /// Start signing in. While Build waits for the browser, this opens the page again.
    pub async fn begin<F>(&self, work: impl FnOnce(Attempt) -> F)
    where
        F: Future<Output = Result<(), String>> + Send + 'static,
    {
        let _turn = self.turn.lock().await;
        if self.progress().is_some_and(|progress| progress.step != Step::Browser) {
            return;
        }
        self.stop().await;
        let (stop, stopped) = watch::channel(false);
        let work = work(Attempt { state: self.state.clone(), stop: stopped.clone() });
        let state = self.state.clone();
        let mut current = self.state.lock().unwrap();
        current.error = None;
        current.progress = Some(Progress::default());
        current.running = Some((stop, tauri::async_runtime::spawn(async move {
            let result = work.await;
            let mut state = state.lock().unwrap();
            state.progress = None;
            state.code = None;
            state.error = result.err().filter(|_| !*stopped.borrow());
        })));
    }
    /// Hand over the code that the sign-in page showed. Never log or keep it.
    pub fn submit(&self, code: &str) -> Result<(), String> {
        let code = code.trim();
        // Claude Code ignores anything else and keeps waiting.
        if !code.contains('#') || code.len() > 4096 || code.contains(char::is_whitespace) {
            return Err("That isn’t the full code. Copy all of it, including the # in the middle.".into());
        }
        let state = self.state.lock().unwrap();
        state.code.as_ref().and_then(|codes| codes.try_send(code.to_owned()).ok())
            .ok_or_else(|| "This sign-in isn’t waiting for a code any more. Open the sign-in page again.".into())
    }
    /// Returns once everything the sign-in started is gone.
    pub async fn cancel(&self) {
        let _turn = self.turn.lock().await;
        self.stop().await;
        self.state.lock().unwrap().error = None;
    }
    async fn stop(&self) {
        let running = {
            let mut state = self.state.lock().unwrap();
            let running = state.running.take();
            if let Some((stop, _)) = &running {
                let _ = stop.send(true);
                if state.progress.is_some() { state.progress = Some(Step::Cancelling.into()); }
            }
            running
        };
        if let Some((_, task)) = running {
            let _ = task.await;
        }
    }
}

/// Our helpers and Codex leave when their input closes. Stop them if they do not.
/// The system closes it when Build quits or crashes, so quitting needs no extra work.
pub(crate) async fn finish(child: &mut Child) {
    drop(child.stdin.take());
    if timeout(Duration::from_secs(3), child.wait()).await.is_err() {
        let _ = child.kill().await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::sync::oneshot;

    fn run(work: impl Future<Output = ()>) {
        tauri::async_runtime::block_on(async { timeout(Duration::from_secs(5), work).await.unwrap() });
    }
    async fn ended(login: &Login) {
        while login.progress().is_some() {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    }

    #[test]
    fn a_failure_ends_the_sign_in_and_stays_until_the_next_one() {
        run(async {
            let login = Login::default();
            login.begin(|_| async { Err("No network.".into()) }).await;
            ended(&login).await;
            assert_eq!(login.error().as_deref(), Some("No network."));
            assert_eq!(login.error().as_deref(), Some("No network."), "reading it does not remove it");
            login.begin(|attempt| async move { attempt.stopped().await; Err("stopped".into()) }).await;
            assert_eq!(login.progress(), Some(Progress::default()));
            assert_eq!(login.error(), None);
            login.cancel().await;
            assert_eq!((login.progress(), login.error()), (None, None), "a cancel is not a failure");
        });
    }

    #[test]
    fn cancelling_waits_until_the_work_has_cleaned_up() {
        run(async {
            let login = Login::default();
            let (done, cleaned) = oneshot::channel();
            login.begin(|attempt| async move {
                attempt.stopped().await;
                tokio::time::sleep(Duration::from_millis(50)).await;
                let _ = done.send(());
                Ok(())
            }).await;
            let other = login.clone();
            let cancel = tauri::async_runtime::spawn(async move { other.cancel().await });
            while login.progress() == Some(Progress::default()) { tokio::task::yield_now().await; }
            assert_eq!(login.progress(), Some(Step::Cancelling.into()), "every window sees that it is stopping");
            cancel.await.unwrap();
            assert!({ let mut cleaned = cleaned; cleaned.try_recv().is_ok() });
        });
    }

    #[test]
    fn a_code_reaches_only_a_sign_in_that_waits_for_one() {
        run(async {
            let login = Login::default();
            assert!(login.submit("abc#def").is_err());
            login.begin(|attempt| async move {
                let mut codes = attempt.codes();
                attempt.report(Step::Browser);
                assert_eq!(codes.recv().await.as_deref(), Some("abc#def"));
                Ok(())
            }).await;
            while login.progress() != Some(Step::Browser.into()) { tokio::task::yield_now().await; }
            for wrong in ["", "abc", "two #words", &"#".repeat(5000)] { assert!(login.submit(wrong).is_err()); }
            login.submit(" abc#def\n").unwrap();
            ended(&login).await;
            assert_eq!(login.error(), None);
            assert!(login.submit("abc#def").is_err());
        });
    }

    #[test]
    fn a_second_request_joins_a_download_but_reopens_the_browser() {
        run(async {
            let login = Login::default();
            for step in [Step::Downloading, Step::Browser] {
                login.begin(move |attempt| async move { attempt.report(step); attempt.stopped().await; Ok(()) }).await;
                while login.progress() != Some(step.into()) { tokio::task::yield_now().await; }
                login.begin(|attempt| async move { attempt.stopped().await; Ok(()) }).await;
                let expected = if step == Step::Browser { Step::Preparing } else { step };
                assert_eq!(login.progress(), Some(expected.into()));
                login.cancel().await;
            }
        });
    }
}
