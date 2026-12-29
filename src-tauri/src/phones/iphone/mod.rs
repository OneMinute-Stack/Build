//! Native macOS iPhone sessions. Android still uses its independent device engine.
mod control;
mod media;
mod pair;
mod records;
mod server;
mod transport;
mod video;

use super::Action;
use control::Controller;
use idevice::{RsdService, springboardservices::SpringBoardServicesClient};
use media::{Media, Screen};
use records::Phone;
use serde_json::{Value, json};
use server::Feed;
use std::{
    path::{Path, PathBuf},
    sync::Arc,
    time::Duration,
};
use tauri::ipc::Channel;
use tokio::{
    net::TcpListener,
    sync::{Mutex, Notify, mpsc, oneshot, watch},
    task::JoinHandle,
    time::timeout,
};
use transport::{LOST, Tunnel};

// Erase the lifetimes of the service futures before handing them to the multithreaded Tauri runtime.
fn boxed<'a, T>(
    task: impl Future<Output = T> + Send + 'a,
) -> std::pin::Pin<Box<dyn Future<Output = T> + Send + 'a>> {
    Box::pin(task)
}

type Result<T> = std::result::Result<T, String>;
const CANCELLED: &str = "cancelled";

#[derive(Default)]
pub struct Engine {
    running: Mutex<Option<Session>>,
    recent: media::RecentStream,
    cancel: Notify,
}

struct Session {
    udid: String,
    state: Value,
    stop: oneshot::Sender<()>,
    ended: watch::Receiver<Option<Value>>,
    task: JoinHandle<()>,
}

impl Session {
    async fn stop(mut self) {
        let _ = self.stop.send(());
        if timeout(Duration::from_secs(10), &mut self.task)
            .await
            .is_err()
        {
            self.task.abort();
        }
    }
}

fn public(phones: &[Phone]) -> Vec<Value> {
    phones.iter().map(Phone::public).collect()
}

impl Engine {
    pub(super) async fn current(&self) -> Option<Value> {
        let running = self.running.lock().await;
        let session = running.as_ref()?;
        if session.task.is_finished() || session.ended.borrow().is_some() { return None; }
        let mut current = session.state.clone();
        current["device"] = json!(session.udid);
        Some(current)
    }

    pub fn cancel(&self) {
        self.cancel.notify_waiters();
    }

    pub async fn shutdown(&self) {
        self.cancel();
        let _ = timeout(Duration::from_secs(6), async {
            if let Some(session) = self.running.lock().await.take() {
                session.stop().await;
            }
        })
        .await;
    }

    pub async fn execute(
        &self,
        action: Action,
        id: Option<String>,
        progress: Channel<Value>,
        root: PathBuf,
        origin: String,
    ) -> Result<Value> {
        let cancel = self.cancel.notified();
        tokio::pin!(cancel);
        cancel.as_mut().enable();
        let mut running = self.running.lock().await;
        if let Some(mut session) = running.take() {
            let same = id.as_deref().is_none_or(|id| session.state["id"] == id);
            let ended = session.ended.borrow().clone();
            if ended.is_none() && !session.task.is_finished() {
                if same && matches!(action, Action::Connect | Action::Check) {
                    let state = session.state.clone();
                    *running = Some(session);
                    return Ok(state);
                }
                if !same && action == Action::Forget {
                    let result = async {
                        let phones = records::list(&root).await?;
                        records::forget(&root, phones, id.as_deref().ok_or(records::REPAIR)?).await
                    }
                    .await;
                    if let Ok(ref updated) = result {
                        session.state["phones"] = json!(public(updated));
                    }
                    let state = session.state.clone();
                    *running = Some(session);
                    return result.map(|_| state);
                }
            }
            session.stop().await;
            if action == Action::Check {
                return Ok(ended.unwrap_or_else(|| json!({"state":"lost","error":LOST})));
            }
        }
        let mut phones = records::list(&root).await?;
        let cancelled = || json!({"state":CANCELLED});
        match action {
            Action::Pair => {
                let (phone, record, irk) = tokio::select! {
                    biased;
                    _=&mut cancel=>return Ok(cancelled()),
                    result=timeout(Duration::from_secs(180),pair::pair(&progress))=>result.map_err(|_|"Pairing timed out. Check that your Mac and iPhone are on the same Wi-Fi, or use a cable.")??,
                };
                let phone = records::save(&root, phones, phone, record, irk).await?;
                return Ok(json!({"state":"paired","phone":phone.public()}));
            }
            Action::Connect => {
                let phone = phones
                    .iter()
                    .find(|p| Some(&p.id) == id.as_ref())
                    .ok_or(records::REPAIR)?;
                let _ = progress.send(json!({"label":format!("Connecting to {}",phone.name)}));
                let session = tokio::select! {
                    biased;
                    _=&mut cancel=>return Ok(cancelled()),
                    result=timeout(Duration::from_secs(90),connect(&root,phone,origin,self.recent.clone()))=>result.map_err(|_|LOST)??,
                };
                let mut session = session;
                session.state["phones"] = json!(public(&phones));
                let state = session.state.clone();
                *running = Some(session);
                return Ok(state);
            }
            Action::Forget => {
                phones =
                    records::forget(&root, phones, id.as_deref().ok_or(records::REPAIR)?).await?
            }
            Action::Check | Action::Disconnect | Action::Install => {}
        }
        Ok(json!({"state":"ready","name":pair::hostname(),"phones":public(&phones)}))
    }
}

async fn connect(
    root: &Path,
    phone: &Phone,
    origin: String,
    recent: media::RecentStream,
) -> Result<Session> {
    let mut tunnel = transport::connect(root, phone).await?;
    let screen = Screen::query(&phone.udid).await;
    let media = Media::open(&mut tunnel, screen, &phone.udid, recent).await?;
    let listener = TcpListener::bind(("127.0.0.1", 0))
        .await
        .map_err(|_| "Couldn’t start the iPhone viewer.")?;
    let (commands, inputs) = mpsc::channel(32);
    let feed = Feed::new(&listener, origin, commands)?;
    let mut state = feed.address();
    state["previewId"] = super::preview_id()?;
    state["id"] = json!(phone.id);
    state["name"] = json!(phone.name);
    state["wireless"] = json!(tunnel.wireless);
    state["state"] = json!("running");
    let (stop, cancel) = oneshot::channel();
    let (ready, started) = oneshot::channel();
    let (end, ended) = watch::channel(None);
    // Once start is dispatched, the worker owns cleanup even if the initiating IPC is cancelled.
    let task = tokio::spawn(async move {
        let mut tunnel = tunnel;
        let mut media = media;
        let mut controller = None;
        let result = run(
            &mut tunnel,
            &mut media,
            &mut controller,
            feed,
            listener,
            inputs,
            Signals { cancel, ready },
        )
        .await;
        let _ = end.send(Some(match result {
            Ok(()) => json!({"state":"asleep"}),
            Err(error) => json!({"state":"lost","error":error}),
        }));
        if let Some(mut hid) = controller {
            let _ = timeout(Duration::from_secs(1), hid.release()).await;
        }
        let _ = timeout(Duration::from_secs(4), media.stop(&mut tunnel)).await;
        let _ = tunnel.adapter.close().await;
    });
    if started.await.is_err() {
        let _ = task.await;
        return Err(ended
            .borrow()
            .as_ref()
            .and_then(|s| s["error"].as_str())
            .unwrap_or(LOST)
            .into());
    }
    Ok(Session {
        udid: phone.udid.clone(),
        state,
        stop,
        ended,
        task,
    })
}

struct Signals {
    cancel: oneshot::Receiver<()>,
    ready: oneshot::Sender<()>,
}

async fn run(
    tunnel: &mut Tunnel,
    media: &mut Media,
    controller: &mut Option<Controller>,
    feed: Arc<Feed>,
    listener: TcpListener,
    inputs: mpsc::Receiver<control::Input>,
    signals: Signals,
) -> Result<()> {
    let start = async {
        media.start(tunnel).await?;
        *controller = Some(Controller::open(tunnel).await?);
        Ok::<_, String>(
            SpringBoardServicesClient::connect_rsd(&mut tunnel.adapter, &mut tunnel.rsd)
                .await
                .ok(),
        )
    };
    let Signals { mut cancel, ready } = signals;
    let board = tokio::select! {
        _=&mut cancel=>return Ok(()),
        result=timeout(Duration::from_secs(15),start)=>result.map_err(|_|LOST)??,
    };
    let mut config = feed.config.subscribe();
    let picture = async {
        timeout(Duration::from_secs(15), config.wait_for(Option::is_some))
            .await
            .map_err(|_| "The iPhone didn’t send a picture. Unlock it and try again.")?
            .map_err(|_| LOST)?;
        ready.send(()).map_err(|_| LOST)?;
        feed.idle().await;
        Ok(())
    };
    tokio::select! {
        _=cancel=>Ok(()),
        result=picture=>result,
        result=boxed(media.receive(&feed))=>result,
        result=feed.clone().serve(listener)=>result,
        result=controller.as_mut().unwrap().run(inputs,feed.angle.clone())=>result,
        _=control::orientation(board,feed.angle.clone())=>Ok(()),
    }
}

#[cfg(test)]
mod tests;
