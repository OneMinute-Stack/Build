use super::{
    Result,
    transport::{LOST, Tunnel},
};
use idevice::{
    ReadWrite,
    core_device::*,
    springboardservices::{InterfaceOrientation, SpringBoardServicesClient},
};
use serde::Deserialize;
use std::time::Duration;
use tokio::{
    sync::{mpsc, watch},
    time::{sleep, timeout},
};

#[derive(Deserialize, Debug)]
#[serde(tag = "path", deny_unknown_fields)]
pub enum Input {
    #[serde(rename = "/touch")]
    Touch {
        #[serde(rename = "type")]
        phase: Phase,
        x: u16,
        y: u16,
    },
    #[serde(rename = "/key")]
    Keys { usages: Vec<u16> },
    #[serde(rename = "/button")]
    Button { name: Button, state: Press },
    #[serde(rename = "/rotate")]
    Rotate { direction: Turn },
    #[serde(rename = "/pli")]
    Refresh,
    #[serde(skip)]
    Release,
}
#[derive(Deserialize, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Phase {
    Contact,
    Release,
}
#[derive(Deserialize, Debug)]
#[serde(rename_all = "kebab-case")]
pub enum Button {
    Home,
    Lock,
    VolumeUp,
    VolumeDown,
}
#[derive(Deserialize, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Press {
    Press,
}
#[derive(Deserialize, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Turn {
    Left,
    Right,
}

impl Input {
    pub fn parse(path: &str, bytes: &[u8]) -> Option<Self> {
        let mut body: serde_json::Value = serde_json::from_slice(bytes).ok()?;
        body.as_object_mut()?.insert("path".into(), path.into());
        let input = serde_json::from_value(body).ok()?;
        if let Self::Keys { usages } = &input
            && (usages.len() > 32 || usages.iter().any(|&k| KeyboardUsage::new(k).is_err()))
        {
            return None;
        }
        Some(input)
    }
}

type Socket = Box<dyn ReadWrite>;
pub struct Controller {
    hid: UniversalHidServiceClient<Socket>,
    touch: u64,
    position: Option<(u16, u16)>,
    keyboard: Option<MainKeyboardService>,
    buttons: Option<IndigoHidClient<Socket>>,
    rotation: Option<OrientationServiceClient<Socket>>,
    down: Option<u64>,
}

impl Controller {
    pub async fn open(t: &mut Tunnel) -> Result<Self> {
        let mut hid = super::boxed(
            t.rsd
                .connect::<UniversalHidServiceClient<Box<dyn ReadWrite>>>(&mut t.adapter),
        )
        .await
        .map_err(|_| LOST)?;
        let services = hid.list_connected_services().await.map_err(|_| LOST)?;
        let touch = services
            .iter()
            .filter(|s| s.primary_usage_page == Some(13) && s.primary_usage == Some(4))
            .min_by_key(|s| s.service_id != DIGITIZER_SURFACE_MAIN_TOUCHSCREEN)
            .ok_or("This iPhone has no available touch surface.")?
            .service_id;
        let buttons = super::boxed(
            t.rsd
                .connect::<IndigoHidClient<Box<dyn ReadWrite>>>(&mut t.adapter),
        )
        .await
        .ok();
        let rotation = super::boxed(
            t.rsd
                .connect::<OrientationServiceClient<Box<dyn ReadWrite>>>(&mut t.adapter),
        )
        .await
        .ok();
        Ok(Self {
            hid,
            touch,
            buttons,
            rotation,
            position: None,
            keyboard: None,
            down: None,
        })
    }

    async fn send(&mut self, input: Input, angle: &watch::Sender<i32>) -> Result<()> {
        match input {
            Input::Touch { phase, x, y } => {
                let state = match phase {
                    Phase::Contact => {
                        self.position = Some((x, y));
                        TOUCHSCREEN_STATE_CONTACT
                    }
                    Phase::Release => {
                        self.position = None;
                        TOUCHSCREEN_STATE_RELEASE
                    }
                };
                self.hid
                    .send_report(self.touch, build_touchscreen_report(state, x, y, None))
                    .await
                    .map_err(|_| LOST)?;
            }
            Input::Keys { usages } => {
                if self.keyboard.is_none() && usages.is_empty() {
                    return Ok(());
                }
                if self.keyboard.is_none() {
                    self.keyboard = Some(
                        self.hid
                            .create_main_keyboard()
                            .await
                            .map_err(|_| "Couldn’t connect the iPhone keyboard.")?,
                    );
                }
                let keys = usages
                    .into_iter()
                    .map(KeyboardUsage::new)
                    .collect::<std::result::Result<Vec<_>, _>>()
                    .map_err(|_| "Unsupported key.")?;
                if let Some(k) = &mut self.keyboard {
                    self.hid
                        .set_main_keyboard_usages(k, keys)
                        .await
                        .map_err(|_| LOST)?;
                }
            }
            Input::Button {
                name,
                state: Press::Press,
            } => {
                let buttons = self
                    .buttons
                    .as_mut()
                    .ok_or("This iPhone doesn’t support hardware buttons.")?;
                let usage = match name {
                    Button::Home => 0x40,
                    Button::Lock => 0x30,
                    Button::VolumeUp => 0xe9,
                    Button::VolumeDown => 0xea,
                };
                self.down = Some(usage);
                buttons
                    .send_button(12, usage, ButtonState::Down)
                    .await
                    .map_err(|_| LOST)?;
                sleep(Duration::from_millis(if usage == 0x30 { 200 } else { 80 })).await;
                buttons
                    .send_button(12, usage, ButtonState::Up)
                    .await
                    .map_err(|_| LOST)?;
                self.down = None;
            }
            Input::Rotate { direction } => {
                let rot = self
                    .rotation
                    .as_mut()
                    .ok_or("Rotation is unavailable on this iPhone.")?;
                let state = rot
                    .rotate(match direction {
                        Turn::Left => RotationDirection::Left,
                        Turn::Right => RotationDirection::Right,
                    })
                    .await
                    .map_err(|_| LOST)?;
                if !state.locked {
                    let turn = match state.non_flat_orientation {
                        Orientation::Portrait => 0,
                        Orientation::PortraitUpsideDown => 180,
                        Orientation::LandscapeLeft => -90,
                        Orientation::LandscapeRight => 90,
                        _ => return Ok(()),
                    };
                    angle.send_if_modified(|old| std::mem::replace(old, turn) != turn);
                }
            }
            Input::Release => self.release().await,
            Input::Refresh => {}
        }
        Ok(())
    }

    pub async fn run(
        &mut self,
        mut commands: mpsc::Receiver<Input>,
        angle: watch::Sender<i32>,
    ) -> Result<()> {
        while let Some(cmd) = commands.recv().await {
            timeout(Duration::from_secs(4), self.send(cmd, &angle))
                .await
                .map_err(|_| LOST)??;
        }
        Ok(())
    }

    pub async fn release(&mut self) {
        if let (Some(usage), Some(buttons)) = (self.down.take(), &mut self.buttons) {
            let _ = buttons.send_button(12, usage, ButtonState::Up).await;
        }
        if let Some((x, y)) = self.position.take() {
            let _ = self
                .hid
                .send_report(
                    self.touch,
                    build_touchscreen_report(TOUCHSCREEN_STATE_RELEASE, x, y, None),
                )
                .await;
        }
        if let Some(mut keyboard) = self.keyboard.take() {
            let _ = self.hid.remove_main_keyboard(&mut keyboard).await;
        }
    }
}

// Follow the actual UI, including physical rotations and apps that stay in portrait.
pub async fn orientation(mut board: Option<SpringBoardServicesClient>, angle: watch::Sender<i32>) {
    if let Some(ref mut board) = board {
        while let Ok(Ok(value)) =
            timeout(Duration::from_secs(2), board.get_interface_orientation()).await
        {
            let degrees = match value {
                InterfaceOrientation::Portrait => Some(0),
                InterfaceOrientation::PortraitUpsideDown => Some(180),
                InterfaceOrientation::LandscapeLeft => Some(-90),
                InterfaceOrientation::LandscapeRight => Some(90),
                _ => None,
            };
            if let Some(turn) = degrees {
                angle.send_if_modified(|old| std::mem::replace(old, turn) != turn);
            }
            sleep(Duration::from_millis(400)).await;
        }
    }
    std::future::pending::<()>().await;
}
