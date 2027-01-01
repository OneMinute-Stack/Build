use tauri::Manager;
#[cfg(feature = "e2e")]
mod e2e;
mod native_ui;
mod auth;
mod background;
mod provider_install;
mod provider_login;
mod provider_runtime;
mod provider_updates;
mod claude_auth;
mod claude_plan_usage;
mod profile;
mod voice;
mod build_backend;
mod installation_auth;
mod installation_credentials;
mod telemetry;
mod diagnostics;
mod first_load;
mod saved_file;
mod desktop;
mod updates;
mod devices;
mod device_preview;
mod phones;
mod window_state;
#[cfg(target_os = "macos")]
mod dock;
#[cfg(target_os = "macos")]
mod native_drop;
mod agents;
mod full_access;
pub mod agent_worker;
mod research_agent;
mod design_agent;
mod agent_profile;
mod research_activity;
mod research_usage;
mod research_conversations;
mod research_evidence;
mod research_transcript;
mod research_image_download;
mod harness_models;
mod known;
mod model_routing;
mod browser;
mod browser_preview;
mod browser_screenshot;
mod browser_citation;
mod browser_downloads;
mod browser_opened;
mod browser_profile;
mod browser_failure;
mod browser_presentation;
mod formatting;
mod git;
mod language_config;
mod ide_session;
mod profile_cache;
mod projects;
mod storage;
mod project_clone;
mod project_skills;
mod research;
mod designs;
mod meshy;
mod design_fonts;
mod design_export;
mod shortcuts;
mod terminal;
mod terminal_shells;
mod webview_security;
mod workspace;
mod workspace_files;
mod workspace_media;

fn shutdown(app: &tauri::AppHandle) {
    #[cfg(target_os = "macos")]
    app.state::<phones::Phones>().close();
    telemetry::save(app);
    diagnostics::finish();
    for agents in app.state::<window_state::WindowStates<agents::Agents>>().values() { agents.close(); }
    app.state::<terminal::Terminals>().close_window(None);
    background::stop();
}

fn app_context() -> tauri::Context<tauri::Wry> {
    #[allow(unused_mut)]
    let mut context = tauri::generate_context!();
    #[cfg(feature = "e2e")]
    e2e::isolate(&mut context);
    context
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    diagnostics::begin(diagnostics::Role::App);
    let app = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let app = app.on_web_content_process_terminate(diagnostics::process_ended);
    let app = app
        .manage(desktop::Desktop::default())
        .manage(devices::Devices::default())
        .manage(device_preview::Control::default())
        .manage(phones::Phones::default())
        .setup(|app| {
            diagnostics::reach(diagnostics::Phase::Window);
            diagnostics::startup(app.handle());
            #[cfg(target_os = "macos")]
            dock::install(app.handle())?;
            telemetry::start(app.handle());
            agents::claim_workers(app.handle());
            #[cfg(feature = "e2e")]
            e2e::start(app.handle());
            Ok(())
        })
        .menu(shortcuts::menu)
        .on_menu_event(shortcuts::dispatch)
        .manage(auth::CodexAuth::default())
        .manage(claude_auth::ClaudeAuth::default())
        .manage(window_state::WindowStates::<agents::Agents>::default())
        .manage(window_state::WindowStates::<browser::BrowserSession>::default())
        .manage(browser_presentation::Presentation::default())
        .manage(browser_citation::Citations::default())
        .manage(browser_downloads::Downloads::default())
        // An empty, offline history entry. The real Home UI lives in the IDE.
        .register_uri_scheme_protocol("build-home", |_, _| {
            tauri::http::Response::builder()
                .header("Content-Type", "text/html; charset=utf-8")
                .header("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
                .header("Referrer-Policy", "no-referrer")
                .body(b"<!doctype html><title></title>".to_vec())
                .unwrap()
        })
        .plugin(webview_security::plugin())
        .manage(git::GitOperations::default())
        .manage(window_state::WindowStates::<storage::Monitor>::default())
        .manage(window_state::WindowStates::<projects::ProjectOperations>::default())
        .manage(window_state::WindowStates::<workspace::Workspace>::default())
        .manage(window_state::WindowStates::<profile::TokenIndex>::default())
        .manage(terminal::Terminals::default())
        .on_page_load(|window, payload| {
            #[cfg(feature = "e2e")]
            if window.label() == "main" {
                e2e::startup::trace(&format!("main page {:?}", payload.event()));
            }
            if window.label() == "main" && matches!(payload.event(), tauri::webview::PageLoadEvent::Finished) {
                diagnostics::reach(diagnostics::Phase::Page);
            }
            if desktop::is_ide(window.label())
                && matches!(payload.event(), tauri::webview::PageLoadEvent::Started)
            {
                first_load::started(window.label());
                #[cfg(target_os = "macos")]
                native_drop::install(window);
                window.state::<device_preview::Control>().close(window.label());
                browser::close_all(window.app_handle(), window.label());
                window.state::<window_state::WindowStates<workspace::Workspace>>().get(window.label()).close_media(None);
                window.state::<window_state::WindowStates<agents::Agents>>().get(window.label()).close_window(window.app_handle());
                window
                    .state::<terminal::Terminals>()
                    .close_window(Some(window.label()));
            }
        })
        // With Tauri's `unstable` multi-WebView support, even the IDE shell
        // emits WebviewEvent::DragDrop rather than WindowEvent::DragDrop.
        .on_webview_event(|view, event| {
            if let tauri::WebviewEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) = event {
                let window = view.window();
                if desktop::is_ide(window.label()) {
                    desktop::open_folders(view.app_handle(), Some(window.label()), paths.clone());
                }
            }
        })
        .on_window_event(|window, event| {
            telemetry::window_event(window, event);
            if matches!(event, tauri::WindowEvent::Focused(true)) && desktop::is_ide(window.label()) {
                shortcuts::sync_browser_shortcut(window);
            }
            if let tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) = event {
                if desktop::is_ide(window.label()) {
                    desktop::open_folders(window.app_handle(), Some(window.label()), paths.clone());
                }
            }
            if matches!(event, tauri::WindowEvent::Destroyed) && desktop::is_ide(window.label()) {
                window.state::<window_state::WindowStates<agents::Agents>>().get(window.label()).close_window(window.app_handle());
                window
                    .state::<terminal::Terminals>()
                    .close_window(Some(window.label()));
                window.state::<device_preview::Control>().close(window.label());
                desktop::forget_window(window.app_handle(), window.label());
                window.state::<window_state::WindowStates<agents::Agents>>().remove(window.label());
                window.state::<window_state::WindowStates<workspace::Workspace>>().remove(window.label());
                window.state::<window_state::WindowStates<profile::TokenIndex>>().remove(window.label());
                window.state::<window_state::WindowStates<browser::BrowserSession>>().remove(window.label());
                window.state::<window_state::WindowStates<storage::Monitor>>().remove(window.label());
                window.state::<window_state::WindowStates<projects::ProjectOperations>>().remove(window.label());
            }
        })
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(updates::Updates::default())
        .manage(provider_updates::Updates::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(native_ui::opener())
        .plugin(native_ui::clipboard())
        .invoke_handler(|invoke| {
            if !webview_security::trusted_caller(invoke.message.webview_ref()) {
                invoke
                    .resolver
                    .reject("This WebView cannot access IDE commands");
                return true;
            }
            #[cfg(feature = "e2e")]
            e2e::used(invoke.message.command());
            let handler: fn(tauri::ipc::Invoke<tauri::Wry>) -> bool = tauri::generate_handler![
                storage::storage_load,
                storage::storage_write,
                storage::storage_list,
                storage::storage_preview,
                storage::storage_delete,
                storage::storage_maintenance,
                storage::storage_transfer,
                desktop::desktop_launch,
                updates::build_update,
                provider_updates::provider_updates,
                devices::device_engine,
                device_preview::device_preview,
                phones::phone_engine,
                phones::phone_cancel,
                desktop::desktop_recent_projects,
                research_image_download::research_fetch_image,
                research::research_list,
                project_skills::project_skills_sync,
                research::research_download_conversation,
                meshy::meshy_balance,
                meshy::meshy_upload,
                meshy::meshy_generate,
                meshy::meshy_progress,
                meshy::meshy_download,
                meshy::design_model_read,
                designs::designs_list,
                designs::designs_save,
                design_fonts::designs_fetch_font,
                design_export::designs_export_artwork,
                designs::designs_delete,
                research::research_session,
                research::research_save,
                research::research_delete,
                research_evidence::research_find_evidence,
                research_evidence::research_save_evidence,
                research_transcript::research_youtube_transcript,
                shortcuts::shortcut_context,
                browser::browser_action,
                browser::browser_layout,
                browser_profile::browser_clear,
                browser_downloads::browser_show_download,
                browser_preview::browser_preview,
                git::git_repositories,
                git::git_status,
                git::git_action,
                git::git_diff,
                terminal_shells::terminal_shells,
                terminal::terminal_create,
                terminal::terminal_write,
                terminal::terminal_resize,
                terminal::terminal_ack,
                terminal::terminal_close,
                formatting::format_document,
                language_config::workspace_language_config,
                model_routing::agent_route,
                model_routing::agent_summarize,
                model_routing::agent_cancel_route,
                agents::agent_connect,
                agents::agent_request,
                full_access::coding_full_access,
                agents::agent_respond,
                agents::agent_disconnect,
                auth::codex_plan_limits,
                claude_plan_usage::claude_plan_limits,
                agents::profile_sessions,
                profile::project_tokens,
                auth::codex_auth_status,
                claude_auth::claude_auth_status,
                claude_auth::claude_login,
                claude_auth::claude_cancel_login,
                claude_auth::claude_login_code,
                claude_auth::claude_disconnect,
                voice::voice_transcribe,
                voice::voice_prepare,
                telemetry::telemetry_pulse,
                telemetry::telemetry_settings,
                diagnostics::diagnostics_ready,
                diagnostics::diagnostics_error,
                diagnostics::diagnostics_settings,
                auth::codex_models,
                harness_models::claude_models,
                auth::codex_login,
                auth::codex_cancel_login,
                auth::codex_logout,
                workspace::workspace_set_dirty,
                workspace_files::workspace_rename,
                workspace_files::workspace_paste,
                workspace_files::workspace_trash,
                workspace_files::workspace_reveal,
                workspace_files::workspace_copy_path,
                workspace::workspace_create,
                workspace::workspace_list,
                workspace::workspace_read,
                workspace::workspace_image,
                workspace_media::workspace_open_media,
                workspace_media::workspace_close_media,
                ide_session::ide_session,
                workspace::workspace_save,
                projects::open_project,
                projects::open_recent_project,
                projects::create_project,
                projects::clone_repository,
            ];
            handler(invoke)
        })
        .build(app_context())
        .expect("error while building tauri application");
    #[cfg(feature = "e2e")]
    let app = e2e::stay_behind(app);
    app.run(|app, event| {
        if matches!(event, tauri::RunEvent::Exit) {
            shutdown(app);
        }
        #[cfg(any(target_os = "macos", target_os = "ios"))]
        if let tauri::RunEvent::Opened { urls } = &event {
            #[cfg(target_os = "macos")]
            let paths = urls.iter().filter_map(native_drop::file_path).collect();
            #[cfg(not(target_os = "macos"))]
            let paths = urls.iter().filter_map(|url| url.to_file_path().ok()).collect();
            desktop::open_folders(app, Some("main"), paths);
        }
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Reopen { .. } = &event {
            if app.windows().is_empty() {
                if let Err(error) = desktop::new_window(app, None) { desktop::report_error(app, error); }
            }
        }
        if let tauri::RunEvent::ExitRequested { api, code, .. } = event {
            #[cfg(target_os = "macos")]
            if code.is_none() && app.windows().is_empty() { api.prevent_exit(); }
            #[cfg(not(target_os = "macos"))]
            let _ = code;
            let protected = app.windows().into_values().filter(|window| {
                desktop::is_ide(window.label()) && app.state::<window_state::WindowStates<workspace::Workspace>>().get(window.label()).is_protected()
            }).collect::<Vec<_>>();
            if !protected.is_empty() {
                api.prevent_exit();
                for window in protected { let _ = window.close(); }
            }
        }
    });
}
