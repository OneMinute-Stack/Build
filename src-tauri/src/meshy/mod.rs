mod auth;
mod mcp;
use crate::{window_state::WindowState, workspace::Workspace};
use base64::{Engine, engine::general_purpose::STANDARD};
use mcp::Meshy;
use reqwest::{Client, Url};
use serde_json::{Value, json};
use std::{fs, io::Write, time::Duration};

const RESOURCE: &str = "https://mcp.meshy.ai/mcp";
const MAX_MODEL: usize = 64 * 1024 * 1024;
fn client() -> Result<Client, String> {
    Client::builder()
        .timeout(Duration::from_secs(90))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "Meshy network client unavailable.".into())
}

fn field<'a>(data: &'a Value, keys: &[&str]) -> Option<&'a str> {
    keys.iter()
        .find_map(|k| data[*k].as_str())
        .filter(|s| !s.is_empty())
}

fn file_url(raw: &str) -> Result<Url, String> {
    let url = Url::parse(raw).map_err(|_| "Invalid Meshy file link.")?;
    let host = url.host_str().unwrap_or("");
    if url.scheme() != "https"
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || ![
            ".meshy.ai",
            ".amazonaws.com",
            ".cloudfront.net",
            ".r2.cloudflarestorage.com",
            ".googleapis.com",
            ".aliyuncs.com",
        ]
        .iter()
        .any(|s| host.ends_with(s))
    {
        return Err("Unrecognized Meshy file host.".into());
    }
    Ok(url)
}

fn arguments(schema: &Value, candidates: Value) -> Result<Value, String> {
    let props = schema["properties"]
        .as_object()
        .ok_or("Could not discover Meshy tool inputs.")?;
    let mut args = candidates;
    args.as_object_mut()
        .unwrap()
        .retain(|key, v| props.contains_key(key) && !v.is_null());
    for (key, value) in args.as_object_mut().unwrap() {
        let Some(choices) = props[key]["enum"].as_array() else {
            continue;
        };
        if choices.contains(value) {
            continue;
        }
        // Follow the server's spelling for file formats and task types.
        if let Some(name) = value.as_str() {
            let normalized = name.to_ascii_lowercase().replace('-', "_");
            if let Some(choice) = choices
                .iter()
                .filter_map(Value::as_str)
                .find(|s| s.to_ascii_lowercase().replace('-', "_") == normalized)
            {
                *value = json!(choice);
                continue;
            }
        }
        return Err(format!("Meshy does not support the selected {key}."));
    }
    if let Some(required) = schema["required"].as_array() {
        for key in required.iter().filter_map(Value::as_str) {
            if args.get(key).is_none() {
                return Err(format!("Unsupported Meshy input: {key}."));
            }
        }
    }
    Ok(args)
}

fn allowance(data: &Value) -> Value {
    let count = |keys: &[&str]| {
        keys.iter().find_map(|k| {
            data.pointer(k)
                .and_then(|v| v.as_i64().or_else(|| v.as_str()?.parse().ok()))
        })
    };
    json!({"credits":count(&["/balance","/credits","/credit_balance","/remaining_credits","/credits/remaining","/available_credits"]),
           "downloads":count(&["/downloads","/remaining_downloads","/downloads_remaining","/downloads/left","/downloads/remaining_downloads","/download_quota/remaining","/downloads/remaining","/download_limit/remaining"])})
}

#[tauri::command]
pub async fn meshy_balance(app: tauri::AppHandle, login: bool) -> Result<Value, String> {
    auth::restore(&app).await?;
    let mut m = Meshy::connect(login.then_some(&app)).await?;
    let account = m.call("get_account", json!({})).await?;
    let mut result = allowance(&m.call("get_balance", json!({})).await?);
    if let Some(plan) = field(&account, &["plan", "plan_name", "subscription_plan"]) {
        result["plan"] = json!(plan)
    }
    Ok(result)
}

fn valid_request_id(id: &str) -> bool {
    id.len() == 36
        && id.bytes().enumerate().all(|(index, byte)| {
            if matches!(index, 8 | 13 | 18 | 23) {
                byte == b'-'
            } else {
                byte.is_ascii_hexdigit()
            }
        })
}

fn generation_arguments(
    schema: &Value,
    request_id: &str,
    upload_id: &str,
) -> Result<Value, String> {
    // Optional model, resolution and remeshing settings can be mutually exclusive
    // even when every field appears in tools/list. Use Meshy's compatible defaults.
    let mut inputs = json!({
        "request_id": request_id, "image_upload_id": upload_id, "should_texture": true
    });
    if let Some(required) = schema["required"].as_array() {
        for key in [
            "ai_model",
            "texture_model",
            "texture_resolution",
            "geometry_resolution",
            "image_enhancement",
            "should_remesh",
            "target_polycount",
            "origin_at",
        ] {
            if required.iter().any(|field| field == key) {
                inputs[key] = schema["properties"][key]["default"].clone();
            }
        }
    }
    arguments(schema, inputs)
}

fn upload_arguments(schema: &Value, size: usize) -> Result<Value, String> {
    // The signed PUT must match the decoded PNG, including its exact byte count.
    arguments(
        schema,
        json!({
            "purpose": "image", "format": "png",
            "size_bytes": size, "file_size_bytes": size, "file_size": size, "size": size,
            "filename": "asset.png", "file_name": "asset.png", "content_type": "image/png",
            "mime_type": "image/png", "extension": "png"
        }),
    )
}

fn upload_request(upload: &Value, size: usize) -> Result<reqwest::RequestBuilder, String> {
    let put = field(
        upload,
        &["upload_url", "put_url", "presigned_url", "signed_url"],
    )
    .ok_or("Missing Meshy upload link.")?;
    // Use a separate client without MCP credentials and preserve the signed storage headers.
    let url = file_url(put)?;
    let mut request = client()?.put(url.clone());
    let headers = upload
        .get("upload_headers")
        .filter(|v| !v.is_null())
        .or_else(|| upload.get("headers"))
        .filter(|v| !v.is_null());
    let mut supplied = reqwest::header::HeaderMap::new();
    if let Some(headers) = headers {
        for (raw_name, raw_value) in headers.as_object().ok_or("Invalid Meshy upload headers.")? {
            let name = reqwest::header::HeaderName::from_bytes(raw_name.trim().as_bytes())
                .map_err(|_| "Invalid Meshy header name.")?;
            let value = raw_value.as_str().map(str::trim);
            // reqwest sets both from the URL and actual body. Never duplicate or override them.
            match name.as_str() {
                "host" => {
                    let host = value.unwrap_or_default().trim_end_matches(":443");
                    if !host.eq_ignore_ascii_case(url.host_str().unwrap_or_default()) {
                        return Err("Meshy's upload host does not match the signed link.".into());
                    }
                    continue;
                }
                "content-length" => {
                    let length = raw_value.as_u64().or_else(|| value?.parse().ok());
                    if length != Some(size as u64) {
                        return Err("Meshy's signed upload size does not match the crop.".into());
                    }
                    continue;
                }
                "connection" | "keep-alive" | "user-agent" | "expect" => continue,
                "authorization"
                    if value.is_some_and(|v| {
                        [
                            "AWS4-HMAC-SHA256 ",
                            "GOOG4-RSA-SHA256 ",
                            "OSS4-HMAC-SHA256 ",
                            "OSS ",
                        ]
                        .iter()
                        .any(|scheme| v.starts_with(scheme))
                    }) =>
                {
                    ()
                }
                "authorization"
                | "cookie"
                | "cookie2"
                | "transfer-encoding"
                | "trailer"
                | "te"
                | "upgrade"
                | "forwarded"
                | "via"
                | "origin"
                | "referer"
                | "x-http-method-override"
                | "x-method-override"
                | "x-original-url"
                | "x-rewrite-url" => {
                    return Err(
                        "Meshy returned unsafe upload instructions. No image was sent.".into(),
                    );
                }
                key if key.starts_with("proxy-")
                    || key.starts_with("x-forwarded-")
                    || key.starts_with("sec-") =>
                {
                    return Err(
                        "Meshy returned unsafe upload instructions. No image was sent.".into(),
                    );
                }
                _ => (),
            }
            // Storage providers sign their own metadata. Preserve it byte-for-byte
            // instead of limiting uploads to a fixed set of vendor prefixes.
            let mut header = reqwest::header::HeaderValue::from_str(
                value.ok_or("Invalid Meshy upload header value.")?,
            )
            .map_err(|_| "Invalid Meshy upload header value.")?;
            header.set_sensitive(true);
            if supplied.insert(name, header).is_some() {
                return Err("Duplicate Meshy upload header.".into());
            }
        }
    }
    if headers.is_none() {
        request = request.header("Content-Type", "image/png");
    }
    request = request.headers(supplied);
    Ok(request)
}

#[tauri::command]
pub async fn meshy_upload(image: String) -> Result<String, String> {
    if image.len() > 28_000_000 {
        return Err("Invalid Meshy request.".into());
    }
    let bytes = STANDARD
        .decode(
            image
                .strip_prefix("data:image/png;base64,")
                .ok_or("Expected PNG.")?,
        )
        .map_err(|_| "Invalid crop.")?;
    if !bytes.starts_with(b"\x89PNG\r\n\x1a\n") || bytes.len() > 20_000_000 {
        return Err("Supply a PNG under 20 MB.".into());
    }
    let mut m = Meshy::connect(None).await?;
    let tools = m.schemas().await?;
    let schema = &tools["image_to_3d"];
    if schema["properties"].get("request_id").is_none()
        || schema["properties"].get("image_upload_id").is_none()
    {
        return Err("Meshy does not support this image upload workflow.".into());
    }
    let args = upload_arguments(&tools["create_upload"], bytes.len())?;
    let upload = m.call("create_upload", args).await?;
    let upload_id = field(&upload, &["upload_id", "id"]).ok_or("Missing Meshy upload ID.")?;
    let request = upload_request(&upload, bytes.len())?;
    let response = request
        .body(bytes)
        .send()
        .await
        .map_err(|_| "Meshy upload interrupted.")?;
    if !response.status().is_success() {
        return Err("Meshy did not accept the cropped image.".into());
    }
    Ok(upload_id.to_owned())
}

fn download_arguments(
    schema: &Value,
    task_id: &str,
    task_type: Option<&str>,
) -> Result<Value, String> {
    arguments(
        schema,
        json!({
            "task_id": task_id, "model_id": task_id, "task_type": task_type.unwrap_or("image_to_3d"),
            "format":"glb", "file_format":"glb", "target_format":"glb"
        }),
    )
}

fn progress_arguments(task_id: &str, task_type: Option<&str>) -> Value {
    let mut args = json!({"task_id":task_id,"wait_seconds":20});
    if let Some(kind) = task_type {
        args["task_type"] = json!(kind);
    }
    args
}

// Check the follow-up tools before starting a billable task. Some schemas require
// a task type alongside the ID, while others accept the ID alone.
fn generation_request(
    schemas: &Value,
    request_id: &str,
    upload_id: &str,
) -> Result<(Value, Option<String>), String> {
    let args = generation_arguments(&schemas["image_to_3d"], request_id, upload_id)?;
    if args.get("request_id").is_none() || args.get("image_upload_id").is_none() {
        return Err("Meshy image generation is unavailable.".into());
    }
    let progress = arguments(
        &schemas["get_task"],
        progress_arguments(request_id, Some("image_to_3d")),
    )?;
    download_arguments(&schemas["download_model"], request_id, None)?;
    Ok((args, progress["task_type"].as_str().map(str::to_owned)))
}

#[tauri::command]
pub async fn meshy_generate(request_id: String, upload_id: String) -> Result<Value, String> {
    if !valid_request_id(&request_id) || upload_id.is_empty() || upload_id.len() > 512 {
        return Err("Invalid Meshy request.".into());
    }
    let mut m = Meshy::connect(None).await?;
    let schemas = m.schemas().await?;
    let (args, kind) = generation_request(&schemas, &request_id, &upload_id)?;
    let task = m.call("image_to_3d", args).await?;
    let task_id = field(&task, &["task_id", "id", "result"])
        .ok_or("Meshy did not return a task ID. Retry to resume.")?;
    let task_type = kind
        .as_deref()
        .map(|fallback| task["task_type"].as_str().unwrap_or(fallback));
    Ok(json!({"taskId":task_id,"taskType":task_type}))
}

#[tauri::command]
pub async fn meshy_progress(task_id: String, task_type: Option<String>) -> Result<Value, String> {
    let mut m = Meshy::connect(None).await?;
    let task = m
        .call(
            "get_task",
            progress_arguments(&task_id, task_type.as_deref()),
        )
        .await?;
    let data = task.get("task").unwrap_or(&task);
    Ok(
        json!({"status":data["status"].as_str().ok_or("Missing Meshy task status.")?,"progress":data["progress"].as_f64().unwrap_or_default()}),
    )
}

fn check_model(bytes: &[u8]) -> Result<(), String> {
    if bytes.len() < 20
        || bytes.len() > MAX_MODEL
        || &bytes[..8] != b"glTF\x02\0\0\0"
        || u32::from_le_bytes(bytes[8..12].try_into().unwrap()) as usize != bytes.len()
        || &bytes[16..20] != b"JSON"
    {
        return Err("Invalid or oversized GLB model.".into());
    }
    let len = u32::from_le_bytes(bytes[12..16].try_into().unwrap()) as usize;
    let data: Value = serde_json::from_slice(bytes.get(20..20 + len).ok_or("Truncated model.")?)
        .map_err(|_| "Unreadable GLB.")?;
    for name in ["buffers", "images"] {
        if data[name]
            .as_array()
            .is_some_and(|list| list.iter().any(|v| v.get("uri").is_some()))
        {
            return Err("Model must contain all geometry and textures.".into());
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn meshy_download(
    state: WindowState<Workspace>,
    workspace: String,
    task_id: String,
    task_type: Option<String>,
) -> Result<String, String> {
    state.with_root(&workspace, |_| Ok(()))?;
    let mut m = Meshy::connect(None).await?;
    let schemas = m.schemas().await?;
    let args = download_arguments(&schemas["download_model"], &task_id, task_type.as_deref())?;
    let link = m.call("download_model", args).await?;
    let url = field(&link, &["download_url", "url", "glb", "file_url"])
        .or_else(|| link["model_urls"]["glb"].as_str())
        .ok_or("Missing Meshy download link.")?;
    let mut response = client()?
        .get(file_url(url)?)
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|_| "Meshy download failed.")?;
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "Download interrupted.")?
    {
        if bytes.len() + chunk.len() > MAX_MODEL {
            return Err("Meshy model exceeds 64 MB.".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    check_model(&bytes)?;
    let id = crate::designs::hash(&bytes);
    state.with_root(&workspace, |_| {
        let dir = crate::designs::directory(&workspace)?;
        let mut file = tempfile::NamedTempFile::new_in(&dir).map_err(|e| e.to_string())?;
        file.write_all(&bytes).map_err(|e| e.to_string())?;
        file.persist(dir.join(format!("{id}.glb")))
            .map_err(|e| e.to_string())?;
        Ok(id)
    })
}

#[tauri::command]
pub async fn design_model_read(
    state: WindowState<Workspace>,
    workspace: String,
    id: String,
) -> Result<tauri::ipc::Response, String> {
    if id.len() != 64 || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("Invalid model reference.".into());
    }
    state.with_root(&workspace, |_| {
        let path = crate::designs::directory(&workspace)?.join(format!("{id}.glb"));
        let meta = fs::symlink_metadata(&path).map_err(|_| "Model file is missing.")?;
        if !meta.is_file() || meta.len() > MAX_MODEL as u64 {
            return Err("Invalid model file.".into());
        }
        let bytes = fs::read(path).map_err(|_| "Could not read model.")?;
        if crate::designs::hash(&bytes) != id {
            return Err("Model file changed.".into());
        }
        check_model(&bytes)?;
        Ok(tauri::ipc::Response::new(bytes))
    })
}
