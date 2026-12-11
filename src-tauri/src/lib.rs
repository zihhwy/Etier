mod backdrop;
mod core_manager;
mod et_runner;
mod models;
mod service_mode;
mod toml_gen;

pub fn run_service_daemon() {
    service_mode::run_windows_service();
}

pub fn run_install_service() -> Result<(), String> {
    service_mode::run_install_service_cli()
}

pub fn run_uninstall_service() -> Result<(), String> {
    service_mode::run_uninstall_service_cli()
}

use backdrop::{
    apply_main_window_layout, apply_window_backdrop, dock_window_bottom_right,
    is_process_elevated, is_windows_11, relaunch_as_admin, set_windows_autostart,
};
use core_manager::{
    delete_installed_core, download_and_install_core, fetch_remote_releases, import_local_core,
    resolve_core_root, resolve_data_root, scan_installed_cores,
};
use et_runner::{ping_target, EtRunner};
use models::{
    AppSettings, CoreOverview, InstalledCore, LogEntry, NetworkProfile, RemoteRelease,
    RunnerSnapshot,
};
use std::fs;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder};
use toml_gen::{parse_toml_to_profile, profile_to_toml};

pub struct AppState {
    pub settings: Mutex<AppSettings>,
    pub runner: Arc<EtRunner>,
    pub pending_settings_tab: Mutex<String>,
}

fn settings_file_path() -> PathBuf {
    let (root, _) = resolve_data_root();
    root.join("settings.json")
}

/// Ensures every profile has a valid UUID `id` (EasyTier requires `instance_id` to be a valid UUID).
fn sanitize_profile_ids(settings: &mut AppSettings) -> bool {
    let mut changed = false;
    if settings.profiles.is_empty() {
        let p = NetworkProfile::default();
        settings.active_profile_id = p.id.clone();
        settings.profiles.push(p);
        changed = true;
    }
    for p in &mut settings.profiles {
        if uuid::Uuid::parse_str(p.id.trim()).is_err() {
            let old_id = p.id.clone();
            let new_id = uuid::Uuid::new_v4().to_string();
            p.id = new_id.clone();
            if settings.active_profile_id == old_id {
                settings.active_profile_id = new_id;
            }
            changed = true;
        }
    }
    if !settings
        .profiles
        .iter()
        .any(|p| p.id == settings.active_profile_id)
    {
        settings.active_profile_id = settings.profiles[0].id.clone();
        changed = true;
    }
    if !matches!(settings.backdrop.as_str(), "mica" | "paper" | "next") {
        settings.backdrop = "mica".to_string();
        changed = true;
    }
    changed
}

fn load_settings_from_disk() -> AppSettings {
    let path = settings_file_path();
    if let Ok(raw) = fs::read_to_string(&path) {
        if let Ok(mut parsed) = serde_json::from_str::<AppSettings>(&raw) {
            if sanitize_profile_ids(&mut parsed) {
                let _ = persist_settings(&parsed);
            }
            return parsed;
        }
    }
    AppSettings::default()
}

fn persist_settings(settings: &AppSettings) -> Result<(), String> {
    let path = settings_file_path();
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let json = serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?;
    fs::write(&path, json).map_err(|e| e.to_string())
}

#[tauri::command]
fn get_settings(state: State<'_, AppState>) -> AppSettings {
    state.settings.lock().unwrap().clone()
}

#[tauri::command]
fn save_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    mut settings: AppSettings,
    is_dark: bool,
) -> Result<AppSettings, String> {
    sanitize_profile_ids(&mut settings);
    let _ = set_windows_autostart(settings.auto_start);
    persist_settings(&settings)?;
    *state.settings.lock().unwrap() = settings.clone();

    // Apply Win11 backdrop to all open windows live
    let mut effective_backdrop = settings.backdrop.clone();
    for label in ["main", "settings"] {
        if let Some(win) = app.get_webview_window(label) {
            effective_backdrop = apply_window_backdrop(&win, &settings.backdrop, is_dark);
        }
    }
    if let Some(main_win) = app.get_webview_window("main") {
        apply_main_window_layout(
            &main_win,
            &settings.window_size_mode,
            settings.window_lock_position,
        );
    }
    let _ = app.emit("settings-updated", settings.clone());
    let _ = app.emit(
        "appearance-preview",
        serde_json::json!({
            "backdrop": settings.backdrop,
            "effectiveBackdrop": effective_backdrop,
            "themeMode": settings.theme_mode,
            "accent": settings.accent,
            "hubIcon": settings.hub_icon,
            "isWin11": is_windows_11(),
        }),
    );
    Ok(settings)
}

#[tauri::command]
fn apply_backdrop_all(
    app: AppHandle,
    material: String,
    dark: bool,
    theme_mode: Option<String>,
    accent: Option<String>,
    hub_icon: Option<String>,
) -> serde_json::Value {
    let normalized = match material.as_str() {
        "paper" => "paper".to_string(),
        "next" => "next".to_string(),
        _ => "mica".to_string(),
    };
    let mut effective = normalized.clone();
    for label in ["main", "settings"] {
        if let Some(win) = app.get_webview_window(label) {
            effective = apply_window_backdrop(&win, &normalized, dark);
        }
    }
    let payload = serde_json::json!({
        "backdrop": normalized,
        "effectiveBackdrop": effective,
        "themeMode": theme_mode,
        "accent": accent,
        "hubIcon": hub_icon,
        "isWin11": is_windows_11(),
    });
    let _ = app.emit("appearance-preview", payload.clone());
    payload
}

#[tauri::command]
fn apply_main_window_mode(
    app: AppHandle,
    state: State<'_, AppState>,
    size_mode: String,
    lock_position: bool,
) {
    {
        let mut s = state.settings.lock().unwrap();
        s.window_size_mode = size_mode.clone();
        s.window_lock_position = lock_position;
        let _ = persist_settings(&s);
    }
    if let Some(main_win) = app.get_webview_window("main") {
        apply_main_window_layout(&main_win, &size_mode, lock_position);
    }
    let _ = app.emit(
        "window-layout-updated",
        serde_json::json!({
            "windowSizeMode": size_mode,
            "windowLockPosition": lock_position
        }),
    );
}

#[tauri::command]
fn get_pending_settings_tab(state: State<'_, AppState>) -> String {
    state.pending_settings_tab.lock().unwrap().clone()
}

/// IMPORTANT: Must be `async fn` so WebviewWindowBuilder::build() never runs synchronously
/// on the Windows UI thread (which deadlocks WebView2 initialization into a white screen),
/// and uses `WebviewUrl::App("index.html".into())` without query strings so Tauri's asset
/// resolver never percent-encodes `?` into a 404.
#[tauri::command]
async fn open_settings_window(
    app: AppHandle,
    state: State<'_, AppState>,
    tab: Option<String>,
    is_dark: Option<bool>,
) -> Result<(), String> {
    let tab_name = tab.unwrap_or_else(|| "network".to_string());
    *state.pending_settings_tab.lock().unwrap() = tab_name.clone();
    let settings = state.settings.lock().unwrap().clone();
    let dark = is_dark.unwrap_or(settings.theme_mode == "dark");

    if let Some(win) = app.get_webview_window("settings") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
        let _ = win.emit("settings-select-tab", tab_name);
        return Ok(());
    }

    let win = WebviewWindowBuilder::new(&app, "settings", WebviewUrl::App("index.html".into()))
        .title("设置 — Etier")
        .inner_size(620.0, 720.0)
        .min_inner_size(520.0, 560.0)
        .decorations(false)
        .transparent(true)
        .shadow(is_windows_11())
        .center()
        .build()
        .map_err(|e| e.to_string())?;

    if let Some(ic) = app.default_window_icon().cloned() {
        let _ = win.set_icon(ic);
    }

    let _ = apply_window_backdrop(&win, &settings.backdrop, dark);
    Ok(())
}

#[tauri::command]
fn get_core_overview(state: State<'_, AppState>) -> CoreOverview {
    let s = state.settings.lock().unwrap();
    scan_installed_cores(&s.custom_core_dir, &s.active_core_version)
}

#[tauri::command]
async fn check_core_releases(
    state: State<'_, AppState>,
    include_prerelease: Option<bool>,
) -> Result<Vec<RemoteRelease>, String> {
    let (mirror, channel) = {
        let s = state.settings.lock().unwrap();
        (s.core_mirror.clone(), s.core_channel.clone())
    };
    let pre = include_prerelease.unwrap_or(channel == "prerelease");
    fetch_remote_releases(&mirror, pre).await
}

#[tauri::command]
async fn install_core_version(
    app: AppHandle,
    state: State<'_, AppState>,
    tag: String,
    download_url: String,
    auto_switch: bool,
) -> Result<InstalledCore, String> {
    let custom_dir = state.settings.lock().unwrap().custom_core_dir.clone();
    let installed = download_and_install_core(&app, &custom_dir, &tag, &download_url).await?;

    if auto_switch {
        switch_core_internal(&app, &state, &installed.version).await?;
    }
    Ok(installed)
}

#[tauri::command]
async fn import_core_file(
    app: AppHandle,
    state: State<'_, AppState>,
    file_path: String,
    auto_switch: bool,
) -> Result<InstalledCore, String> {
    let custom_dir = state.settings.lock().unwrap().custom_core_dir.clone();
    let installed = import_local_core(&custom_dir, &file_path)?;
    if auto_switch {
        switch_core_internal(&app, &state, &installed.version).await?;
    }
    Ok(installed)
}

async fn switch_core_internal(
    app: &AppHandle,
    state: &State<'_, AppState>,
    version: &str,
) -> Result<(), String> {
    let (was_running, active_profile, updated_settings) = {
        let mut s = state.settings.lock().unwrap();
        s.active_core_version = version.to_string();
        persist_settings(&s)?;
        let snap = state.runner.get_snapshot();
        let prof = s
            .profiles
            .iter()
            .find(|p| p.id == s.active_profile_id)
            .cloned();
        (snap.running, prof, s.clone())
    };
    let _ = app.emit("settings-updated", updated_settings.clone());

    // Hot-swap running core without restarting or reinstalling the GUI!
    if was_running {
        if let Some(profile) = active_profile {
            let _ = state.runner.start(app, &updated_settings, &profile).await?;
        }
    }
    Ok(())
}

#[tauri::command]
async fn switch_core_version(
    app: AppHandle,
    state: State<'_, AppState>,
    version: String,
) -> Result<(), String> {
    switch_core_internal(&app, &state, &version).await
}

#[tauri::command]
fn remove_core_version(state: State<'_, AppState>, version: String) -> Result<(), String> {
    let s = state.settings.lock().unwrap();
    if s.active_core_version == version && state.runner.get_snapshot().running {
        return Err("该版本核心正在运行，请先停止或切换到其他版本后再删除".to_string());
    }
    delete_installed_core(&s.custom_core_dir, &version)
}

#[tauri::command]
fn open_core_directory(state: State<'_, AppState>) -> Result<(), String> {
    let custom_dir = state.settings.lock().unwrap().custom_core_dir.clone();
    let (core_root, _) = resolve_core_root(&custom_dir);
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(&core_root)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
async fn get_runner_status(app: AppHandle, state: State<'_, AppState>) -> Result<RunnerSnapshot, String> {
    let _ = state.runner.refresh_service_state(&app).await;
    Ok(state.runner.get_snapshot())
}

#[tauri::command]
async fn start_network(
    app: AppHandle,
    state: State<'_, AppState>,
    profile_id: Option<String>,
) -> Result<RunnerSnapshot, String> {
    let (settings, profile) = {
        let mut s = state.settings.lock().unwrap();
        if let Some(pid) = profile_id {
            if s.profiles.iter().any(|p| p.id == pid) {
                s.active_profile_id = pid;
                let _ = persist_settings(&s);
            }
        }
        let prof = s
            .profiles
            .iter()
            .find(|p| p.id == s.active_profile_id)
            .cloned()
            .ok_or_else(|| "未找到选中的网络配置档案".to_string())?;
        (s.clone(), prof)
    };
    let _ = app.emit("settings-updated", settings.clone());
    state.runner.start(&app, &settings, &profile).await
}

#[tauri::command]
async fn stop_network(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    state.runner.stop(&app).await
}

#[tauri::command]
fn get_logs(state: State<'_, AppState>) -> Vec<LogEntry> {
    state.runner.get_logs()
}

#[tauri::command]
fn clear_logs(state: State<'_, AppState>) {
    state.runner.clear_logs();
}

#[tauri::command]
async fn run_cli_diagnostic(
    state: State<'_, AppState>,
    subcommand: String,
) -> Result<String, String> {
    let allowed = ["node", "peer", "route", "connector", "stats", "stun", "vpn-portal"];
    if !allowed.contains(&subcommand.as_str()) {
        return Err("不支持的诊断子命令".to_string());
    }
    state.runner.run_cli_raw(&subcommand).await
}

#[tauri::command]
async fn ping_peer_ip(ip: String) -> Result<String, String> {
    ping_target(&ip).await
}

#[tauri::command]
fn export_profile_toml(profile: NetworkProfile) -> String {
    profile_to_toml(&profile)
}

#[tauri::command]
fn import_profile_toml(
    toml_str: String,
    base: Option<NetworkProfile>,
) -> Result<NetworkProfile, String> {
    parse_toml_to_profile(&toml_str, base)
}

#[tauri::command]
fn read_text_file(path: String) -> Result<String, String> {
    fs::read_to_string(&path).map_err(|e| format!("读取文件失败: {}", e))
}

#[tauri::command]
fn write_text_file(path: String, content: String) -> Result<(), String> {
    fs::write(&path, content).map_err(|e| format!("写入文件失败: {}", e))
}

#[tauri::command]
fn check_admin() -> bool {
    is_process_elevated()
}

#[tauri::command]
async fn check_service_status(app: AppHandle, state: State<'_, AppState>) -> Result<bool, String> {
    Ok(state.runner.refresh_service_state(&app).await)
}

#[tauri::command]
async fn install_service(app: AppHandle, state: State<'_, AppState>) -> Result<bool, String> {
    if is_process_elevated() {
        service_mode::run_install_service_cli()?;
    } else {
        service_mode::request_install_service_uac()?;
    }
    // Wait up to 8 seconds for Windows SCM to finish starting EtierService
    for _ in 0..16 {
        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
        if state.runner.refresh_service_state(&app).await {
            return Ok(true);
        }
    }
    Ok(state.runner.refresh_service_state(&app).await)
}

#[tauri::command]
async fn uninstall_service(app: AppHandle, state: State<'_, AppState>) -> Result<bool, String> {
    let _ = state.runner.stop(&app).await;
    if is_process_elevated() {
        service_mode::run_uninstall_service_cli()?;
    } else {
        service_mode::request_uninstall_service_uac()?;
    }
    for _ in 0..10 {
        tokio::time::sleep(std::time::Duration::from_millis(400)).await;
        if !state.runner.refresh_service_state(&app).await {
            return Ok(true);
        }
    }
    Ok(!state.runner.refresh_service_state(&app).await)
}

#[tauri::command]
fn restart_as_admin(app: AppHandle) -> Result<(), String> {
    relaunch_as_admin()?;
    app.exit(0);
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let initial_settings = load_settings_from_disk();
    let initial_backdrop = initial_settings.backdrop.clone();
    let initial_theme_dark = initial_settings.theme_mode == "dark";
    let initial_size_mode = initial_settings.window_size_mode.clone();
    let initial_lock_position = initial_settings.window_lock_position;
    let start_minimized = std::env::args().any(|a| a == "--minimized");
    let runner = Arc::new(EtRunner::new());
    let runner_for_exit = Arc::clone(&runner);

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(AppState {
            settings: Mutex::new(initial_settings),
            runner,
            pending_settings_tab: Mutex::new("network".to_string()),
        })
        .setup(move |app| {
            // Apply Win11 Mica/Acrylic, fixed 9:16 ratio & bottom-right dock before showing main window
            if let Some(win) = app.get_webview_window("main") {
                if let Some(ic) = app.default_window_icon().cloned() {
                    let _ = win.set_icon(ic);
                }
                let _ = apply_window_backdrop(&win, &initial_backdrop, initial_theme_dark);
                apply_main_window_layout(&win, &initial_size_mode, initial_lock_position);
                if !start_minimized {
                    let _ = win.show();
                    if initial_lock_position {
                        // Re-dock after show() so DWMWA_EXTENDED_FRAME_BOUNDS reflects exact visible frame
                        dock_window_bottom_right(&win);
                    }
                    let _ = win.set_focus();
                }
                let app_handle = app.handle().clone();
                win.on_window_event(move |event| {
                    if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                        let close_to_tray = app_handle
                            .state::<AppState>()
                            .settings
                            .lock()
                            .unwrap()
                            .close_to_tray;
                        if close_to_tray {
                            api.prevent_close();
                            if let Some(w) = app_handle.get_webview_window("main") {
                                let _ = w.hide();
                            }
                        }
                    }
                });
            }

            // Build native System Tray: Left-click opens main window; Right-click shows minimal menu (Open / Quit)
            let show_item = MenuItem::with_id(app, "show", "打开主窗口", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show_item, &quit_item])?;

            let tray_icon = app.default_window_icon().cloned();
            let mut tray_builder = TrayIconBuilder::new()
                .menu(&menu)
                .show_menu_on_left_click(false)
                .tooltip("Etier")
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => {
                        if let Some(w) = app.get_webview_window("main") {
                            let (mode, lock) = {
                                let st = app.state::<AppState>();
                                let s = st.settings.lock().unwrap();
                                (s.window_size_mode.clone(), s.window_lock_position)
                            };
                            if lock {
                                apply_main_window_layout(&w, &mode, true);
                            }
                            let _ = w.show();
                            let _ = w.unminimize();
                            if lock {
                                dock_window_bottom_right(&w);
                            }
                            let _ = w.set_focus();
                        }
                    }
                    "quit" => {
                        let handle = app.clone();
                        tauri::async_runtime::spawn(async move {
                            let st = handle.state::<AppState>();
                            let _ = st.runner.stop(&handle).await;
                            handle.exit(0);
                        });
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let app = tray.app_handle();
                        if let Some(w) = app.get_webview_window("main") {
                            let (mode, lock) = {
                                let st = app.state::<AppState>();
                                let s = st.settings.lock().unwrap();
                                (s.window_size_mode.clone(), s.window_lock_position)
                            };
                            if lock {
                                apply_main_window_layout(&w, &mode, true);
                            }
                            let _ = w.show();
                            let _ = w.unminimize();
                            if lock {
                                dock_window_bottom_right(&w);
                            }
                            let _ = w.set_focus();
                        }
                    }
                });

            if let Some(ic) = tray_icon {
                tray_builder = tray_builder.icon(ic);
            }
            let _ = tray_builder.build(app)?;

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_settings,
            save_settings,
            apply_backdrop_all,
            apply_main_window_mode,
            get_pending_settings_tab,
            open_settings_window,
            get_core_overview,
            check_core_releases,
            install_core_version,
            import_core_file,
            switch_core_version,
            remove_core_version,
            open_core_directory,
            get_runner_status,
            start_network,
            stop_network,
            get_logs,
            clear_logs,
            run_cli_diagnostic,
            ping_peer_ip,
            export_profile_toml,
            import_profile_toml,
            read_text_file,
            write_text_file,
            check_admin,
            check_service_status,
            install_service,
            uninstall_service,
            restart_as_admin,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Etier")
        .run(move |app, event| {
            if let tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit = event {
                let r = Arc::clone(&runner_for_exit);
                let h = app.clone();
                tauri::async_runtime::block_on(async move {
                    let _ = r.stop(&h).await;
                });
            }
        });
}
