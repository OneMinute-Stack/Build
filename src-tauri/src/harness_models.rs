use serde::Serialize;
use serde_json::Value;
use std::{io::ErrorKind, process::Stdio, time::Duration};

#[derive(Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HarnessModel {
    pub id: String,
    pub provider: String,
    pub name: String,
    pub resolved_model: Option<String>,
    pub description: String,
    pub is_default: bool,
    pub supports_fast_mode: bool,
    pub efforts: Vec<String>,
    pub default_effort: Option<String>,
}

pub fn normalize_models(provider: &str, rows: &Value) -> Result<Vec<HarnessModel>, String> {
    let rows = rows.as_array().ok_or("The harness returned an invalid model list.")?;
    Ok(rows.iter().filter(|row| row["hidden"] != true).filter_map(|row| {
        let codex = provider == "codex";
        let id = row[if codex { "model" } else { "value" }].as_str()?.to_owned();
        if id.is_empty() { return None; }
        let efforts: Vec<String> = if !codex && row["supportsEffort"] == false { vec![] } else {
            row[if codex { "supportedReasoningEfforts" } else { "supportedEffortLevels" }].as_array().into_iter().flatten()
                .filter_map(|effort| if codex { effort["reasoningEffort"].as_str() } else { effort.as_str() }).map(str::to_owned).collect()
        };
        let default_effort = row["defaultReasoningEffort"].as_str().filter(|value| efforts.iter().any(|effort| effort == value)).map(str::to_owned);
        let supports_fast_mode = if codex {
            row["serviceTiers"].as_array().is_some_and(|tiers| tiers.iter().any(|tier| tier["id"] == "priority"))
        } else {
            row["supportsFastMode"] == true
        };
        Some(HarnessModel { name: row["displayName"].as_str().unwrap_or(&id).to_owned(),
            resolved_model: row["resolvedModel"].as_str().map(str::to_owned),
            description: row["description"].as_str().unwrap_or("").to_owned(),
            is_default: row["isDefault"] == true || (!codex && id == "default"),
            id, provider: provider.to_owned(), efforts, default_effort, supports_fast_mode })
    }).collect())
}

// An omitted tier inherits the thread's previous selection, even after switching models.
pub fn codex_turn_tier(params: &Value) -> &'static str {
    if params["fastMode"] == true { "priority" } else { "default" }
}

// Metadata comes from the official SDK without submitting a prompt or saving a session.
#[tauri::command]
pub async fn claude_models(app: tauri::AppHandle, auth: tauri::State<'_, crate::claude_auth::ClaudeAuth>, again: Option<bool>) -> Result<Vec<HarnessModel>, String> {
    auth.models.read(again.unwrap_or_default(), || list_claude_models(&app, &auth), || {}).await
}

async fn list_claude_models(app: &tauri::AppHandle, auth: &crate::claude_auth::ClaudeAuth) -> Result<Vec<HarnessModel>, String> {
    let mut command = crate::agents::claude_command(app)?;
    auth.share(app, &mut command).await?;
    command.arg("--models").current_dir(std::env::temp_dir()).stdin(Stdio::null()).stderr(Stdio::null());
    let output = crate::background::output(command, Duration::from_secs(30)).await.map_err(|error| match error.kind() {
        ErrorKind::TimedOut => "Claude model discovery timed out. Check the installed Claude CLI.".into(),
        _ => format!("Could not start the bundled Claude bridge: {error}"),
    })?;
    if !output.status.success() { return Err("Claude model discovery failed. Check the Claude Code connection in Profile.".into()); }
    let rows: Value = serde_json::from_slice(&output.stdout).map_err(|_| "Invalid Claude model list.")?;
    normalize_models("claude", &rows)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn fast_mode_comes_from_each_providers_catalog() {
        let codex = normalize_models("codex", &json!([
            {"model":"a","serviceTiers":[{"id":"priority"}]},
            {"model":"b","serviceTiers":[{"id":"ultra"}]},
            {"model":"c","supportsFastMode":true}
        ])).unwrap();
        assert_eq!(codex.iter().map(|m| m.supports_fast_mode).collect::<Vec<_>>(), [true, false, false]);
        let claude = normalize_models("claude", &json!([
            {"value":"claude:default","supportsFastMode":true},
            {"value":"claude:opus"}
        ])).unwrap();
        assert_eq!(serde_json::to_value(&claude[0]).unwrap()["supportsFastMode"], true);
        assert!(!claude[1].supports_fast_mode);
    }

    #[test]
    fn codex_fast_mode_requires_explicit_opt_in_each_turn() {
        assert_eq!(codex_turn_tier(&json!({"fastMode":true})), "priority");
        for params in [json!({}), json!({"fastMode":false}), json!({"fastMode":"priority"})] {
            assert_eq!(codex_turn_tier(&params), "default");
        }
    }
}
