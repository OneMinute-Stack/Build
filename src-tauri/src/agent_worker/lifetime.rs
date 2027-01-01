//! When a conversation worker ends. It finishes the turn without Build, but must not
//! stay for good: the conversation is saved, and opening it again starts a new worker.
use super::{Endpoint, State, request, wait_for_shutdown, write_json};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    fs::{self, File, TryLockError},
    io::Write,
    path::{Path, PathBuf},
    sync::{
        LazyLock, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};

/// How long a worker with nothing to do waits for its chat to come back. Closing and
/// opening a window, or updating Build, takes less.
pub(super) fn patience() -> Duration {
    #[cfg(feature = "e2e")]
    if let Some(limit) = std::env::var("BUILD_E2E_AGENT_PATIENCE").ok().and_then(|limit| limit.parse().ok()) {
        return Duration::from_millis(limit);
    }
    Duration::from_secs(60)
}
/// How many times longer it waits for an answer, or for a sign of life from a turn,
/// while no chat is attached: a day.
const ABANDONED: u32 = 24 * 60;

/// The last answer to "which commands did the agent leave running?".
pub(super) struct Commands {
    id: u64,
    asked: Instant,
    running: Option<bool>,
}

impl State {
    /// The turn is over, also for other agents it started, and nobody waits for an answer.
    fn finished(&self) -> bool {
        self.snapshot["busy"] != true
            && self.turns.is_empty()
            && !self.background_agent
            && self.pending.is_empty()
            && self.requests.is_empty()
    }

    /// Keeps track of work that outlives the main agent's own turn.
    pub(super) fn follow(&mut self, message: &Value) {
        self.heard += 1;
        let params = &message["params"];
        let thread = params["threadId"].as_str().unwrap_or_default();
        match message["method"].as_str() {
            Some("turn/started") => {
                self.turns.insert(thread.to_owned());
            }
            Some("turn/completed" | "thread/closed") => {
                self.turns.remove(thread);
            }
            Some("claude/system") if params["subtype"] == "background_tasks_changed" && params["parent_tool_use_id"].is_null() => {
                let runs = |types: &[&str]| {
                    params["tasks"].as_array().is_some_and(|tasks| tasks.iter().any(|task| types.iter().any(|kind| task["task_type"] == *kind)))
                };
                self.background_shell = runs(&["local_bash"]);
                self.background_agent = runs(&["local_agent", "local_workflow"]);
            }
            Some("claude/idle") => {
                self.background_shell = false;
                self.background_agent = false;
            }
            _ => {}
        }
    }

    /// Whether this was the answer about running commands. No chat asked for it.
    pub(super) fn answered(&mut self, message: &Value) -> bool {
        match &mut self.commands {
            Some(commands) if message["id"] == commands.id => {
                commands.running = Some(message["result"]["data"].as_array().is_some_and(|list| !list.is_empty()));
                true
            }
            _ => false,
        }
    }

    /// Whether something the agent started, such as a dev server, still runs.
    /// Claude reports that by itself. Codex is asked, and counts as running until it answers.
    fn commands_run(&mut self, runtime: &Mutex<impl Write>, again: Duration) -> bool {
        if self.snapshot["provider"] != "codex" {
            return self.background_shell;
        }
        if self.snapshot["threadId"].is_null() {
            return false;
        }
        match &self.commands {
            Some(Commands { running: Some(false), .. }) => return false,
            Some(commands) if commands.asked.elapsed() < again => return true,
            _ => {}
        }
        self.next_id += 1;
        self.commands = Some(Commands { id: self.next_id, asked: Instant::now(), running: None });
        let question = json!({"id":self.next_id,"method":"thread/backgroundTerminals/list","params":{"threadId":self.snapshot["threadId"]}});
        write_json(&mut *runtime.lock().unwrap(), &question).is_ok()
    }
}

/// Returns once this worker is no longer needed. Nobody can attach to it from then on.
pub(super) fn wait_until_unneeded(state: &Mutex<State>, runtime: &Mutex<impl Write>, directory: &Path, patience: Duration) {
    let started = Instant::now();
    let (mut attached, mut heard) = ((0, started), (0, started));
    let mut finished = started;
    loop {
        std::thread::sleep(patience / 20);
        let now = Instant::now();
        let mut state = state.lock().unwrap();
        if state.client.is_some() || state.generation != attached.0 {
            attached = (state.generation, now);
            finished = now;
            state.commands = None;
        }
        if state.heard != heard.0 {
            heard = (state.heard, now);
        }
        if !state.finished() {
            finished = now;
        }
        let limit = patience * ABANDONED;
        let abandoned = now - attached.1 >= limit && (now - heard.1 >= limit || !state.requests.is_empty());
        if !abandoned {
            if now - finished < patience {
                continue;
            }
            // Dev servers belong to an open Build, whether or not their chat is on screen.
            if directory.parent().is_some_and(build_is_open) && state.commands_run(runtime, patience) {
                continue;
            }
        }
        // Still holding the state: a chat that opens now finds no endpoint and starts a new worker.
        let _ = fs::remove_file(directory.join("endpoint.json"));
        return;
    }
}

/// The provider's own process, and how this worker ends with it.
pub(super) struct Runtime {
    pid: u32,
    ended: AtomicBool,
    #[cfg(unix)]
    family: Mutex<Vec<crate::background::Process>>,
}
impl Runtime {
    pub fn new(pid: u32) -> Self {
        Self {
            pid,
            ended: AtomicBool::new(false),
            #[cfg(unix)]
            family: Mutex::default(),
        }
    }

    /// Ends the provider and everything it started, and then this process.
    pub fn stop(&self, directory: &Path) -> ! {
        #[cfg(unix)]
        {
            // Agents give their commands own process groups, which would outlive them.
            *self.family.lock().unwrap() = crate::background::descendants(self.pid);
            self.signal(libc::SIGTERM);
            std::thread::sleep(Duration::from_secs(1));
            self.signal(libc::SIGKILL);
        }
        #[cfg(windows)]
        {
            let _ = crate::background::taskkill(self.pid).status();
        }
        // The thread that reads from the provider calls `finish` as soon as it has ended.
        // Only something that still holds the provider's output can prevent that.
        std::thread::sleep(Duration::from_secs(5));
        self.finish(directory)
    }

    #[cfg(unix)]
    fn signal(&self, signal: i32) {
        if !self.ended.load(Ordering::SeqCst) {
            unsafe {
                libc::kill(self.pid as i32, signal);
            }
        }
    }

    /// The provider has ended.
    pub fn finish(&self, directory: &Path) -> ! {
        self.ended.store(true, Ordering::SeqCst);
        // Build waits for this before it deletes a conversation or connects again.
        let _ = fs::remove_file(directory.join("endpoint.json"));
        #[cfg(unix)]
        crate::background::end_all(std::mem::take(&mut *self.family.lock().unwrap()));
        let _ = fs::remove_dir_all(directory);
        std::process::exit(0)
    }
}

const LOCK: &str = "build.lock";

/// Build holds this file while it is open. The system lets go of it even after a crash.
fn build_is_open(base: &Path) -> bool {
    File::open(base.join(LOCK)).is_ok_and(|file| matches!(file.try_lock(), Err(TryLockError::WouldBlock)))
}

/// Tells the workers that Build is open, and ends the idle ones of older versions.
/// Only the first call for a folder does something.
pub(crate) fn claim(base: &Path) -> Result<(), String> {
    static HELD: LazyLock<Mutex<HashMap<PathBuf, File>>> = LazyLock::new(Mutex::default);
    let mut held = HELD.lock().unwrap();
    if held.contains_key(base) {
        return Ok(());
    }
    fs::create_dir_all(base).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(base, fs::Permissions::from_mode(0o700)).map_err(|e| e.to_string())?;
    }
    // Windows refuses to lock a file that is only open for appending.
    let file = File::options().create(true).truncate(false).read(true).write(true).open(base.join(LOCK)).map_err(|e| e.to_string())?;
    // Some network drives have no locks. Agents then end their dev servers earlier.
    let _ = file.lock_shared();
    held.insert(base.to_owned(), file);
    let base = base.to_owned();
    std::thread::spawn(move || end_outdated(&base));
    Ok(())
}

/// Workers of Build 0.1.4 and older never end by themselves.
pub(super) fn outdated(directory: &Path) -> bool {
    fs::read(directory.join("endpoint.json")).is_ok_and(|bytes| serde_json::from_slice::<Endpoint>(&bytes).is_ok_and(|endpoint| !endpoint.retires))
}

fn end_outdated(base: &Path) {
    let Ok(entries) = fs::read_dir(base) else { return };
    let outdated = Mutex::new(entries.flatten().map(|entry| entry.path()).filter(|path| outdated(path)));
    // Windows needs two seconds to notice that nobody listens any more.
    std::thread::scope(|scope| {
        for _ in 0..8 {
            scope.spawn(|| {
                loop {
                    let Some(directory) = outdated.lock().unwrap().next() else { return };
                    let _ = end(&directory);
                }
            });
        }
    });
}

/// Ends a worker unless it is busy or its chat is open elsewhere.
pub(super) fn end(directory: &Path) -> Result<(), String> {
    let Ok(mut stream) = super::connect(directory) else {
        // It ended without cleaning up, for example when the computer was switched off.
        return fs::remove_file(directory.join("endpoint.json")).map_err(|e| e.to_string());
    };
    // A worker answers one connection at a time. Asking it to end before it listens
    // would end it much later, when that other chat closes.
    request(&mut stream, "build/attach", json!({}))?;
    request(&mut stream, "build/shutdown", json!({}))?;
    wait_for_shutdown(directory)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, mpsc};

    const PATIENCE: Duration = Duration::from_millis(200);

    /// A worker that is watched, until it is no longer needed.
    struct Watched {
        state: Arc<Mutex<State>>,
        questions: Arc<Mutex<Vec<u8>>>,
        base: tempfile::TempDir,
        ended: mpsc::Receiver<()>,
    }
    fn watched(provider: &str, patience: Duration, prepare: impl FnOnce(&mut State)) -> Watched {
        let base = tempfile::tempdir().unwrap();
        let directory = base.path().join("worker-1");
        fs::create_dir(&directory).unwrap();
        fs::write(directory.join("endpoint.json"), "{}").unwrap();
        let mut state = State { snapshot: json!({"provider":provider,"busy":false,"threadId":"main"}), ..State::default() };
        prepare(&mut state);
        let (state, questions) = (Arc::new(Mutex::new(state)), Arc::new(Mutex::new(Vec::new())));
        let (send, ended) = mpsc::channel();
        let (watching, asking) = (Arc::clone(&state), Arc::clone(&questions));
        std::thread::spawn(move || {
            wait_until_unneeded(&watching, &asking, &directory, patience);
            assert!(!directory.join("endpoint.json").exists());
            let _ = send.send(());
        });
        Watched { state, questions, base, ended }
    }
    impl Watched {
        fn stays(&self) {
            assert!(self.ended.recv_timeout(PATIENCE * 4).is_err(), "ended too early");
        }
        fn ends(&self) {
            self.ended.recv_timeout(Duration::from_secs(10)).expect("still waiting");
        }
        fn hear(&self, message: Value) {
            self.state.lock().unwrap().follow(&message);
        }
    }

    #[test]
    fn a_worker_ends_once_every_agent_has_finished() {
        let worker = watched("codex", PATIENCE, |state| state.snapshot["busy"] = json!(true));
        let turn = |method: &str, thread: &str| json!({"method":method,"params":{"threadId":thread}});
        worker.hear(turn("turn/started", "main"));
        worker.hear(turn("turn/started", "helper"));
        worker.hear(turn("turn/completed", "main"));
        worker.state.lock().unwrap().snapshot["busy"] = json!(false);
        worker.stays();
        worker.hear(turn("turn/completed", "helper"));
        worker.ends();
    }

    #[test]
    fn a_question_waits_for_an_answer_but_not_forever() {
        let ask = |state: &mut State| {
            state.snapshot["busy"] = json!(true);
            state.requests.insert("1".into(), json!({}));
        };
        watched("claude", PATIENCE, ask).stays();
        // The same wait with a day that lasts a second and a half.
        let patience = Duration::from_millis(1);
        let started = Instant::now();
        watched("claude", patience, ask).ends();
        assert!(started.elapsed() >= patience * ABANDONED);
    }

    #[test]
    fn commands_stay_only_while_build_is_open() {
        let tasks = |kind: &str| json!({"method":"claude/system","params":{"subtype":"background_tasks_changed","tasks":[{"task_type":kind}]}});
        let worker = watched("claude", PATIENCE, |state| state.follow(&tasks("local_bash")));
        claim(worker.base.path()).unwrap();
        assert!(build_is_open(worker.base.path()));
        worker.stays();
        // Without Build, only other agents may continue.
        let closed = watched("claude", PATIENCE, |state| state.follow(&tasks("local_bash")));
        assert!(!build_is_open(closed.base.path()));
        closed.ends();
        let helper = watched("claude", PATIENCE, |state| state.follow(&tasks("local_agent")));
        helper.stays();
        helper.hear(json!({"method":"claude/idle","params":{}}));
        helper.ends();
    }

    #[test]
    fn codex_is_asked_which_commands_run() {
        let worker = watched("codex", PATIENCE, |_| {});
        claim(worker.base.path()).unwrap();
        // No answer yet, and then a dev server.
        worker.stays();
        let asked = || String::from_utf8(worker.questions.lock().unwrap().clone()).unwrap();
        assert!(asked().lines().next().unwrap().contains(r#""method":"thread/backgroundTerminals/list""#));
        let answer = |data: Value| {
            let questions = asked().lines().count();
            while asked().lines().count() == questions {
                std::thread::sleep(Duration::from_millis(5));
            }
            let id = serde_json::from_str::<Value>(asked().lines().last().unwrap()).unwrap()["id"].clone();
            assert!(worker.state.lock().unwrap().answered(&json!({"id":id,"result":{"data":data}})));
        };
        answer(json!([{"command":"npm run dev"}]));
        assert!(worker.ended.recv_timeout(PATIENCE / 2).is_err());
        answer(json!([]));
        worker.ends();
    }
}
