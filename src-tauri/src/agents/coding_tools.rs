//! Host tools for coding chats: Build's browser, mobile devices and earlier turns of the same chat.
use serde_json::{Value, json};

pub(super) const BROWSER: &str = "build_browser";
pub(super) const DEVICE: &str = "build_device";
pub(super) const HISTORY: &str = "build_thread_read";

fn history() -> Value {
    serde_json::from_str(include_str!("thread_read_tool.json")).expect("Build history tool schema")
}

fn previews() -> Vec<Value> {
    let mut tools = crate::browser_preview::tools().as_array().cloned().unwrap_or_default();
    tools.push(serde_json::from_str(include_str!("device_tool.json")).expect("Build device tool schema"));
    tools
}

/// Codex fixes a thread's tools when it starts, before anyone switches models.
pub(super) fn for_new_thread() -> Value {
    let mut tools = previews();
    tools.push(history());
    json!(tools)
}

/// Claude receives its tools with every query.
pub(super) fn for_query(params: &Value) -> Vec<Value> {
    let mut tools = if crate::browser_preview::enabled(params) { previews() } else { Vec::new() };
    if params["sharedHistory"] == true && history_enabled(params) {
        tools.push(history());
    }
    tools
}

/// Independent testers must not see what the other model found.
pub(super) fn history_enabled(params: &Value) -> bool {
    params["mode"].as_str().is_some_and(|mode| mode != "verify")
}

/// Tools an older Codex thread was created without. Reading history only
/// matters once two models share the chat.
pub(super) fn missing(metadata: &Value, shared: bool) -> Vec<Value> {
    let has = |name: &str| {
        metadata["dynamic_tools"].as_array().is_some_and(|tools| tools.iter().any(|tool| tool["name"] == name))
    };
    let mut tools: Vec<_> = previews().into_iter().filter(|tool| !has(tool["name"].as_str().unwrap())).collect();
    if shared && !has(HISTORY) {
        tools.push(history());
    }
    tools
}

/// Earlier chat messages for Codex's own history. Only plain text in the two
/// conversation roles: never tool calls, reasoning or developer instructions.
pub(super) fn history_items(messages: &Value) -> Result<Value, String> {
    let messages = messages.as_array().filter(|list| !list.is_empty()).ok_or("Missing conversation history.")?;
    let mut size = 0;
    let items = messages
        .iter()
        .map(|message| {
            let text = message["text"].as_str().ok_or("Invalid conversation history.")?;
            size += text.len();
            let kind = match message["role"].as_str() {
                Some("user") => "input_text",
                Some("assistant") => "output_text",
                _ => return Err("Invalid conversation history."),
            };
            Ok(json!({"type":"message","role":message["role"],"content":[{"type":kind,"text":text}]}))
        })
        .collect::<Result<Vec<_>, _>>()?;
    if size > 256_000 {
        return Err("Conversation history exceeds the supported size.".into());
    }
    Ok(json!(items))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn names(tools: &[Value]) -> Vec<&str> {
        tools.iter().filter_map(|tool| tool["name"].as_str()).collect()
    }

    #[test]
    fn offers_history_to_shared_chats_but_never_to_testers() {
        for mode in ["agent", "default", "acceptEdits", "full", "plan", "read-only"] {
            assert!(names(&for_query(&json!({"mode":mode,"sharedHistory":true}))).contains(&HISTORY), "{mode}");
            assert!(!names(&for_query(&json!({"mode":mode}))).contains(&HISTORY), "{mode}");
        }
        assert!(for_query(&json!({"mode":"verify","sharedHistory":true})).is_empty());
        assert!(!history_enabled(&json!({})));
        assert_eq!(names(&for_query(&json!({"mode":"plan","sharedHistory":true}))), [HISTORY]);
    }

    #[test]
    fn older_threads_get_only_the_tools_they_lack() {
        assert_eq!(names(&missing(&json!({}), false)), [BROWSER, DEVICE]);
        assert_eq!(names(&missing(&json!({"dynamic_tools":[{"name":"unrelated"}]}), true)), [BROWSER, DEVICE, HISTORY]);
        let browser_only = json!({"dynamic_tools":crate::browser_preview::tools()});
        assert_eq!(names(&missing(&browser_only, false)), [DEVICE]);
        assert_eq!(names(&missing(&browser_only, true)), [DEVICE, HISTORY]);
        assert!(missing(&json!({"dynamic_tools":for_new_thread()}), true).is_empty());
    }

    #[test]
    fn history_is_limited_to_conversation_text() {
        let items = history_items(&json!([{"role":"user","text":"Keep the schema"},{"role":"assistant","text":"Done","type":"function_call"}])).unwrap();
        assert_eq!(items, json!([
            {"type":"message","role":"user","content":[{"type":"input_text","text":"Keep the schema"}]},
            {"type":"message","role":"assistant","content":[{"type":"output_text","text":"Done"}]}
        ]));
        for invalid in [json!(null), json!([]), json!([{"role":"developer","text":"x"}]), json!([{"role":"user"}]),
            json!([{"role":"user","text":"x".repeat(256_001)}])] {
            assert!(history_items(&invalid).is_err());
        }
    }
}
