use serde_json::{Value, json};
use std::io::BufRead;

#[derive(Default)]
struct TurnUsage {
    model: Value,
    usage: Value,
}

impl TurnUsage {
    fn observe(&mut self, row: &Value, turn_id: &str) {
        let payload = &row["payload"];
        if payload["turn_id"].as_str() != Some(turn_id) {
            return;
        }
        match row["type"].as_str() {
            Some("turn_context") => self.model = payload["model"].clone(),
            Some("token_usage_record") => {
                // The latest turn total already includes earlier tool round trips.
                let counts = &payload["turn_token_usage"];
                if counts["input_tokens"].is_u64() && counts["output_tokens"].is_u64() {
                    self.usage = counts.clone();
                }
            }
            _ => {}
        }
    }

    /// Return only provider-reported counters, never runtime messages or reasoning.
    fn response(self) -> Value {
        let Self { model, usage } = self;
        let mut counts = serde_json::Map::new();
        for key in [
            "input_tokens",
            "output_tokens",
            "cached_input_tokens",
            "cache_write_input_tokens",
            "reasoning_output_tokens",
            "total_tokens",
        ] {
            counts.insert(
                key.into(),
                usage[key].as_u64().map_or(Value::Null, |n| json!(n)),
            );
        }
        json!({"model":model.as_str(),"usage":if usage.is_null() {Value::Null} else {Value::Object(counts)}})
    }
}

pub fn for_turn(runtime: &[Value], turn_id: &str) -> Value {
    let mut turn = TurnUsage::default();
    for row in runtime {
        turn.observe(row, turn_id);
    }
    turn.response()
}

/// Coding chats use the native session directly. Skip large tool and image rows.
pub fn from_rollout(reader: impl BufRead, turn_id: &str) -> Result<Value, String> {
    let mut turn = TurnUsage::default();
    for line in reader.lines() {
        let line = line.map_err(|e| e.to_string())?;
        if !line.contains("token_usage_record") && !line.contains("turn_context") {
            continue;
        }
        if let Ok(row) = serde_json::from_str(&line) {
            turn.observe(&row, turn_id);
        }
    }
    Ok(turn.response())
}
