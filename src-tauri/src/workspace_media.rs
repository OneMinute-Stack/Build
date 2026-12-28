//! One short-lived, loopback-only media source per editor window. A webview
//! protocol response buffers its entire body, including videos without Range.
//! Stream a single already-open workspace file instead, with no path in the URL.
use crate::{
    window_state::WindowState,
    workspace::{Workspace, relative},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use std::{
    collections::HashMap,
    io::{self, SeekFrom},
    path::Path,
    sync::{Arc, LazyLock},
    time::Duration,
};
use tokio::{
    fs::File,
    io::{AsyncBufReadExt, AsyncReadExt, AsyncSeekExt, AsyncWriteExt, BufReader},
    net::{TcpListener, TcpStream},
    sync::Mutex,
    task::JoinSet,
    time::timeout,
};

pub(super) struct Preview {
    pub(super) url: String,
    task: tauri::async_runtime::JoinHandle<()>,
}

impl Drop for Preview {
    fn drop(&mut self) {
        // Dropping the listener task also cancels all its in-flight reads.
        self.task.abort();
    }
}

pub(super) fn media_type(path: &Path) -> Option<&'static str> {
    static TYPES: LazyLock<HashMap<&str, &str>> = LazyLock::new(|| {
        serde_json::from_str(include_str!("../../src/services/workspaceMedia.json"))
            .expect("Invalid workspace media types")
    });
    let extension = path.extension()?.to_str()?.to_ascii_lowercase();
    TYPES.get(extension.as_str()).copied()
}

struct Source {
    route: String,
    mime: &'static str,
    len: u64,
    file: Mutex<File>,
}

fn open(state: &Workspace, workspace: &str, path: &Path) -> Result<String, String> {
    let mime = media_type(path).ok_or("Unsupported media type.")?;
    state.with_root(workspace, |root| {
        if !root
            .symlink_metadata(path)
            .map_err(|e| e.to_string())?
            .is_file()
        {
            return Err("Select a regular media file.".into());
        }
        let file = root.open(path).map_err(|e| e.to_string())?;
        let meta = file.metadata().map_err(|e| e.to_string())?;
        if !meta.is_file() || meta.len() == 0 {
            return Err("This media file is empty or unavailable.".into());
        }
        let mut token = [0; 32];
        getrandom::fill(&mut token).map_err(|e| e.to_string())?;
        let route = format!("/{}", URL_SAFE_NO_PAD.encode(token));
        let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).map_err(|e| e.to_string())?;
        listener.set_nonblocking(true).map_err(|e| e.to_string())?;
        let url = format!(
            "http://{}{route}",
            listener.local_addr().map_err(|e| e.to_string())?
        );
        let source = Arc::new(Source {
            route,
            mime,
            len: meta.len(),
            file: Mutex::new(File::from_std(file.into_std())),
        });
        let task = tauri::async_runtime::spawn(async move {
            let Ok(listener) = TcpListener::from_std(listener) else {
                return;
            };
            let mut requests = JoinSet::new();
            loop {
                tokio::select! {
                    connection = listener.accept(), if requests.len() < 8 => {
                        let Ok((socket, _)) = connection else { break };
                        let source = source.clone();
                        requests.spawn(async move { let _ = source.serve(socket).await; });
                    }
                    _ = requests.join_next(), if !requests.is_empty() => {}
                }
            }
        });
        *state.media.lock().map_err(|e| e.to_string())? = Some(Preview {
            url: url.clone(),
            task,
        });
        Ok(url)
    })
}

#[tauri::command]
pub fn workspace_open_media(
    state: WindowState<Workspace>,
    workspace: String,
    path: String,
) -> Result<String, String> {
    open(&state, &workspace, relative(&path, false)?)
}

#[tauri::command]
pub fn workspace_close_media(state: WindowState<Workspace>, url: String) {
    state.close_media(Some(&url));
}

// Inclusive bounds for the single byte ranges issued by native media players.
fn byte_range(value: &str, len: u64) -> Option<(u64, u64)> {
    let (start, end) = value.strip_prefix("bytes=")?.split_once('-')?;
    let last = len.checked_sub(1)?;
    if start.is_empty() {
        let suffix = end.parse::<u64>().ok()?;
        return (suffix > 0).then_some((len.saturating_sub(suffix), last));
    }
    let start = start.parse::<u64>().ok()?;
    let end = if end.is_empty() {
        last
    } else {
        end.parse::<u64>().ok()?.min(last)
    };
    (start <= end).then_some((start, end))
}

impl Source {
    async fn serve(&self, mut socket: TcpStream) -> io::Result<()> {
        let mut reader = BufReader::new((&mut socket).take(16 * 1024));
        let mut line = String::new();
        let mut range = None;
        let head = timeout(Duration::from_secs(5), async {
            reader.read_line(&mut line).await?;
            let mut request = line.split_whitespace();
            let method = request.next();
            if !matches!(method, Some("HEAD" | "GET")) || request.next() != Some(&self.route) {
                return Ok(None);
            }
            let head = method == Some("HEAD");
            loop {
                line.clear();
                if reader.read_line(&mut line).await? == 0 {
                    return Ok(None);
                }
                if line == "\r\n" {
                    return Ok::<_, io::Error>(Some(head));
                }
                if let Some((name, value)) = line.split_once(':') {
                    if name.eq_ignore_ascii_case("range") {
                        range = Some(value.trim().to_owned());
                    }
                }
            }
        })
        .await??;
        let Some(head) = head else {
            return socket
                .write_all(
                    b"HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n",
                )
                .await;
        };
        let len = self.len;
        let (status, start, count) = if let Some(range) = range {
            let Some((start, end)) = byte_range(&range, len) else {
                return socket.write_all(format!("HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */{len}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").as_bytes()).await;
            };
            (
                format!("206 Partial Content\r\nContent-Range: bytes {start}-{end}/{len}"),
                start,
                end + 1 - start,
            )
        } else {
            ("200 OK".into(), 0, len)
        };
        let headers = format!(
            "HTTP/1.1 {status}\r\n\
             Content-Type: {}\r\n\
             Content-Length: {count}\r\n\
             Accept-Ranges: bytes\r\n\
             Cache-Control: no-store\r\n\
             X-Content-Type-Options: nosniff\r\n\
             Content-Security-Policy: sandbox; default-src 'none'; style-src 'unsafe-inline'\r\n\
             Connection: close\r\n\r\n",
            self.mime
        );
        socket.write_all(headers.as_bytes()).await?;
        if head {
            return Ok(());
        }

        // Never hold the file lock while the player buffers or seeks elsewhere.
        let mut buffer = vec![0; 128 * 1024];
        let mut offset = start;
        while offset < start + count {
            let size = (start + count - offset).min(buffer.len() as u64) as usize;
            let read = {
                let mut file = self.file.lock().await;
                file.seek(SeekFrom::Start(offset)).await?;
                file.read(&mut buffer[..size]).await?
            };
            if read == 0 {
                break;
            }
            socket.write_all(&buffer[..read]).await?;
            offset += read as u64;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Seek, Write};

    #[test]
    fn previews_large_files_and_seeks_without_loading_them_into_editor_documents() {
        let dir = tempfile::tempdir().unwrap();
        let project = dir.path().to_str().unwrap();
        let state = Workspace::default();
        state.select(project).unwrap();
        let path = Path::new("large movie #1.MP4");
        let mut movie = std::fs::File::create(dir.path().join(path)).unwrap();
        let len: u64 = 32 * 1024 * 1024;
        movie.write_all(b"head").unwrap();
        movie.seek(SeekFrom::Start(len - 4)).unwrap();
        movie.write_all(b"tail").unwrap();
        drop(movie);
        let picture = Path::new("large.bmp");
        std::fs::File::create(dir.path().join(picture))
            .unwrap()
            .set_len(len)
            .unwrap();

        tauri::async_runtime::block_on(async {
            let client = reqwest::Client::builder()
                .no_proxy()
                .timeout(Duration::from_secs(5))
                .build()
                .unwrap();
            let url = open(&state, project, path).unwrap();
            let response = client.head(&url).send().await.unwrap();
            assert_eq!(response.status(), 200);
            assert_eq!(response.headers()["content-length"], len.to_string());
            assert_eq!(response.headers()["content-type"], "video/mp4");
            assert_eq!(response.headers()["accept-ranges"], "bytes");
            let invalid = format!("{url}/bad");
            assert_eq!(client.get(invalid).send().await.unwrap().status(), 404);
            for (range, expected) in [
                ("0-1".to_owned(), "he"),
                ("-4".into(), "tail"),
                (format!("{}-", len - 4), "tail"),
            ] {
                let response = client
                    .get(&url)
                    .header("Range", format!("bytes={range}"))
                    .send()
                    .await
                    .unwrap();
                assert_eq!(response.status(), 206);
                assert_eq!(response.text().await.unwrap(), expected);
            }
            let response = client
                .get(&url)
                .header("Range", format!("bytes={len}-"))
                .send()
                .await
                .unwrap();
            assert_eq!(response.status(), 416);
            assert_eq!(
                response.headers()["content-range"],
                format!("bytes */{len}")
            );

            let next = open(&state, project, picture).unwrap();
            state.close_media(Some(&url));
            let response = client.get(&next).send().await.unwrap();
            assert_eq!(response.status(), 200);
            assert_eq!(response.headers()["content-type"], "image/bmp");
            assert_eq!(response.content_length(), Some(len));
            drop(response);
            state.close_media(Some(&next));
            assert!(state.media.lock().unwrap().is_none());
        });
    }

    #[test]
    fn media_source_only_serves_regular_media_in_the_selected_project() {
        let dir = tempfile::tempdir().unwrap();
        let project = dir.path().to_str().unwrap();
        let state = Workspace::default();
        state.select(project).unwrap();
        // TypeScript files share extensions with transport streams.
        for name in ["example.ts", "example.mts"] {
            assert!(media_type(Path::new(name)).is_none());
        }
        std::fs::create_dir(dir.path().join("folder.png")).unwrap();
        std::fs::write(dir.path().join("empty.mov"), []).unwrap();
        for file in ["folder.png", "empty.mov"] {
            assert!(open(&state, project, Path::new(file)).is_err());
        }
        assert!(relative("../outside.mp4", false).is_err());
        let path = Path::new("test.jpg");
        std::fs::write(dir.path().join(path), b"image").unwrap();
        assert!(open(&state, "other", path).is_err());
        open(&state, project, path).unwrap();
        let other = tempfile::tempdir().unwrap();
        state.select(other.path().to_str().unwrap()).unwrap();
        assert!(state.media.lock().unwrap().is_none());
    }
}
