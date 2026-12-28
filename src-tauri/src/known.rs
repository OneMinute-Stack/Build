//! Something Build knows about a provider, such as its account or its models. Finding out
//! starts a program, so all windows share one answer. Looking at Build again is no reason
//! to ask again: that happens once the answer is old, or when the user wants it.
use std::{
    sync::Mutex,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

/// After this many failures in a row, Build waits for the user.
const TRIES: u32 = 5;

/// How long a failure is not tried again, or nothing if only the user can.
fn pause(failures: u32) -> Option<Duration> {
    (failures < TRIES).then(|| Duration::from_secs(5) * 2u32.pow(failures.saturating_sub(1)))
}

struct State<T> {
    /// Rises when the account changes. Answers about the previous one are worthless.
    generation: u64,
    /// The last good answer, also when a later try failed.
    value: Option<T>,
    error: Option<String>,
    failures: u32,
    /// When the last try ended, also in milliseconds since 1970.
    checked: Option<(Instant, u64)>,
}

pub(crate) struct Known<T> {
    fresh: Duration,
    state: Mutex<State<T>>,
    // Only one try runs at a time. Everyone else waits for its answer.
    turn: tokio::sync::Mutex<()>,
}

impl<T: Clone + PartialEq> Known<T> {
    pub fn new(fresh: Duration) -> Self {
        let state = State { generation: 0, value: None, error: None, failures: 0, checked: None };
        Self { fresh, state: Mutex::new(state), turn: Default::default() }
    }

    /// The shared answer. `again` is for when the user wants a new one: it ignores a fresh
    /// answer and earlier failures. `changed` runs when the answer is not the one before.
    pub async fn read<F>(&self, again: bool, ask: impl Fn() -> F, changed: impl FnOnce()) -> Result<T, String>
    where
        F: Future<Output = Result<T, String>>,
    {
        let wanted = Instant::now();
        let _turn = self.turn.lock().await;
        if let Some(answer) = self.recent(wanted, again) {
            return answer;
        }
        loop {
            let generation = self.state.lock().unwrap().generation;
            let answer = ask().await;
            let mut state = self.state.lock().unwrap();
            if state.generation != generation {
                continue;
            }
            let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default();
            state.checked = Some((Instant::now(), now.as_millis() as u64));
            state.error = answer.as_ref().err().cloned();
            state.failures = if answer.is_ok() { 0 } else { state.failures + 1 };
            if let Ok(value) = &answer {
                let previous = state.value.replace(value.clone());
                drop(state);
                if previous.is_some_and(|previous| previous != *value) {
                    changed();
                }
            }
            return answer;
        }
    }

    fn recent(&self, wanted: Instant, again: bool) -> Option<Result<T, String>> {
        let state = self.state.lock().unwrap();
        let (checked, _) = state.checked?;
        // It may have come while this request waited for its turn.
        let current = checked >= wanted || !again && match state.failures {
            0 => checked.elapsed() < self.fresh,
            failures => pause(failures).is_none_or(|pause| checked.elapsed() < pause),
        };
        current.then(|| match &state.error {
            Some(error) => Err(error.clone()),
            None => state.value.clone().ok_or_else(String::new),
        })
    }

    pub fn checked_at(&self) -> Option<u64> {
        self.state.lock().unwrap().checked.map(|(_, time)| time)
    }

    /// The account changed. A try that is still running starts over.
    pub fn forget(&self) {
        let mut state = self.state.lock().unwrap();
        *state = State { generation: state.generation + 1, value: None, error: None, failures: 0, checked: None };
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, atomic::{AtomicU32, Ordering::SeqCst}};
    use tokio::{sync::Notify, time::{sleep, timeout}};

    fn run(work: impl Future<Output = ()>) {
        tauri::async_runtime::block_on(async { timeout(Duration::from_secs(10), work).await.unwrap() });
    }
    fn known() -> Known<u32> { Known::new(Duration::from_secs(60)) }
    /// Pretend that the last try was longer ago.
    fn age(known: &Known<u32>, by: Duration) {
        let mut state = known.state.lock().unwrap();
        let (checked, time) = state.checked.unwrap();
        state.checked = Some((checked.checked_sub(by).unwrap(), time));
    }

    #[test]
    fn requests_at_the_same_time_start_one_try() {
        run(async {
            let (known, tries, go) = (Arc::new(known()), Arc::new(AtomicU32::new(0)), Arc::new(Notify::new()));
            // Also the ones that insist on a new answer: they get the one that is on its way.
            let requests: Vec<_> = (0..12).map(|i| {
                let (known, tries, go) = (known.clone(), tries.clone(), go.clone());
                tauri::async_runtime::spawn(async move {
                    known.read(i % 2 == 0, || async { go.notified().await; Ok(tries.fetch_add(1, SeqCst)) }, || {}).await
                })
            }).collect();
            sleep(Duration::from_millis(50)).await;
            go.notify_one();
            for request in requests { assert_eq!(request.await.unwrap(), Ok(0)); }
            assert_eq!(tries.load(SeqCst), 1);
        });
    }

    #[test]
    fn an_answer_is_reused_until_it_is_old_or_the_user_wants_a_new_one() {
        run(async {
            let (known, tries) = (known(), AtomicU32::new(0));
            let read = |again| known.read(again, || async { Ok(tries.fetch_add(1, SeqCst)) }, || {});
            assert_eq!(read(false).await, Ok(0));
            assert_eq!(read(false).await, Ok(0));
            assert_eq!(read(true).await, Ok(1));
            age(&known, Duration::from_secs(59));
            assert_eq!(read(false).await, Ok(1));
            age(&known, Duration::from_secs(2));
            assert_eq!(read(false).await, Ok(2));
        });
    }

    #[test]
    fn failures_wait_longer_each_time_and_end() {
        assert_eq!((1..=5).map(|n| pause(n).map(|pause| pause.as_secs())).collect::<Vec<_>>(), [Some(5), Some(10), Some(20), Some(40), None]);
        run(async {
            let (known, tries) = (known(), AtomicU32::new(0));
            let read = |again| known.read(again, || async { tries.fetch_add(1, SeqCst); Err("broken".into()) }, || {});
            for (failures, wait) in [(1, 5), (2, 10), (3, 20), (4, 40)] {
                assert_eq!(read(false).await, Err("broken".into()));
                assert_eq!(read(false).await, Err("broken".into()), "the reason stays");
                assert_eq!(tries.load(SeqCst), failures);
                age(&known, Duration::from_secs(wait));
            }
            let _ = read(false).await;
            age(&known, Duration::from_secs(100));
            let _ = read(false).await;
            assert_eq!(tries.load(SeqCst), TRIES, "it stops by itself");
            let _ = read(true).await;
            assert_eq!(tries.load(SeqCst), TRIES + 1, "the user can always try");
            assert_eq!(known.read(true, || async { Ok(1) }, || {}).await, Ok(1));
            assert_eq!(read(false).await, Ok(1), "a success ends the pause");
        });
    }

    #[test]
    fn an_answer_about_the_previous_account_is_never_used() {
        run(async {
            let (known, tries) = (Arc::new(known()), Arc::new(AtomicU32::new(0)));
            let (started, go) = (Arc::new(Notify::new()), Arc::new(Notify::new()));
            let request = {
                let (known, tries, started, go) = (known.clone(), tries.clone(), started.clone(), go.clone());
                tauri::async_runtime::spawn(async move {
                    known.read(false, || async { started.notify_one(); go.notified().await; Ok(tries.fetch_add(1, SeqCst)) }, || {}).await
                })
            };
            started.notified().await;
            known.forget();
            go.notify_one();
            started.notified().await;
            go.notify_one();
            assert_eq!(request.await.unwrap(), Ok(1));
        });
    }

    #[test]
    fn only_a_different_answer_counts_as_a_change() {
        run(async {
            let (known, changes) = (known(), AtomicU32::new(0));
            let read = |answer: Result<u32, String>| {
                let known = &known;
                let changes = &changes;
                async move { let _ = known.read(true, || async { answer.clone() }, || { changes.fetch_add(1, SeqCst); }).await; }
            };
            read(Ok(1)).await;
            read(Ok(1)).await;
            read(Err("offline".into())).await;
            read(Ok(1)).await;
            assert_eq!(changes.load(SeqCst), 0);
            read(Err("offline".into())).await;
            read(Ok(2)).await;
            assert_eq!(changes.load(SeqCst), 1);
        });
    }
}
