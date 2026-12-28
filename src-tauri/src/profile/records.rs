// Independently implemented from the local log formats. See ccusage (MIT),
// 6afb42d, rust/adapters/{codex/src/parser/usage,claude/src/usage_wire}.rs.
use chrono::{DateTime, Local};
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::{HashMap, HashSet},
    path::Path,
};

#[derive(Default, Serialize, Debug)]
pub struct Usage {
    pub day: String,
    pub provider: &'static str,
    pub model: String,
    pub input: u64,
    pub cached: Option<u64>,
    pub writes: Option<u64>,
    pub output: u64,
    pub requests: u64,
    pub unattributed: u64,
}

#[derive(Default, Clone, Copy, PartialEq, Eq, Debug)]
struct Counts {
    input: u64,
    cached: Option<u64>,
    writes: Option<u64>,
    output: u64,
}
impl Counts {
    fn read(v: &Value) -> Option<Self> {
        let input = v["input_tokens"].as_u64()?;
        let output = v["output_tokens"].as_u64()?;
        let cached = v["cache_read_input_tokens"]
            .as_u64()
            .or_else(|| v["cached_input_tokens"].as_u64())
            .or_else(|| v["input_tokens_details"]["cached_tokens"].as_u64());
        let writes = v["cache_creation_input_tokens"]
            .as_u64()
            .or_else(|| v["cache_creation_tokens"].as_u64())
            .or_else(|| {
                v["cache_creation"].as_object().map(|split| {
                    ["ephemeral_5m_input_tokens", "ephemeral_1h_input_tokens"]
                        .iter()
                        .filter_map(|key| split.get(*key)?.as_u64())
                        .fold(0u64, u64::saturating_add)
                })
            });
        Some(Self {
            input,
            cached,
            writes,
            output,
        })
    }
    fn delta(self, old: Self) -> Self {
        Self {
            input: self.input.saturating_sub(old.input),
            cached: self
                .cached
                .map(|v| v.saturating_sub(old.cached.unwrap_or(0))),
            writes: self
                .writes
                .map(|w| w.saturating_sub(old.writes.unwrap_or(0))),
            output: self.output.saturating_sub(old.output),
        }
    }
    fn normalized(mut self, claude: bool) -> Self {
        if !claude {
            self.cached = self.cached.map(|v| v.min(self.input));
            self.input -= self.cached.unwrap_or(0);
            self.writes = self.writes.map(|n| n.min(self.input));
            self.input -= self.writes.unwrap_or(0);
        }
        self
    }
    fn total(self) -> u64 {
        self.input
            .saturating_add(self.output)
            .saturating_add(self.cached.unwrap_or(0))
            .saturating_add(self.writes.unwrap_or(0))
    }
}

#[derive(Default)]
pub(super) struct Transcript {
    matched: Option<bool>,
    model: String,
    turn: String,
    prev: Option<Counts>,
    native_turn: Option<String>,
    events: Vec<Event>,
    pub partial: bool,
}
struct Event {
    id: String,
    turn: String,
    day: String,
    model: String,
    provider: &'static str,
    counts: Option<Counts>,
    cumulative: Option<Counts>,
    legacy: bool,
}
impl Transcript {
    pub fn unrelated(&self) -> bool {
        self.matched == Some(false)
    }
    pub fn line(&mut self, line: &str, root: &Path, claude: bool) {
        if self.matched.is_some() {
            let relevant = if claude {
                line.contains("\"assistant\"")
            } else {
                [
                    "\"token_usage_record\"",
                    "\"turn_context\"",
                    "\"token_count\"",
                    "\"session_meta\"",
                ]
                .iter()
                .any(|tag| line.contains(tag))
            };
            if !relevant {
                return;
            }
        }
        let Ok(row) = serde_json::from_str::<Value>(line) else {
            if !line.trim().is_empty() {
                self.partial = true;
            }
            return;
        };
        let p = &row["payload"];
        let kind = row["type"].as_str().unwrap_or("");
        if self.matched.is_none() {
            let cwd = if claude { &row["cwd"] } else { &p["cwd"] };
            let Some(path) = cwd.as_str() else {
                return;
            };
            self.matched = Some(
                Path::new(path) == root
                    || Path::new(path).canonicalize().ok().as_deref() == Some(root),
            );
            if self.unrelated() {
                return;
            }
        }
        if !claude && matches!(kind, "turn_context" | "session_meta") {
            if let Some(model) = p["model"].as_str().or_else(|| p["info"]["model"].as_str()) {
                self.model = model.into();
            }
            if kind == "turn_context" {
                self.turn = p["turn_id"].as_str().unwrap_or_default().into();
                self.native_turn = None;
            }
            return;
        }
        let timestamp = row["timestamp"].as_str().unwrap_or("");
        let mut model = self.model.as_str();
        let mut turn = "";
        let mut cumulative = None;
        let mut legacy = false;
        let (id, counts) = if claude {
            let message = &row["message"];
            if kind != "assistant" || message["model"] == "<synthetic>" {
                return;
            }
            model = message["model"].as_str().unwrap_or("");
            let Some(id) = message["id"]
                .as_str()
                .or_else(|| row["requestId"].as_str())
                .or_else(|| row["uuid"].as_str())
            else {
                self.partial = true;
                return;
            };
            let request = row["requestId"].as_str().unwrap_or_default();
            (format!("{id}:{request}"), Counts::read(&message["usage"]))
        } else if kind == "token_usage_record" {
            if let Some(id) = p["turn_id"].as_str() {
                self.turn = id.into();
            }
            turn = &self.turn;
            model = p["model"].as_str().unwrap_or(model);
            cumulative = Counts::read(&p["turn_token_usage"]);
            if !turn.is_empty() {
                self.native_turn = Some(turn.into());
            }
            let id = p["response_id"]
                .as_str()
                .filter(|s| !s.is_empty())
                .map(str::to_owned)
                .unwrap_or_else(|| format!("{turn}:{timestamp}:{cumulative:?}"));
            (id, Counts::read(&p["usage"]))
        } else if kind == "event_msg" && p["type"] == "token_count" && p["info"].is_object() {
            let info = &p["info"];
            let current = Counts::read(&info["total_token_usage"]);
            if current.is_some() && current == self.prev {
                return;
            }
            let delta = Counts::read(&info["last_token_usage"])
                .or_else(|| current.map(|c| c.delta(self.prev.unwrap_or_default())));
            if current.is_some() {
                self.prev = current;
            }
            turn = p["turn_id"].as_str().unwrap_or(&self.turn);
            // Most modern logs mirror each native response as a legacy event.
            // Keep the cumulative baseline, but avoid retaining both copies.
            if self.native_turn.as_deref() == Some(turn) {
                return;
            }
            model = info["model"]
                .as_str()
                .or_else(|| p["model"].as_str())
                .unwrap_or(model);
            legacy = true;
            (format!("legacy:{timestamp}:{delta:?}"), delta)
        } else {
            return;
        };
        let Ok(time) = DateTime::parse_from_rfc3339(timestamp) else {
            self.partial = true;
            return;
        };
        self.events.push(Event {
            id,
            turn: turn.into(),
            legacy,
            day: time.with_timezone(&Local).format("%F").to_string(),
            provider: if claude { "claude" } else { "codex" },
            model: if model.is_empty() {
                "Unknown model"
            } else {
                model
            }
            .into(),
            counts: counts.map(|c| c.normalized(claude)),
            cumulative: cumulative.map(|c| c.normalized(false)),
        });
    }
}

// Prefer response-level records, retaining turn totals for older Build logs.
// Never add both token_count and token_usage_record for the same turn.
pub(super) fn aggregate<'a>(logs: impl Iterator<Item = &'a Transcript>) -> Vec<Usage> {
    let mut unique = HashMap::new();
    let mut native = HashSet::new();
    let mut totals = HashMap::new();
    for log in logs {
        for e in &log.events {
            if !e.legacy && !e.turn.is_empty() {
                native.insert(e.turn.as_str());
                if let Some(c) = e.cumulative {
                    let entry = totals.entry(e.turn.as_str()).or_insert((e, c));
                    if c.total() > entry.1.total() {
                        *entry = (e, c);
                    }
                }
            }
            let best = unique.entry((e.provider, e.id.as_str())).or_insert(e);
            if (e.counts.map(Counts::total), e.model != "Unknown model")
                > (
                    best.counts.map(Counts::total),
                    best.model != "Unknown model",
                )
            {
                *best = e;
            }
        }
    }
    let mut sums = HashMap::new();
    for e in unique.values().filter(|e| !e.legacy && !e.turn.is_empty()) {
        let sum = sums.entry(e.turn.as_str()).or_insert(0u64);
        *sum = sum.saturating_add(e.counts.map_or(0, Counts::total));
    }
    totals.retain(|turn, (_, c)| sums.get(turn).copied().unwrap_or_default() < c.total());
    let mut groups = HashMap::new();
    let mut add = |e: &Event, counts: Option<Counts>, request: bool| {
        let u = groups
            .entry((e.day.clone(), e.provider, e.model.clone()))
            .or_insert_with(|| Usage {
                day: e.day.clone(),
                provider: e.provider,
                model: e.model.clone(),
                ..Default::default()
            });
        if request {
            u.requests += 1;
            u.unattributed += u64::from(e.counts.is_none());
        }
        if let Some(c) = counts {
            u.input = u.input.saturating_add(c.input);
            u.output = u.output.saturating_add(c.output);
            if let Some(n) = c.cached {
                u.cached = Some(u.cached.unwrap_or(0).saturating_add(n));
            }
            if let Some(w) = c.writes {
                u.writes = Some(u.writes.unwrap_or(0).saturating_add(w));
            }
        }
    };
    for e in unique.values() {
        if e.legacy && native.contains(e.turn.as_str()) {
            continue;
        }
        add(
            e,
            if totals.contains_key(e.turn.as_str()) {
                None
            } else {
                e.counts
            },
            true,
        );
    }
    for (e, c) in totals.into_values() {
        add(e, Some(c), false);
    }
    groups.into_values().collect()
}
