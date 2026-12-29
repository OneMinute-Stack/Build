//! One quiet thread. Without a report it only waits, and it never holds up the interface.
use super::{event::Event, store::Store, system};
use crate::installation_auth::{Identity, post};
use reqwest::{StatusCode, header::RETRY_AFTER};
use serde::Serialize;
use std::{
    sync::mpsc::{Receiver, RecvTimeoutError, Sender},
    time::{Duration, Instant},
};

pub const THREAD: &str = "reports";
const LONGEST: Duration = Duration::from_secs(6 * 3600);

pub enum Wake {
    /// Something was written. Others may follow at once, so collect them first.
    Soon,
    /// The process is ending and waits until the sender is dropped.
    Now(Sender<()>),
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Batch<'a> {
    os: &'static str,
    arch: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    os_version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    signed: Option<bool>,
    events: Vec<&'a Event>,
}

struct Delivery {
    store: Store,
    failures: u32,
    limit: usize,
}

pub fn start(store: Store, waiting: Receiver<Wake>, urgent: bool) {
    let _ = std::thread::Builder::new().name(THREAD.into()).spawn(move || {
        let mut delivery = Delivery { store, failures: 0, limit: usize::MAX };
        // Leave the first seconds to the interface.
        let mut pause = Some(if urgent { Duration::ZERO } else { Duration::from_secs(20) });
        loop {
            let mut until = pause.map(|pause| Instant::now() + pause);
            let _done = loop {
                let wake = match until {
                    None => waiting.recv().map_err(|_| RecvTimeoutError::Disconnected),
                    Some(until) => waiting.recv_timeout(until.saturating_duration_since(Instant::now())),
                };
                match wake {
                    Ok(Wake::Now(done)) => break Some(done),
                    // During a pause after a failure, new reports wait as well.
                    Ok(Wake::Soon) => until = until.or(Some(Instant::now() + Duration::from_secs(5))),
                    Err(RecvTimeoutError::Timeout) => break None,
                    Err(RecvTimeoutError::Disconnected) => return,
                }
            };
            pause = delivery.run();
        }
    });
}

impl Delivery {
    /// Returns when to try again, or nothing while there is nothing to send.
    fn run(&mut self) -> Option<Duration> {
        let settings = self.store.settings();
        if !settings.enabled || !settings.noticed {
            return None;
        }
        let batch = self.store.batch(self.limit);
        if batch.is_empty() {
            return None;
        }
        let body = serde_json::to_vec(&Batch {
            os: std::env::consts::OS,
            arch: std::env::consts::ARCH,
            os_version: system::version(),
            signed: system::signed(),
            events: batch.iter().map(|(_, event)| event).collect(),
        }).ok()?;
        let answer = tauri::async_runtime::block_on(async {
            let client = reqwest::Client::builder()
                .timeout(Duration::from_secs(15))
                .redirect(reqwest::redirect::Policy::none())
                .build()
                .ok()?;
            let response = post(Identity::Reports, &client, "/v1/diagnostics", body, "application/json", None).await.ok()?;
            let wait = response.headers().get(RETRY_AFTER).and_then(|value| value.to_str().ok()?.parse().ok());
            Some((response.status(), wait.map(Duration::from_secs)))
        });
        match answer {
            // One report that the server does not know must not take the others with it.
            Some((StatusCode::BAD_REQUEST, _)) if batch.len() > 1 => {
                self.limit = 1;
                Some(Duration::from_secs(15))
            }
            Some((StatusCode::ACCEPTED | StatusCode::BAD_REQUEST | StatusCode::PAYLOAD_TOO_LARGE, _)) => {
                self.failures = 0;
                for (path, _) in batch {
                    let _ = std::fs::remove_file(path);
                }
                Some(Duration::from_secs(15))
            }
            other => {
                self.failures += 1;
                Some(pause(self.failures, other.and_then(|(_, wait)| wait), jitter()))
            }
        }
    }
}

fn jitter() -> u8 {
    let mut byte = [0];
    let _ = getrandom::fill(&mut byte);
    byte[0]
}

/// From one minute up to six hours, spread so that computers do not return together.
fn pause(failures: u32, asked: Option<Duration>, jitter: u8) -> Duration {
    let own = Duration::from_secs(60) * 2u32.pow((failures - 1).min(9));
    let pause = own.max(asked.unwrap_or_default()).min(LONGEST);
    pause + pause.mul_f32(f32::from(jitter) / 255.0 / 4.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn failed_deliveries_become_rare() {
        let minutes = |failures, asked: Option<u64>| pause(failures, asked.map(Duration::from_secs), 0).as_secs() / 60;
        assert_eq!([1, 2, 3, 40].map(|failures| minutes(failures, None)), [1, 2, 4, 360]);
        assert_eq!(minutes(1, Some(600)), 10);
        assert_eq!(minutes(1, Some(u64::MAX / 2)), 360);
        assert_eq!(pause(1, None, 255), Duration::from_secs(75));
    }
}
