use serde_json::Value;
use std::io::{BufRead, Read};

// An exec call can emit several ImageView events with their own IDs. Its
// output contains the corresponding images in order, interspersed with text.
struct ExecImages {
    call_id: String,
    turn_id: Option<String>,
    count: usize,
    requested: Option<usize>,
}

fn image(output: &mut Value, index: usize, count: Option<usize>) -> Value {
    let Some(parts) = output.as_array_mut() else {
        return Value::Null;
    };
    let mut images = parts
        .iter_mut()
        .filter(|part| part["type"] == "input_image");
    let Some(part) = images.nth(index) else {
        return Value::Null;
    };
    // Do not shift a later image into a missing or unsupported preview's slot.
    if count.is_some_and(|n| index + 1 + images.count() != n) {
        return Value::Null;
    }
    let Some(url) = part["image_url"].as_str() else {
        return Value::Null;
    };
    if ["png", "jpeg", "gif", "webp"]
        .iter()
        .any(|mime| url.starts_with(&format!("data:image/{mime};base64,")))
    {
        return part["image_url"].take();
    }
    Value::Null
}

// The app-server item contains only a path. Read the actual pixels Codex saw
// from the verified session, even for a temporary screenshot that no longer exists.
pub(super) fn from_rollout(mut reader: impl BufRead, call: &str) -> Result<Value, String> {
    // Allow for base64 and JSON around a 25 MiB image, as in workspace_image.
    const MAX_ROW: u64 = 35 * 1024 * 1024;
    let mut line = String::new();
    let mut viewing = false;
    let mut exec: Option<ExecImages> = None;
    loop {
        line.clear();
        let size = reader
            .by_ref()
            .take(MAX_ROW)
            .read_line(&mut line)
            .map_err(|e| e.to_string())?;
        if size == 0 {
            return Ok(Value::Null);
        }
        if size as u64 == MAX_ROW && !line.ends_with('\n') {
            reader.skip_until(b'\n').map_err(|e| e.to_string())?;
            continue;
        }
        // Skip unrelated results (potentially megabytes of base64) without
        // deserializing them. Only a matching image event selects an exec output.
        if !line.contains(r#""custom_tool_call""#)
            && !line.contains(r#""ImageView""#)
            && !(line.contains("function_call") && line.contains(call))
            && !exec
                .as_ref()
                .is_some_and(|batch| batch.requested.is_some() && line.contains(&batch.call_id))
        {
            continue;
        }
        let Ok(mut row) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        let Some(payload) = row.get_mut("payload") else {
            continue;
        };
        let mut payload = payload.take();
        let kind = row["type"].as_str().unwrap_or_default();
        let turn = payload["internal_chat_message_metadata_passthrough"]["turn_id"].as_str();
        match (kind, payload["type"].as_str()) {
            ("response_item", Some("function_call")) if payload["call_id"] == call => {
                viewing = payload["name"] == "view_image";
            }
            ("response_item", Some("function_call_output"))
                if viewing && payload["call_id"] == call =>
            {
                return Ok(image(&mut payload["output"], 0, None));
            }
            ("response_item", Some("custom_tool_call")) => {
                exec = payload["call_id"]
                    .as_str()
                    .filter(|id| !id.is_empty() && payload["name"] == "exec")
                    .map(|id| ExecImages {
                        call_id: id.to_owned(),
                        turn_id: turn.map(str::to_owned),
                        count: 0,
                        requested: None,
                    });
            }
            ("event_msg", Some("item_completed")) if payload["item"]["type"] == "ImageView" => {
                let Some(batch) = &mut exec else { continue };
                if batch
                    .turn_id
                    .as_deref()
                    .is_some_and(|id| payload["turn_id"] != id)
                {
                    continue;
                }
                if payload["item"]["id"] == call {
                    batch.requested = Some(batch.count);
                }
                batch.count += 1;
            }
            ("response_item", Some("custom_tool_call_output")) => {
                let Some(batch) = &exec else { continue };
                if payload["call_id"] != batch.call_id || turn != batch.turn_id.as_deref() {
                    continue;
                }
                if let Some(index) = batch.requested {
                    return Ok(image(&mut payload["output"], index, Some(batch.count)));
                }
            }
            _ => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_exec_views_to_images_in_the_matching_output() {
        let rows = br#"{"type":"response_item","payload":{"type":"custom_tool_call","name":"exec","call_id":"batch","internal_chat_message_metadata_passthrough":{"turn_id":"turn"}}}
{"type":"event_msg","payload":{"type":"item_completed","turn_id":"other","item":{"type":"ImageView","id":"wrong-turn"}}}
{"type":"event_msg","payload":{"type":"item_completed","turn_id":"turn","item":{"type":"ImageView","id":"exec-a","path":"file:///external/checkA.jpg"}}}
{"type":"event_msg","payload":{"type":"item_completed","turn_id":"turn","item":{"type":"ImageView","id":"exec-b","path":"file:///external/more.jpg"}}}
{"type":"response_item","payload":{"type":"custom_tool_call_output","call_id":"other","output":[{"type":"input_image","image_url":"data:image/png;base64,WA=="}]}}
{"type":"response_item","payload":{"type":"custom_tool_call_output","call_id":"batch","internal_chat_message_metadata_passthrough":{"turn_id":"turn"},"output":[{"type":"input_text","text":"log"},{"type":"input_image","image_url":"data:image/jpeg;base64,QQ=="},{"type":"input_text","text":"log"},{"type":"input_image","image_url":"data:image/jpeg;base64,Qg=="}]}}"#;
        let load = |id| from_rollout(&rows[..], id).unwrap();
        assert_eq!(load("exec-a"), "data:image/jpeg;base64,QQ==");
        assert_eq!(load("exec-b"), "data:image/jpeg;base64,Qg==");
        assert!(load("batch").is_null());
        assert!(load("wrong-turn").is_null());
    }

    #[test]
    fn rejects_ambiguous_batches_and_non_inline_images() {
        let rows = br#"{"type":"response_item","payload":{"type":"custom_tool_call","name":"exec","call_id":"batch"}}
{"type":"event_msg","payload":{"type":"item_completed","item":{"type":"ImageView","id":"missing"}}}
{"type":"event_msg","payload":{"type":"item_completed","item":{"type":"ImageView","id":"another"}}}
{"type":"response_item","payload":{"type":"custom_tool_call_output","call_id":"batch","output":[{"type":"input_image","image_url":"data:image/png;base64,Yg=="}]}}
{"type":"response_item","payload":{"type":"custom_tool_call","name":"exec","call_id":"next"}}
{"type":"event_msg","payload":{"type":"item_completed","item":{"type":"ImageView","id":"remote"}}}
{"type":"response_item","payload":{"type":"custom_tool_call_output","call_id":"next","output":[{"type":"input_image","image_url":"https://example.org/pixel"}]}}"#;
        for id in ["missing", "another", "remote"] {
            assert!(from_rollout(&rows[..], id).unwrap().is_null());
        }
    }

    #[test]
    fn only_returns_the_requested_image_result() {
        let rows = br#"{"type":"response_item","payload":{"type":"function_call","name":"view_image","call_id":"one"}}
{"type":"response_item","payload":{"type":"function_call_output","call_id":"other","output":[{"type":"input_image","image_url":"data:image/png;base64,Yg=="}]}}
{"type":"response_item","payload":{"type":"function_call_output","call_id":"one","output":[{"type":"input_text","text":"private"},{"type":"input_image","image_url":"data:image/png;base64,YQ=="}]}}
{"type":"response_item","payload":{"type":"function_call","name":"view_image","call_id":"remote"}}
{"type":"response_item","payload":{"type":"function_call_output","call_id":"remote","output":[{"type":"input_image","image_url":"https://example.org/pixel"}]}}
{"type":"response_item","payload":{"type":"function_call","name":"other","call_id":"two"}}
{"type":"response_item","payload":{"type":"function_call_output","call_id":"two","output":[{"type":"input_image","image_url":"data:image/png;base64,Yg=="}]}}"#;
        assert_eq!(
            from_rollout(&rows[..], "one").unwrap(),
            "data:image/png;base64,YQ=="
        );
        for id in ["other", "missing", "two", "remote"] {
            assert!(from_rollout(&rows[..], id).unwrap().is_null());
        }
    }
}
