// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if !oneminute_build_lib::agent_worker::run_if_requested() {
        oneminute_build_lib::run()
    }
}
