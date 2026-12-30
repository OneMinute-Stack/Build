// Backend configuration is read by Rust only; provider keys stay on the server.
fn setting(name: &str, embedded: Option<&str>) -> Result<Option<String>, &'static str> {
    let configured = std::env::var(name)
        .ok()
        .or_else(|| embedded.map(str::to_owned));
    #[cfg(debug_assertions)]
    let configured = {
        let mut configured = configured;
        if configured.is_none() {
            let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                .parent()
                .ok_or("configuration")?;
            for filename in [".env.local", ".env"] {
                let values = match dotenvy::from_path_iter(root.join(filename)) {
                    Ok(values) => values,
                    Err(dotenvy::Error::Io(error))
                        if error.kind() == std::io::ErrorKind::NotFound =>
                    {
                        continue;
                    }
                    Err(_) => return Err("configuration"),
                };
                for value in values {
                    let (key, value) = value.map_err(|_| "configuration")?;
                    if key == name {
                        configured = Some(value);
                        break;
                    }
                }
                if configured.is_some() {
                    break;
                }
            }
        }
        configured
    };
    Ok(configured)
}

/// Never open a real installation or report queue for a development or test run.
/// Only reporting-specific E2E journeys exercise delivery, against their local stub.
pub fn reports_enabled() -> bool {
    if std::env::var_os("BUILD_DISABLE_REPORTS").is_some() {
        return false;
    }
    if cfg!(feature = "e2e") {
        return std::env::var("BUILD_E2E_REPORTS").as_deref() == Ok("1")
            && std::env::var_os("BUILD_E2E_DIR").is_some()
            && std::env::var_os("BUILD_BACKEND_URL").is_some()
            && url("/").is_ok_and(|url| url.scheme() == "http"
                && url.host_str() == Some("127.0.0.1") && url.port().is_some());
    }
    !cfg!(any(debug_assertions, test)) && !tauri::is_dev()
        && ["CI", "GITHUB_ACTIONS", "BUILD_E2E_RUN", "BUILD_E2E_DIR", "BUILD_E2E_TOKEN"]
            .iter().all(|key| std::env::var_os(key).is_none())
        && !matches!(std::env::var("NODE_ENV").as_deref(), Ok("development" | "test"))
}

pub fn url(endpoint: &str) -> Result<tauri::Url, &'static str> {
    let configured = setting("BUILD_BACKEND_URL", option_env!("BUILD_BACKEND_URL"))?;
    #[cfg(debug_assertions)]
    let configured = configured.or_else(|| Some("http://127.0.0.1:8788".into()));
    let mut url = tauri::Url::parse(configured.as_deref().ok_or("configuration")?.trim())
        .map_err(|_| "backend-url")?;
    let local_http = cfg!(debug_assertions)
        && url.scheme() == "http"
        && matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"));
    if (url.scheme() != "https" && !local_http)
        || url.host_str().is_none()
        || url.path() != "/"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err("backend-url");
    }
    url.set_path(&format!("{}{}", url.path().trim_end_matches('/'), endpoint));
    Ok(url)
}
