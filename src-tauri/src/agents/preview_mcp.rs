// Codex persists dynamic tools at thread creation. For an older rollout, use
// a session-local MCP override on resume without rewriting provider history.
// Reuse Build's stdio proxy, with a separate, short-lived endpoint that can
// only call the tools of that chat which the thread is missing.
use super::*;
use tokio::{
    io::AsyncReadExt,
    net::{TcpListener, TcpStream},
};

pub(super) struct Bridge {
    _directory: tempfile::TempDir,
    task: tokio::task::JoinHandle<()>,
    pub replies: HashMap<String, oneshot::Sender<Value>>,
}

impl Drop for Bridge {
    fn drop(&mut self) {
        self.task.abort();
    }
}

impl Bridge {
    pub fn start(client: &Arc<Client>, tools: Vec<Value>) -> Result<(Self, Value), String> {
        let directory = tempfile::tempdir().map_err(|e| e.to_string())?;
        let mut server = json!({
            "command":std::env::current_exe().map_err(|e|e.to_string())?,
            "args":["--build-agent-proxy",directory.path()],
            "enabled":true,"defer_loading":false,"tool_timeout_sec":120
        });
        if client.profile().is_assistant() {
            // These chats never ask for approval, and Codex would refuse the tools
            // instead. Build checks every call itself, as for its other tools.
            server["default_tools_approval_mode"] = json!("approve");
        }
        let config = json!({"mcp_servers.oneminute_preview":server});
        let (listener, token) = crate::agent_worker::proxy_endpoint(directory.path())?;
        listener.set_nonblocking(true).map_err(|e| e.to_string())?;
        let listener = TcpListener::from_std(listener).map_err(|e| e.to_string())?;
        let client = Arc::downgrade(client);
        let tools: Arc<[Value]> = tools.into();
        let task = tokio::spawn(async move {
            let mut connections = tokio::task::JoinSet::new();
            loop {
                tokio::select! {
                    incoming = listener.accept() => {
                        let Ok((socket, _)) = incoming else { break };
                        if connections.len() < 4 {
                            connections.spawn(serve(socket, token.clone(), client.clone(), Arc::clone(&tools)));
                        }
                    }
                    _ = connections.join_next(), if !connections.is_empty() => {}
                }
            }
        });
        Ok((
            Self {
                _directory: directory,
                task,
                replies: HashMap::new(),
            },
            config,
        ))
    }
}

async fn frame(reader: &mut BufReader<TcpStream>) -> Option<Value> {
    let mut line = String::new();
    reader.take(65536).read_line(&mut line).await.ok()?;
    if !line.ends_with('\n') {
        return None;
    }
    serde_json::from_str(&line).ok()
}

async fn serve(socket: TcpStream, token: String, client: Weak<Client>, tools: Arc<[Value]>) {
    let mut reader = BufReader::new(socket);
    let Ok(Some(hello)) = timeout(Duration::from_secs(3), frame(&mut reader)).await else {
        return;
    };
    if hello["token"] != token {
        return;
    }
    while let Some(request) = frame(&mut reader).await {
        let Some(id) = request.get("id") else {
            continue;
        };
        let params = &request["params"];
        let mut reply = json!({"jsonrpc":"2.0","id":id});
        match request["method"].as_str() {
            Some("initialize") => {
                reply["result"] = json!({
                    "protocolVersion":params["protocolVersion"],"capabilities":{"tools":{}},
                    "serverInfo":{"name":"oneminute_preview","version":env!("CARGO_PKG_VERSION")}
                })
            }
            Some("ping") => reply["result"] = json!({}),
            Some("tools/list") => {
                reply["result"] = json!({"tools":*tools})
            }
            Some("tools/call") if tools.iter().any(|tool| tool["name"] == params["name"]) => {
                let name = params["name"].as_str().unwrap_or_default();
                reply["result"] = match call(&client, name, params["arguments"].clone()).await {
                    Some(response) => content(response),
                    None => {
                        json!({"isError":true,"content":[{"type":"text","text":"This tool is unavailable for this turn."}]})
                    }
                };
            }
            _ => reply["error"] = json!({"code":-32601,"message":"Unsupported preview request"}),
        }
        if reader
            .get_mut()
            .write_all(format!("{reply}\n").as_bytes())
            .await
            .is_err()
        {
            break;
        }
    }
}

async fn call(owner: &Weak<Client>, tool: &str, arguments: Value) -> Option<Value> {
    let (send, receive) = oneshot::channel();
    let id = {
        let client = owner.upgrade()?;
        if !client.allows_tool(tool) {
            return None;
        }
        let thread = client.threads.lock().ok()?.iter().next()?.clone();
        let id = format!("preview-{}", client.sequence.fetch_add(1, Ordering::SeqCst));
        let mut slot = client.preview_mcp.lock().ok()?;
        let bridge = slot.as_mut()?;
        bridge.replies.insert(id.clone(), send);
        if client
            .events
            .send(json!({"id":id,"method":"item/tool/call","params":{
                "tool":tool,"threadId":thread,"arguments":arguments
            }}))
            .is_err()
        {
            bridge.replies.remove(&id);
            return None;
        }
        id
    };
    let result = timeout(Duration::from_secs(115), receive).await;
    owner
        .upgrade()?
        .preview_mcp
        .lock()
        .ok()?
        .as_mut()?
        .replies
        .remove(&id);
    result.ok()?.ok()
}

fn content(response: Value) -> Value {
    let items: Vec<_> = response["contentItems"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|item| match item["type"].as_str()? {
            "inputText" => Some(json!({"type":"text","text":item["text"]})),
            "inputImage" => Some(json!({"type":"image","mimeType":"image/png",
                "data":item["imageUrl"].as_str()?.strip_prefix("data:image/png;base64,")?})),
            _ => None,
        })
        .collect();
    json!({"isError":response["success"] != true,"content":items})
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_preview_images_and_errors_to_mcp() {
        let image = content(json!({"success":true,"contentItems":[
            {"type":"inputImage","imageUrl":"data:image/png;base64,AAAA"}
        ]}));
        assert_eq!(
            image,
            json!({"isError":false,"content":[{"type":"image","mimeType":"image/png","data":"AAAA"}]})
        );
        let error = content(json!({"success":false,"contentItems":[
            {"type":"inputText","text":"Preview closed."}
        ]}));
        assert_eq!(error["isError"], true);
        assert_eq!(error["content"][0]["text"], "Preview closed.");
    }

    #[tokio::test(flavor = "current_thread")]
    async fn proxy_requires_the_session_token_and_a_live_client() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        for token in ["other", "correct"] {
            let mut proxy = TcpStream::connect(listener.local_addr().unwrap())
                .await
                .unwrap();
            let (socket, _) = listener.accept().await.unwrap();
            let tools = coding_tools::missing(&json!({}), true);
            let task = tokio::spawn(serve(socket, "correct".into(), Weak::new(), tools.clone().into()));
            for message in [
                json!({"token":token}),
                json!({"id":1,"method":"tools/list"}),
                json!({"id":2,"method":"tools/call","params":{"name":"build_browser","arguments":{"action":"snapshot"}}}),
            ] {
                proxy
                    .write_all(format!("{message}\n").as_bytes())
                    .await
                    .unwrap();
            }
            let mut reader = BufReader::new(proxy);
            if token == "correct" {
                let response = frame(&mut reader).await.unwrap();
                assert_eq!(response["result"]["tools"], json!(tools));
                assert_eq!(frame(&mut reader).await.unwrap()["result"]["isError"], true);
            } else {
                assert!(frame(&mut reader).await.is_none());
            }
            drop(reader);
            task.await.unwrap();
        }
    }
}
