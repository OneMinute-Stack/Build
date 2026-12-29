//! Public tool activity omitted by the native thread-item projection. Never read
//! reasoning records, developer instructions, or model scratchpads into the UI.
use serde_json::{Value, json};
use std::collections::{BTreeSet, HashMap};

fn output_text(value: &Value) -> String {
    let text = if let Some(text) = value.as_str() {
        text.to_owned()
    } else if let Some(parts) = value.as_array() {
        parts
            .iter()
            .filter_map(|part| part["text"].as_str())
            .collect::<Vec<_>>()
            .join("\n")
    } else {
        value.to_string()
    };
    text.chars().take(6000).collect()
}
/// The tool activity of a conversation, kept up to date one record at a time.
#[derive(Default)]
pub struct Activities {
    items: Vec<Value>,
    calls: HashMap<String, usize>,
    turn: String,
    assistant_count: u64,
    changed: BTreeSet<usize>,
}
impl Activities {
    pub fn observe(&mut self, row: &Value) {
        let p = &row["payload"];
        if row["type"] == "event_msg" && p["type"] == "task_started" {
            self.assistant_count = 0;
            self.turn = p["turn_id"].as_str().unwrap_or_default().into();
        }
        if row["type"] == "event_msg"
            && matches!(p["type"].as_str(), Some("task_complete" | "turn_aborted"))
        {
            let turn = p["turn_id"].as_str().unwrap_or(&self.turn);
            for (index, item) in self.items.iter_mut().enumerate() {
                if item["turnId"] == turn && item["status"] == "running" {
                    item["status"] = json!("interrupted");
                    self.changed.insert(index);
                }
            }
        }
        if row["type"] != "response_item" {
            return;
        }
        // Only the position is needed to interleave late calls with public messages.
        if p["type"] == "message" && p["role"] == "assistant" {
            self.assistant_count += 1;
        }
        let Some(call) = p["call_id"].as_str() else {
            return;
        };
        match p["type"].as_str() {
            Some("custom_tool_call") => {
                let turn = p["internal_chat_message_metadata_passthrough"]["turn_id"]
                    .as_str()
                    .unwrap_or(&self.turn);
                if turn.is_empty() {
                    return;
                }
                let index = self.items.len();
                self.calls.insert(call.to_owned(), index);
                self.items.push(json!({"id":format!("research-tool:{call}"),"type":"researchToolCall","tool":p["name"],"turnId":turn,"assistantCount":self.assistant_count,"status":"running","output":""}));
                self.changed.insert(index);
            }
            Some("custom_tool_call_output") => {
                if let Some(&index) = self.calls.get(call) {
                    let output = output_text(&p["output"]);
                    let lower = output.to_lowercase();
                    let failed = lower.starts_with("error")
                        || lower.contains("code-mode host is disabled")
                        || p["output"]["success"] == false
                        || p["output"].get("error").is_some();
                    self.items[index]["status"] = json!(if failed { "failed" } else { "completed" });
                    self.items[index]["output"] = json!(output);
                    self.changed.insert(index);
                }
            }
            _ => {}
        }
    }
    pub fn items(&self) -> &[Value] {
        &self.items
    }
    pub fn take_changed(&mut self) -> Vec<Value> {
        std::mem::take(&mut self.changed).into_iter().map(|index| self.items[index].clone()).collect()
    }
    /// Opening a chat loads its history, which already has the earlier activity.
    pub fn skip_earlier_turns(&mut self) {
        let (items, turn) = (&self.items, &self.turn);
        self.changed.retain(|&index| items[index]["turnId"] == turn.as_str());
    }
}
pub fn supplement_history(result: &mut Value, activities: &[Value]) {
    let Some(turns) = result["data"].as_array_mut() else {
        return;
    };
    for turn in turns {
        let id = turn["id"].clone();
        let completed = turn["status"] != "inProgress";
        let Some(items) = turn["items"].as_array_mut() else {
            continue;
        };
        for activity in activities
            .iter()
            .filter(|activity| activity["turnId"] == id)
        {
            if items.iter().any(|item| item["id"] == activity["id"]) {
                continue;
            }
            let mut activity = activity.clone();
            if completed && activity["status"] == "running" {
                activity["status"] = json!("interrupted");
            }
            let mut remaining = activity["assistantCount"].as_u64().unwrap_or(u64::MAX);
            let before = items
                .iter()
                .position(|item| {
                    if item["type"] != "agentMessage" {
                        return false;
                    }
                    if remaining == 0 || item["phase"] != "commentary" {
                        return true;
                    }
                    remaining -= 1;
                    false
                })
                .unwrap_or(items.len());
            items.insert(before, activity);
        }
    }
}
