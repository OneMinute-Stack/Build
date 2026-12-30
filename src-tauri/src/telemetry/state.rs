use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, sync::LazyLock, time::Instant};

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct Client {
    os: String,
    build_version: String,
}

static CURRENT_CLIENT: LazyLock<Client> = LazyLock::new(|| Client {
    os: std::env::consts::OS.to_owned(),
    build_version: env!("CARGO_PKG_VERSION").to_owned(),
});

#[derive(Clone, Deserialize, Serialize)]
pub struct Day {
    millis: u64,
    sent_seconds: Option<u64>,
    // Keep the last build that ran on this UTC day across offline retries and upgrades.
    // Totals saved by older clients have no version information.
    client: Option<Client>,
}

impl Day {
    fn new() -> Self {
        Self {
            millis: 0,
            sent_seconds: None,
            client: Some(CURRENT_CLIENT.clone()),
        }
    }
}

#[derive(Clone, Deserialize, Serialize)]
pub struct Usage {
    installation_id: String,
    first_launch_date: NaiveDate,
    days: BTreeMap<NaiveDate, Day>,
    // The last client the server accepted. Files saved by older versions do not have it.
    reported_client: Option<Client>,
}

impl Usage {
    fn updated(&self) -> bool {
        self.reported_client.as_ref() != Some(&*CURRENT_CLIENT)
    }
}

// This explicit type is the complete outbound contract. Never serialize State.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Payload {
    pub installation_id: String,
    pub first_launch_date: NaiveDate,
    pub date: NaiveDate,
    pub active_seconds: u64,
    #[serde(flatten)]
    client: Option<Client>,
}

#[derive(Deserialize, Serialize)]
pub struct State {
    pub enabled: bool,
    usage: Option<Usage>,
    #[serde(skip)]
    sample: Option<(String, Instant, DateTime<Utc>)>,
    #[serde(skip)]
    pub dirty: bool,
}

impl State {
    pub fn new() -> Self {
        Self {
            enabled: false,
            usage: None,
            sample: None,
            dirty: false,
        }
    }

    pub fn set_enabled(&mut self, enabled: bool, today: NaiveDate) -> Result<(), getrandom::Error> {
        if enabled && self.usage.is_none() {
            let mut id = [0u8; 16];
            getrandom::fill(&mut id)?;
            id[6] = (id[6] & 0x0f) | 0x40;
            id[8] = (id[8] & 0x3f) | 0x80;
            let hex: String = id.iter().map(|byte| format!("{byte:02x}")).collect();
            self.usage = Some(Usage {
                installation_id: format!(
                    "{}-{}-{}-{}-{}",
                    &hex[..8],
                    &hex[8..12],
                    &hex[12..16],
                    &hex[16..20],
                    &hex[20..]
                ),
                first_launch_date: today,
                days: BTreeMap::from([(today, Day::new())]),
                reported_client: None,
            });
        }
        if !enabled {
            self.usage = None;
        }
        self.enabled = enabled;
        self.sample = None;
        self.dirty = true;
        Ok(())
    }

    /// The first launch after an update reports the new version, without waiting for activity.
    pub fn launch(&mut self, today: NaiveDate) {
        if let Some(usage) = &mut self.usage
            && usage.updated()
            && today >= usage.first_launch_date
        {
            usage.days.entry(today).or_insert_with(Day::new).client = Some(CURRENT_CLIENT.clone());
            self.dirty = true;
        }
    }

    /// The server has not accepted a report from the running version yet.
    pub fn updated(&self) -> bool {
        self.usage.as_ref().is_some_and(Usage::updated)
    }

    pub fn pause(&mut self, window: &str) {
        if self
            .sample
            .as_ref()
            .is_some_and(|sample| sample.0 == window)
        {
            self.sample = None;
        }
    }

    pub fn pulse(&mut self, window: &str, active: bool, now: Instant, wall: DateTime<Utc>) {
        if !self.enabled || !active {
            self.pause(window);
            return;
        }
        let previous = self.sample.replace((window.to_owned(), now, wall));
        let Some((previous_window, instant, previous_wall)) = previous else {
            return;
        };
        let elapsed = now.saturating_duration_since(instant).as_millis() as u64;
        let wall_elapsed = (wall - previous_wall).num_milliseconds();
        // Missing heartbeats, sleep, clock jumps, or a window switch never add time.
        if previous_window != window || elapsed > 10_000 || !(0..=10_000).contains(&wall_elapsed) {
            return;
        }
        let Some(usage) = &mut self.usage else {
            return;
        };
        if wall.date_naive() < usage.first_launch_date {
            return;
        }
        let millis = elapsed.min(wall_elapsed as u64);
        let midnight = wall.date_naive().and_hms_opt(0, 0, 0).unwrap().and_utc();
        let today_millis = millis.min((wall - midnight).num_milliseconds() as u64);
        for (date, amount) in [
            (wall.date_naive(), today_millis),
            (previous_wall.date_naive(), millis - today_millis),
        ] {
            if amount == 0 {
                continue;
            }
            let day = usage.days.entry(date).or_insert_with(Day::new);
            if day.client.as_ref() != Some(&*CURRENT_CLIENT) {
                day.client = Some(CURRENT_CLIENT.clone());
            }
            day.millis = (day.millis + amount).min(86_400_000);
        }
        self.dirty |= millis > 0;
        self.prune(wall.date_naive());
    }

    pub fn prune(&mut self, today: NaiveDate) {
        if let Some(usage) = &mut self.usage {
            let before = usage.days.len();
            usage
                .days
                .retain(|date, _| (0..7).contains(&(today - *date).num_days()));
            self.dirty |= before != usage.days.len();
        }
    }

    /// Every report is a stored row. The current day is reported once with active time, which
    /// counts the installation as active, and its total follows on a later day. An update is
    /// reported once as well. Older days go first, so the newest report has the newest version.
    pub fn pending(&self, today: NaiveDate) -> Option<Payload> {
        if !self.enabled {
            return None;
        }
        let usage = self.usage.as_ref()?;
        let updated = usage.updated();
        let (date, day) = usage.days.iter().find(|(date, day)| {
            (updated && day.client.as_ref() == Some(&*CURRENT_CLIENT))
                || (day.sent_seconds != Some(day.millis / 1000)
                    && (**date < today || day.sent_seconds.unwrap_or(0) == 0))
        })?;
        Some(Payload {
            installation_id: usage.installation_id.clone(),
            first_launch_date: usage.first_launch_date,
            date: *date,
            active_seconds: day.millis / 1000,
            client: day.client.clone(),
        })
    }

    pub fn acknowledge(&mut self, payload: &Payload) {
        if let Some(usage) = &mut self.usage {
            if usage.installation_id == payload.installation_id {
                if payload.client.as_ref() == Some(&*CURRENT_CLIENT) {
                    usage.reported_client = payload.client.clone();
                    self.dirty = true;
                }
                if let Some(day) = usage.days.get_mut(&payload.date) {
                    day.sent_seconds = Some(payload.active_seconds);
                    self.dirty = true;
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::time::Duration;

    #[test]
    fn a_first_day_counts_as_active_without_a_second_visit() {
        let wall = "2026-01-02T12:00:00Z".parse::<DateTime<Utc>>().unwrap();
        let (today, now, interval) = (wall.date_naive(), Instant::now(), Duration::from_secs(5));
        let mut state = State::new();
        state.set_enabled(true, today).unwrap();
        for (tick, expected) in [Some(0), Some(5), None, None].into_iter().enumerate() {
            let tick = tick as u32;
            state.pulse("main", true, now + interval * tick, wall + interval * tick);
            let report = state.pending(today);
            assert_eq!(report.as_ref().map(|report| report.active_seconds), expected);
            if let Some(report) = report {
                state.acknowledge(&report);
            }
        }
        let total = state.pending(today.succ_opt().unwrap()).unwrap();
        assert_eq!(total.active_seconds, 15);
    }

    #[test]
    fn offline_days_keep_their_original_client_until_new_activity() {
        let wall = "2026-01-02T12:00:00Z".parse::<DateTime<Utc>>().unwrap();
        let today = wall.date_naive();
        let mut state: State = serde_json::from_value(json!({
            "enabled": true,
            "usage": {
                "installation_id": "00000000-0000-4000-8000-000000000001",
                "first_launch_date": "2026-01-01",
                "days": {
                    "2026-01-01": { "millis": 5000, "sent_seconds": null },
                    "2026-01-02": {
                        "millis": 12000, "sent_seconds": null,
                        "client": { "os": "linux", "buildVersion": "0.0.1" }
                    }
                }
            }
        }))
        .unwrap();

        let legacy = state.pending(today).unwrap();
        let json = serde_json::to_value(&legacy).unwrap();
        assert!(json.get("os").is_none() && json.get("buildVersion").is_none());
        state.acknowledge(&legacy);
        let prior = state.pending(today).unwrap();
        let json = serde_json::to_value(&prior).unwrap();
        assert_eq!(json["os"], "linux");
        assert_eq!(json["buildVersion"], "0.0.1");
        state.acknowledge(&prior);
        assert!(state.pending(today).is_none());

        let now = Instant::now();
        let interval = Duration::from_secs(5);
        state.pulse("main", true, now, wall);
        state.pulse("main", true, now + interval, wall + interval);
        let saved = serde_json::to_vec(&state).unwrap();
        let mut restored: State = serde_json::from_slice(&saved).unwrap();
        let update = restored.pending(today).unwrap();
        assert_eq!(update.client.as_ref(), Some(&*CURRENT_CLIENT));
        restored.acknowledge(&update);
        restored.pulse("main", true, now, wall);
        restored.pulse("main", true, now + interval, wall + interval);
        assert!(restored.pending(today).is_none(), "one report per version while the day lasts");
        let tomorrow = today.succ_opt().unwrap();
        let report = serde_json::to_value(restored.pending(tomorrow).unwrap()).unwrap();
        assert_eq!(report["activeSeconds"], 22);
        assert_eq!(report["os"], std::env::consts::OS);
        assert_eq!(report["buildVersion"], env!("CARGO_PKG_VERSION"));
    }

    /// Saved by 0.1.3 or older: yesterday's total is waiting, today was already reported.
    fn before_update() -> State {
        let client = json!({ "os": std::env::consts::OS, "buildVersion": "0.0.1" });
        serde_json::from_value(json!({
            "enabled": true,
            "usage": {
                "installation_id": "00000000-0000-4000-8000-000000000001",
                "first_launch_date": "2026-01-01",
                "days": {
                    "2026-01-01": { "millis": 60000, "sent_seconds": 5, "client": client },
                    "2026-01-02": { "millis": 12000, "sent_seconds": 5, "client": client }
                }
            }
        }))
        .unwrap()
    }

    #[test]
    fn an_update_is_reported_at_its_first_launch() {
        let today = "2026-01-02".parse::<NaiveDate>().unwrap();
        let version = |report: &Payload| report.client.as_ref().unwrap().build_version.clone();
        let mut state = before_update();
        state.launch(today);
        assert!(state.dirty);

        // The server orders reports by arrival, so the old version must not come last.
        let total = state.pending(today).unwrap();
        assert_eq!((total.active_seconds, version(&total).as_str()), (60, "0.0.1"));
        state.acknowledge(&total);
        assert!(state.updated(), "the update follows without a pause");

        let update = state.pending(today).unwrap();
        assert_eq!((update.date, update.active_seconds), (today, 12));
        assert_eq!(version(&update), env!("CARGO_PKG_VERSION"));

        // A failed delivery is tried again, also by a later launch.
        let mut state: State = serde_json::from_slice(&serde_json::to_vec(&state).unwrap()).unwrap();
        state.launch(today);
        assert_eq!(state.pending(today).as_ref(), Some(&update));
        state.acknowledge(&update);
        assert!(!state.updated());

        let mut state: State = serde_json::from_slice(&serde_json::to_vec(&state).unwrap()).unwrap();
        let tomorrow = today.succ_opt().unwrap();
        for date in [today, tomorrow] {
            state.launch(date);
            assert!(!state.dirty && state.pending(date).is_none(), "once per version");
        }
    }

    #[test]
    fn an_update_on_a_new_day_needs_no_activity_and_respects_the_setting() {
        let today = "2026-01-03".parse::<NaiveDate>().unwrap();
        let mut state = before_update();
        state.launch(today);
        for _ in 0..2 {
            let total = state.pending(today).unwrap();
            state.acknowledge(&total);
        }
        let update = state.pending(today).unwrap();
        assert_eq!((update.date, update.active_seconds), (today, 0), "not counted as active");
        assert_eq!(update.client.as_ref(), Some(&*CURRENT_CLIENT));

        let mut state = before_update();
        state.set_enabled(false, today).unwrap();
        state.launch(today);
        assert!(!state.updated() && state.pending(today).is_none());
    }
}
