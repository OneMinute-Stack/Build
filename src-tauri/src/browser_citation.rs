//! Citation matching runs in the website without exposing IDE IPC to that view.
use serde::{Deserialize, Serialize};
use std::{collections::HashMap, sync::Mutex};
use tauri::{Emitter, Manager, Webview};

#[derive(Clone, Deserialize, Serialize)]
pub struct Citation {
    pub id: String,
    pub url: String,
    pub passage: Option<String>,
}
#[derive(Clone)]
struct Pending {
    citation: Citation,
    revision: u64,
}
#[derive(Default)]
pub struct Citations(Mutex<HashMap<String, Pending>>);
impl Citations {
    pub fn set(&self, label: &str, citation: Option<Citation>) -> Result<(), String> {
        let mut entries = self.0.lock().map_err(|_| "Citation state unavailable")?;
        entries.remove(label);
        if let Some(citation) = citation {
            // Older citations open normally without attempting a highlight.
            if citation
                .passage
                .as_deref()
                .is_none_or(|text| text.trim().is_empty())
            {
                return Ok(());
            }
            if citation.id.is_empty()
                || citation.id.len() > 128
                || citation
                    .passage
                    .as_ref()
                    .is_some_and(|value| value.chars().count() > 1000)
            {
                return Err("Invalid citation passage".into());
            }
            entries.insert(
                label.into(),
                Pending {
                    citation,
                    revision: 0,
                },
            );
        }
        Ok(())
    }
    pub fn begin(&self, label: &str) {
        if let Some(pending) = self.0.lock().unwrap().get_mut(label) {
            pending.revision += 1;
        }
    }
    fn current(&self, label: &str, pending: &Pending) -> bool {
        self.0.lock().unwrap().get(label).is_some_and(|entry| {
            entry.citation.id == pending.citation.id && entry.revision == pending.revision
        })
    }
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Notice {
    id: String,
    request_id: String,
    message: String,
}
fn notify(view: &Webview, id: &str, pending: &Pending, status: &str) {
    let state = view.state::<Citations>();
    {
        let mut entries = state.0.lock().unwrap();
        if !entries.get(view.label()).is_some_and(|entry| {
            entry.citation.id == pending.citation.id && entry.revision == pending.revision
        }) {
            return;
        }
        entries.remove(view.label());
    }
    let Some((owner, tab)) = id.split_once("--") else {
        return;
    };
    let message = match status {
        "matched" => "",
        "ambiguous" => {
            "The supporting passage appears more than once. Opened the original page without highlighting."
        }
        _ => {
            "Could not locate the exact supporting passage. Opened the original page without highlighting."
        }
    };
    let _ = view.app_handle().emit_to(
        tauri::EventTarget::webview(owner),
        "browser-citation",
        Notice {
            id: tab.into(),
            request_id: pending.citation.id.clone(),
            message: message.into(),
        },
    );
}
pub fn deadline(view: Webview, id: String) {
    let request = view
        .state::<Citations>()
        .0
        .lock()
        .unwrap()
        .get(view.label())
        .map(|entry| entry.citation.id.clone());
    let Some(request) = request else {
        return;
    };
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(20)).await;
        let pending = view
            .state::<Citations>()
            .0
            .lock()
            .unwrap()
            .get(view.label())
            .cloned();
        if let Some(pending) = pending.filter(|pending| pending.citation.id == request) {
            notify(&view, &id, &pending, "unsupported");
        }
    });
}
pub fn finish(view: Webview, id: String) {
    let pending = view
        .state::<Citations>()
        .0
        .lock()
        .unwrap()
        .get(view.label())
        .cloned();
    let Some(pending) = pending else {
        return;
    };
    tauri::async_runtime::spawn(async move {
        let script = format!(
            "{}({})",
            include_str!("browser_citation.js"),
            serde_json::to_string(&pending.citation).unwrap()
        );
        for attempt in 0..8 {
            if !view.state::<Citations>().current(view.label(), &pending) {
                return;
            }
            let (send, receive) = tokio::sync::oneshot::channel();
            let send = Mutex::new(Some(send));
            if view
                .eval_with_callback(&script, move |value| {
                    if let Some(send) = send.lock().unwrap().take() {
                        let _ = send.send(value);
                    }
                })
                .is_err()
            {
                break;
            }
            let result = tokio::time::timeout(std::time::Duration::from_secs(1), receive).await;
            if !view.state::<Citations>().current(view.label(), &pending) {
                return;
            }
            if let Ok(Ok(value)) = result {
                let value: serde_json::Value = serde_json::from_str(&value).unwrap_or_default();
                let status = value["status"].as_str().unwrap_or("unsupported");
                if status != "missing" || attempt == 7 {
                    notify(&view, &id, &pending, status);
                    return;
                }
            } else {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(500)).await;
        }
        notify(&view, &id, &pending, "unsupported");
    });
}
