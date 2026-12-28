//! Resources that must never be shared between IDE windows.
use std::{
    collections::HashMap,
    ops::Deref,
    sync::{Arc, Mutex},
};
use tauri::{
    Manager,
    ipc::{CommandArg, CommandItem, InvokeError},
};

pub struct WindowStates<T>(Mutex<HashMap<String, Arc<T>>>);
impl<T> Default for WindowStates<T> {
    fn default() -> Self {
        Self(Mutex::new(HashMap::new()))
    }
}
impl<T: Default> WindowStates<T> {
    pub fn get(&self, label: &str) -> Arc<T> {
        self.0
            .lock()
            .unwrap()
            .entry(label.into())
            .or_default()
            .clone()
    }
    pub fn remove(&self, label: &str) -> Option<Arc<T>> {
        self.0.lock().unwrap().remove(label)
    }
    pub fn values(&self) -> Vec<Arc<T>> {
        self.0.lock().unwrap().values().cloned().collect()
    }
}

pub struct WindowState<T>(Arc<T>);
impl<T> Deref for WindowState<T> {
    type Target = T;
    fn deref(&self) -> &T {
        &self.0
    }
}
impl<'de, T: Default + Send + Sync + 'static> CommandArg<'de, tauri::Wry> for WindowState<T> {
    fn from_command(command: CommandItem<'de, tauri::Wry>) -> Result<Self, InvokeError> {
        let view = command.message.webview_ref();
        Ok(Self(
            view.state::<WindowStates<T>>().get(view.window().label()),
        ))
    }
}
