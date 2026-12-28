//! Disk boards contain relative image references. Only the UI response is hydrated.
use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::Value;
use std::{fs, io::Write, path::Path};

const MAX_IMAGE_BYTES: usize = 25 * 1024 * 1024;

fn extension(mime: &str) -> Result<&'static str, String> {
    match mime {
        "image/png" => Ok("png"),
        "image/jpeg" | "image/jpg" => Ok("jpg"),
        "image/gif" => Ok("gif"),
        "image/webp" => Ok("webp"),
        "image/svg+xml" => Ok("svg"),
        "image/avif" => Ok("avif"),
        _ => Err(format!("Unsupported research image type: {mime}")),
    }
}

fn decode(uri: &str) -> Result<(Vec<u8>, &'static str), String> {
    let (header, data) = uri.split_once(',').ok_or("Invalid image data URL")?;
    let mime = header
        .trim_start_matches("data:")
        .split(';')
        .next()
        .unwrap_or("");
    let ext = extension(mime)?;
    if data.len() > MAX_IMAGE_BYTES * 4 {
        return Err("Research image exceeds 25 MB".into());
    }
    let bytes = if header.split(';').any(|part| part == "base64") {
        STANDARD
            .decode(data)
            .map_err(|_| "Invalid Base64 research image")?
    } else {
        // SVG data URLs may use percent encoding instead of Base64.
        let mut bytes = Vec::new();
        let mut input = data.as_bytes().iter().copied();
        while let Some(byte) = input.next() {
            if byte == b'%' {
                let a = input.next().and_then(|b| (b as char).to_digit(16));
                let b = input.next().and_then(|b| (b as char).to_digit(16));
                bytes.push(
                    ((a.ok_or("Invalid image URL encoding")? << 4)
                        | b.ok_or("Invalid image URL encoding")?) as u8,
                );
            } else {
                bytes.push(byte);
            }
        }
        bytes
    };
    if bytes.is_empty() || bytes.len() > MAX_IMAGE_BYTES {
        return Err("Research image is empty or exceeds 25 MB".into());
    }
    Ok((bytes, ext))
}

fn store(dir: &Path, uri: &str) -> Result<String, String> {
    let (bytes, ext) = decode(uri)?;
    let images = super::safe_directory(dir, "images")?;
    let name = format!("{}.{}", super::hash(&bytes), ext);
    let path = images.join(&name);
    match fs::symlink_metadata(&path) {
        Ok(meta) => {
            if !meta.is_file() || fs::read(&path).map_err(|e| e.to_string())? != bytes {
                return Err("Research image asset is invalid or has changed".into());
            }
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            let mut file = tempfile::NamedTempFile::new_in(&images).map_err(|e| e.to_string())?;
            file.write_all(&bytes).map_err(|e| e.to_string())?;
            file.as_file().sync_all().map_err(|e| e.to_string())?;
            file.persist_noclobber(&path).map_err(|e| e.to_string())?;
        }
        Err(error) => return Err(error.to_string()),
    }
    Ok(format!("images/{name}"))
}

fn load(dir: &Path, reference: &str) -> Result<String, String> {
    let name = reference
        .strip_prefix("images/")
        .ok_or("Invalid research image reference")?;
    let (hash, ext) = name
        .split_once('.')
        .ok_or("Invalid research image filename")?;
    if hash.len() != 64 || !hash.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("Invalid research image hash".into());
    }
    let mime = match ext {
        "png" => "image/png",
        "jpg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "avif" => "image/avif",
        _ => return Err("Invalid research image extension".into()),
    };
    let images = super::safe_directory(dir, "images")?;
    let path = images.join(name);
    let meta = fs::symlink_metadata(&path)
        .map_err(|e| format!("Could not read research asset {reference}: {e}"))?;
    if !meta.is_file() || meta.len() > MAX_IMAGE_BYTES as u64 {
        return Err("Invalid research image asset".into());
    }
    let bytes = fs::read(&path).map_err(|e| e.to_string())?;
    if super::hash(&bytes) != hash {
        return Err(format!("Research image asset has changed: {reference}"));
    }
    Ok(format!("data:{mime};base64,{}", STANDARD.encode(bytes)))
}

fn image_fields(
    value: &mut Value,
    action: &mut impl FnMut(&mut String) -> Result<(), String>,
) -> Result<(), String> {
    match value {
        Value::Array(items) => {
            for item in items {
                image_fields(item, action)?;
            }
        }
        Value::Object(fields) => {
            for (key, value) in fields {
                if matches!(key.as_str(), "src" | "dataURL" | "image") {
                    if let Value::String(source) = value {
                        action(source)?;
                        continue;
                    }
                }
                image_fields(value, action)?;
            }
        }
        _ => {}
    }
    Ok(())
}

pub(super) fn externalize(dir: &Path, board: &mut Value) -> Result<bool, String> {
    let mut changed = false;
    image_fields(board, &mut |source| {
        if source.starts_with("data:image/") {
            *source = store(dir, source)?;
            changed = true;
        }
        Ok(())
    })?;
    Ok(changed)
}

pub(super) fn hydrate(dir: &Path, board: &mut Value) -> Result<(), String> {
    image_fields(board, &mut |source| {
        if source.starts_with("images/") {
            *source = load(dir, source)?;
        }
        Ok(())
    })
}
