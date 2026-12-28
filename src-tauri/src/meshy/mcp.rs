use super::{RESOURCE, auth, client};
use reqwest::Client;
use serde_json::{Value, json};

pub struct Meshy {
    http: Client,
    token: String,
    session: Option<String>,
    version: String,
    id: u32,
}

fn decode(body: &str, id: u32, name: &str) -> Result<Value, String> {
    let message: Value = serde_json::from_str(body)
        .ok()
        .or_else(|| {
            body.lines()
                .filter_map(|line| {
                    serde_json::from_str::<Value>(line.strip_prefix("data:")?.trim()).ok()
                })
                .find(|v| v["id"] == id)
        })
        .ok_or("Invalid response from Meshy.")?;
    if message["id"] != id {
        return Err("Meshy returned a mismatched response.".into());
    }
    if !message["error"].is_null() {
        return Err(provider_error(&message["error"], name));
    }
    Ok(message["result"].clone())
}

// Only expose provider diagnostics, never the whole response, echoed inputs or signed links.
fn provider_error(error: &Value, name: &str) -> String {
    let error = error
        .get("data")
        .filter(|data| data.get("error").is_some() || data.get("message").is_some())
        .unwrap_or(error);
    let detail = error.get("error").filter(|e| !e.is_null()).unwrap_or(error);
    let code = detail.get("code").or_else(|| error.get("code"));
    let code = match code {
        Some(Value::Number(n)) => n.to_string(),
        Some(Value::String(s)) if s.parse::<i32>().is_ok() => s.clone(),
        Some(Value::String(s))
            if s.len() <= 48
                && s.contains('_')
                && s.split('_').all(|word| {
                    (1..=16).contains(&word.len()) && word.bytes().all(|c| c.is_ascii_alphabetic())
                }) =>
        {
            s.clone()
        }
        _ => String::new(),
    };
    let message = super::field(detail, &["message", "detail", "reason", "error_message"])
        .or_else(|| error["message"].as_str())
        .or_else(|| detail.as_str())
        .unwrap_or("")
        .trim();
    let reason = format!("{code} {message}")
        .to_ascii_lowercase()
        .replace('_', " ");
    let has = |terms: &[&str]| terms.iter().any(|term| reason.contains(term));
    if name == "image_to_3d"
        && has(&[
            "upload expired",
            "expired upload",
            "upload not found",
            "upload id not found",
            "upload id expired",
            "upload has expired",
            "upload does not exist",
            "upload is expired",
        ])
    {
        return "meshy_upload_unavailable".into();
    }
    let mut result = if name == "image_to_3d" {
        "Meshy couldn’t start 3D generation.".to_owned()
    } else {
        "Meshy couldn’t complete the request.".to_owned()
    };
    if !code.is_empty() {
        result.push_str(&format!(" ({code})"));
    }
    // Plain service explanations are useful. Skip traces, identifiers, links and
    // credential-bearing text, even when they appear inside an error message.
    let safe = message.len() <= 220
        && message.split_whitespace().count() >= 2
        && message.split_whitespace().all(|word| word.len() <= 32)
        && message
            .chars()
            .all(|c| c.is_alphanumeric() || " .,;:_-'()`\"[]".contains(c))
        && !has(&[
            "bearer",
            "secret",
            "authorization",
            "token",
            "password",
            "api key",
            "signature",
            "cookie",
            "credential",
            "base64",
            "private key",
            "msy-",
            "api-key",
            "sk-",
        ]);
    let hint = if safe {
        message
    } else if code == "429" || has(&["rate limit", "too many requests"]) {
        "Too many requests. Wait a moment before retrying."
    } else if has(&["queue", "concurrent"]) {
        "Wait for a running Meshy task to finish before retrying."
    } else if has(&["insufficient credits", "not enough credits", "credit limit"]) {
        "Check your Meshy credit balance and spending limit."
    } else if has(&[
        "invalid param",
        "validation error",
        "invalid argument",
        "-32602",
    ]) {
        "Meshy rejected the request parameters."
    } else {
        ""
    };
    if !hint.is_empty() {
        result.push(' ');
        result.push_str(hint);
    }
    result
}

fn content(result: Value, name: &str) -> Result<Value, String> {
    let text = result["content"]
        .as_array()
        .and_then(|items| {
            items
                .iter()
                .find_map(|item| item["text"].as_str().filter(|s| !s.trim().is_empty()))
        })
        .unwrap_or("");
    if result["isError"] == true {
        let structured = &result["structuredContent"];
        if structured.get("error").is_some()
            || structured.get("message").is_some()
            || structured.pointer("/data/error").is_some()
            || structured.pointer("/data/message").is_some()
        {
            return Err(provider_error(structured, name));
        }
        let error = serde_json::from_str(text)
            .unwrap_or_else(|_| json!({"message":text,"code":structured["code"]}));
        return Err(provider_error(&error, name));
    }
    let data = result
        .get("structuredContent")
        .filter(|v| !v.is_null())
        .cloned()
        .or_else(|| serde_json::from_str(text).ok())
        .ok_or_else(|| format!("Unexpected Meshy {name} response."))?;
    Ok(data
        .get("data")
        .filter(|v| v.is_object())
        .cloned()
        .unwrap_or(data))
}

impl Meshy {
    pub async fn connect(app: Option<&tauri::AppHandle>) -> Result<Self, String> {
        let mut m = Self {
            http: client()?,
            token: auth::token(app).await?,
            session: None,
            version: "2025-06-18".into(),
            id: 0,
        };
        let init=m.rpc("initialize",json!({"protocolVersion":m.version,"capabilities":{},"clientInfo":{"name":"oneminute-build","version":env!("CARGO_PKG_VERSION")}})).await?;
        m.version = init["protocolVersion"]
            .as_str()
            .ok_or("Unsupported Meshy protocol.")?
            .to_string();
        m.rpc("notifications/initialized", json!({})).await?;
        Ok(m)
    }
    async fn rpc(&mut self, method: &str, params: Value) -> Result<Value, String> {
        self.id += 1;
        let mut body = json!({"jsonrpc":"2.0","method":method,"params":params});
        let notification = method.starts_with("notifications/");
        if !notification {
            body["id"] = json!(self.id)
        }
        let mut request = self
            .http
            .post(RESOURCE)
            .header("Accept", "application/json, text/event-stream");
        if method != "initialize" {
            request = request.header("MCP-Protocol-Version", &self.version)
        }
        if let Some(id) = &self.session {
            request = request.header("Mcp-Session-Id", id)
        }
        let request = request.json(&body);
        let mut response = request
            .try_clone()
            .ok_or("Cannot prepare Meshy request.")?
            .bearer_auth(&self.token)
            .send()
            .await
            .map_err(|_| "Cannot reach Meshy. Retry to resume.")?;
        if response.status() == 401 {
            // Only replay on an explicit authentication rejection, never a lost response.
            auth::invalidate(&self.token).await;
            self.token = auth::token(None).await?;
            response = request
                .bearer_auth(&self.token)
                .send()
                .await
                .map_err(|_| "Cannot reach Meshy. Retry to resume.")?;
            if response.status() == 401 {
                auth::invalidate(&self.token).await;
                return Err(
                    "Meshy rejected the refreshed session. Check your account access.".into(),
                );
            }
        }
        if !response.status().is_success() {
            return Err(format!(
                "Meshy returned {}. Try again later.",
                response.status()
            ));
        }
        if notification {
            return Ok(Value::Null);
        }
        if let Some(id) = response
            .headers()
            .get("Mcp-Session-Id")
            .and_then(|v| v.to_str().ok())
        {
            self.session = Some(id.into())
        }
        decode(
            &response
                .text()
                .await
                .map_err(|_| "Meshy response interrupted.")?,
            self.id,
            params["name"].as_str().unwrap_or(method),
        )
    }
    pub async fn call(&mut self, name: &str, arguments: Value) -> Result<Value, String> {
        content(
            self.rpc("tools/call", json!({"name":name,"arguments":arguments}))
                .await?,
            name,
        )
    }
    pub async fn schemas(&mut self) -> Result<Value, String> {
        let mut schemas = json!({});
        let mut params = json!({});
        for _ in 0..8 {
            let page = self.rpc("tools/list", params).await?;
            for tool in page["tools"].as_array().ok_or("Meshy tools unavailable.")? {
                if let Some(name) = tool["name"].as_str() {
                    schemas[name] = tool["inputSchema"].clone()
                }
            }
            let Some(cursor) = page["nextCursor"].as_str() else {
                break;
            };
            params = json!({"cursor":cursor});
        }
        Ok(schemas)
    }
}
