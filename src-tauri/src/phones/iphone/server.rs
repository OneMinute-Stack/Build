//! Loopback transport for the existing canvas. The token and port live for one session.
use super::{Result, control::Input, video::message};
use http_body_util::{BodyExt, Full, Limited, StreamBody, combinators::UnsyncBoxBody};
use hyper::{
    Request, Response,
    body::{Bytes, Frame, Incoming},
    server::conn::http1,
    service::service_fn,
};
use hyper_util::rt::TokioIo;
use serde_json::{Value, json};
use std::{convert::Infallible, sync::Arc, time::Duration};
use tokio::{
    net::TcpListener,
    sync::{Notify, broadcast, mpsc, watch},
    task::JoinSet,
    time::{Instant, sleep, timeout},
};
use uuid::Uuid;

pub struct Feed {
    host: String,
    origin: String,
    bearer: String,
    commands: mpsc::Sender<Input>,
    pub refresh: Notify,
    frames: broadcast::Sender<Bytes>,
    replay: std::sync::Mutex<Vec<Bytes>>,
    pub config: watch::Sender<Option<Value>>,
    pub angle: watch::Sender<i32>,
}

type Body = UnsyncBoxBody<Bytes, Infallible>;

impl Feed {
    pub fn new(
        listener: &TcpListener,
        origin: String,
        commands: mpsc::Sender<Input>,
    ) -> Result<Arc<Self>> {
        let host = listener
            .local_addr()
            .map_err(|_| "Couldn’t open the iPhone viewer.")?
            .to_string();
        Ok(Arc::new(Self {
            host,
            origin,
            bearer: format!(
                "Bearer {}{}",
                Uuid::new_v4().simple(),
                Uuid::new_v4().simple()
            ),
            commands,
            replay: Default::default(),
            refresh: Notify::new(),
            frames: broadcast::channel(8).0,
            config: watch::channel(None).0,
            angle: watch::channel(0).0,
        }))
    }

    pub fn address(&self) -> Value {
        json!({"baseUrl":format!("http://{}",self.host),"token":&self.bearer[7..]})
    }

    fn metadata(&self) -> Option<Value> {
        let mut cfg = self.config.borrow().clone()?;
        if let Some(display) = cfg.get_mut("display") {
            display["rotation"] = json!(*self.angle.borrow());
        }
        Some(cfg)
    }

    // A static screen may send a single picture before the canvas attaches. Replay the
    // current group of pictures without missing or duplicating a concurrent broadcast.
    pub fn publish(&self, frame: Bytes) {
        let mut replay = self.replay.lock().unwrap();
        if frame[4] == 0 {
            replay.clear();
        }
        if frame[4] == 0 || !replay.is_empty() {
            if replay.len() < 60
                && replay.iter().map(Bytes::len).sum::<usize>() + frame.len() <= 8 * 1024 * 1024
            {
                replay.push(frame.clone());
            } else {
                replay.clear();
            }
        }
        let _ = self.frames.send(frame);
    }

    fn subscribe(self: &Arc<Self>) -> Body {
        struct Viewer(Arc<Feed>);
        impl Drop for Viewer {
            fn drop(&mut self) {
                // Never leave a held key or a pressed finger behind if the command queue is full.
                if let Err(mpsc::error::TrySendError::Full(cmd)) =
                    self.0.commands.try_send(Input::Release)
                {
                    let commands = self.0.commands.clone();
                    tokio::spawn(async move {
                        let _ = commands.send(cmd).await;
                    });
                }
            }
        }
        let viewer = Viewer(self.clone());
        let (initial, mut frames) = {
            let replay = self.replay.lock().unwrap();
            (replay.clone(), self.frames.subscribe())
        };
        let mut angle = self.angle.subscribe();
        let mut config = self.config.subscribe();
        let stream = async_stream::stream! {
            let feed=&viewer.0;
            let mut waiting=initial.is_empty();
            if waiting{feed.refresh.notify_one();}
            if let Some(cfg)=feed.metadata(){yield Ok(Frame::data(message(3,cfg.to_string().as_bytes())));}
            for frame in initial {yield Ok(Frame::data(frame));}
            loop{
                tokio::select!{
                    biased;
                    _=config.changed()=>{
                        if let Some(cfg)=feed.metadata(){
                            yield Ok(Frame::data(message(3,cfg.to_string().as_bytes())));
                            waiting=true;
                        }
                    }
                    _=angle.changed()=>{
                        let update=json!({"rotation":*angle.borrow_and_update()});
                        yield Ok(Frame::data(message(4,update.to_string().as_bytes())));
                    }
                    result=frames.recv()=>match result{
                        Ok(frame)=>{
                            if waiting && frame[4]==1 {continue}
                            waiting=false;
                            yield Ok(Frame::data(frame));
                        }
                        Err(broadcast::error::RecvError::Lagged(_))=>{waiting=true;feed.refresh.notify_one();}
                        Err(_)=>break
                    }
                }
            }
        };
        StreamBody::new(stream).boxed_unsync()
    }

    async fn handle(
        self: Arc<Self>,
        req: Request<Incoming>,
    ) -> std::result::Result<Response<Body>, Infallible> {
        let deny = |code| {
            Response::builder()
                .status(code)
                .body(Full::new(Bytes::new()).boxed_unsync())
                .unwrap()
        };
        let get = |name: &str| req.headers().get(name).and_then(|s| s.to_str().ok());
        if get("origin") != Some(&self.origin) || get("host") != Some(&self.host) {
            return Ok(deny(403));
        }
        let path = req.uri().path().to_owned();
        let method = req.method().as_str();
        let allowed = match path.as_str() {
            "/codec" | "/stream.bin" => "GET",
            "/touch" | "/key" | "/button" | "/rotate" | "/pli" => "POST",
            _ => return Ok(deny(403)),
        };
        let response = Response::builder()
            .header("access-control-allow-origin", &self.origin)
            .header("access-control-allow-methods", "GET, POST")
            .header(
                "access-control-allow-headers",
                "authorization, content-type",
            )
            .header("access-control-max-age", "600")
            .header("cache-control", "no-store");
        let empty = || Full::new(Bytes::new()).boxed_unsync();
        if method == "OPTIONS" {
            return Ok(response.status(204).body(empty()).unwrap());
        }
        if method != allowed || req.uri().query().is_some() {
            return Ok(deny(403));
        }
        if !get("authorization").is_some_and(|value| {
            aws_lc_rs::constant_time::verify_slices_are_equal(
                value.as_bytes(),
                self.bearer.as_bytes(),
            )
            .is_ok()
        }) {
            return Ok(deny(401));
        }
        if path == "/codec" {
            return Ok(match self.metadata() {
                None => response.status(503).body(empty()).unwrap(),
                Some(cfg) => response
                    .header("content-type", "application/json")
                    .body(Full::new(Bytes::from(cfg.to_string())).boxed_unsync())
                    .unwrap(),
            });
        }
        if path == "/stream.bin" {
            return Ok(response
                .header("content-type", "application/octet-stream")
                .body(self.subscribe())
                .unwrap());
        }
        let Ok(Ok(body)) = timeout(
            Duration::from_secs(2),
            Limited::new(req.into_body(), 4096).collect(),
        )
        .await
        else {
            return Ok(deny(413));
        };
        let Some(command) = Input::parse(&path, &body.to_bytes()) else {
            return Ok(deny(400));
        };
        if matches!(command, Input::Refresh) {
            self.refresh.notify_one();
        } else if self.frames.receiver_count() == 0 || self.commands.send(command).await.is_err() {
            return Ok(deny(409));
        }
        Ok(response.status(204).body(empty()).unwrap())
    }

    pub async fn serve(self: Arc<Self>, listener: TcpListener) -> Result<()> {
        let mut connections = JoinSet::new();
        loop {
            tokio::select! {
                Some(_)=connections.join_next()=>{}
                incoming=listener.accept(),if connections.len()<16=>{
                    let (socket,_)=incoming.map_err(|_|"Couldn’t open the iPhone viewer.")?;
                    let _=socket.set_nodelay(true);
                    let feed=self.clone();
                    connections.spawn(async move{
                        let service=service_fn(move|req|feed.clone().handle(req));
                        let _=http1::Builder::new().max_buf_size(16*1024).timer(hyper_util::rt::TokioTimer::new())
                            .header_read_timeout(Duration::from_secs(5)).serve_connection(TokioIo::new(socket),service).await;
                    });
                }
            }
        }
    }

    pub async fn idle(&self) {
        let mut seen = Instant::now();
        while seen.elapsed() < Duration::from_secs(120) {
            sleep(Duration::from_millis(500)).await;
            if self.frames.receiver_count() > 0 {
                seen = Instant::now();
            }
        }
    }
}
