pub mod gateway;
pub mod proxy;
pub mod shell_prefs;
pub mod updater;
pub mod window_state;

use crate::gateway::GatewayClient;
use crate::proxy::{start_proxy_stable, ProxyConfig};
use crate::updater::{CaduceusUpdater, HermesBackendUpdater};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::window::Color;
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;
use url::Url;

#[cfg(windows)]
#[link(name = "dwmapi")]
extern "system" {
    fn DwmSetWindowAttribute(
        hwnd: *mut std::ffi::c_void,
        dw_attribute: u32,
        pv_attribute: *const std::ffi::c_void,
        cb_attribute: u32,
    ) -> i32;
}

#[cfg(windows)]
fn apply_rounded_corners(window: &tauri::WebviewWindow) {
    const DWMWA_WINDOW_CORNER_PREFERENCE: u32 = 33;
    const DWMWCP_ROUND: u32 = 2;
    if let Ok(hwnd) = window.hwnd() {
        let pref = DWMWCP_ROUND;
        unsafe {
            let _ = DwmSetWindowAttribute(
                hwnd.0,
                DWMWA_WINDOW_CORNER_PREFERENCE,
                (&pref as *const u32).cast(),
                std::mem::size_of::<u32>() as u32,
            );
        }
    }
}

fn resolve_static_dir() -> Option<PathBuf> {
    if let Ok(env_dir) = std::env::var("HERMESBOT_STATIC_DIR") {
        let p = PathBuf::from(env_dir);
        if p.join("index.html").is_file() {
            return Some(p);
        }
    }

    #[cfg(debug_assertions)]
    {
        let mut candidates = Vec::new();
        if let Ok(cwd) = std::env::current_dir() {
            candidates.push(cwd.join("apps/desktop/dist-webapp"));
            candidates.push(cwd.join("../desktop/dist-webapp"));
            candidates.push(cwd.join("dist-webapp"));
        }
        if let Ok(exe) = std::env::current_exe() {
            if let Some(exe_dir) = exe.parent() {
                candidates.push(exe_dir.join("dist-webapp"));
                candidates.push(exe_dir.join("../desktop/dist-webapp"));
                candidates.push(exe_dir.join("../../desktop/dist-webapp"));
                candidates.push(exe_dir.join("../../../desktop/dist-webapp"));
            }
        }

        return candidates
            .into_iter()
            .find(|dir| dir.join("index.html").is_file());
    }

    #[cfg(not(debug_assertions))]
    {
        None
    }
}

pub fn run() {
    let gateway = Arc::new(GatewayClient::new());
    let dev_url = std::env::var("HERMESBOT_DEV_URL")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let static_dir = resolve_static_dir();
    let session_token = uuid::Uuid::new_v4().to_string();
    let app_slot: Arc<OnceLock<tauri::AppHandle>> = Arc::new(OnceLock::new());
    let updater = Arc::new(CaduceusUpdater::new());
    let backend_updater = Arc::new(HermesBackendUpdater::new());
    let loaded_shell_prefs = shell_prefs::load_shell_prefs();
    let close_to_tray = Arc::new(AtomicBool::new(loaded_shell_prefs.close_to_tray));
    let quitting = Arc::new(AtomicBool::new(false));
    let proxy_close_to_tray = close_to_tray.clone();
    let event_close_to_tray = close_to_tray.clone();
    let event_quitting = quitting.clone();
    let tray_quitting = quitting.clone();
    let tray_gateway = gateway.clone();
    let tray_updater = updater.clone();
    let tray_backend_updater = backend_updater.clone();

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.show();
                let _ = win.unminimize();
                let _ = win.set_focus();
            }
        }))
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(move |app| {
            let _ = app_slot.set(app.handle().clone());

            let proxy_port = tauri::async_runtime::block_on(async {
                let config = ProxyConfig {
                    gateway: gateway.clone(),
                    dev_url,
                    static_dir,
                    session_token,
                    app_handle: Some(app_slot.clone()),
                    updater: Some(updater.clone()),
                    backend_updater: Some(backend_updater.clone()),
                    close_to_tray: Some(proxy_close_to_tray),
                };
                let (port, _handle) = start_proxy_stable(config)
                    .await
                    .expect("failed to start Caduceus loopback proxy");
                port
            });

            let bg_gateway = gateway.clone();
            let bg_backend_updater = backend_updater.clone();
            tauri::async_runtime::spawn(async move {
                match bg_gateway.ensure_with_boot_retries().await {
                    Ok(_) => {
                        if let Ok(client) = reqwest::Client::builder()
                            .redirect(reqwest::redirect::Policy::none())
                            .build()
                        {
                            for delay in [0u64, 10, 25] {
                                if delay > 0 {
                                    tokio::time::sleep(Duration::from_secs(delay)).await;
                                }
                                let snap = bg_backend_updater.check(&bg_gateway, &client).await;
                                if snap.state != "error" {
                                    break;
                                }
                            }
                        }
                    }
                    Err(e) => {
                        crate::gateway::append_boot_log(&format!("startup ensure failed: {}", e));
                    }
                }
            });

            let app_origin = format!("http://127.0.0.1:{}", proxy_port);
            let app_url: Url = format!("{}/", app_origin)
                .parse()
                .expect("valid loopback url");

            let bg_app = app.handle().clone();
            let bg_updater = updater.clone();
            tauri::async_runtime::spawn(async move {
                for delay in [3u64, 10, 25] {
                    tokio::time::sleep(Duration::from_secs(delay)).await;
                    let snap = bg_updater.check(&bg_app).await;
                    if snap.state != "error" {
                        break;
                    }
                }
            });

            let allowed_origin = app_origin.clone();
            let app_handle_nav = app.handle().clone();
            let saved_state = window_state::load_window_state();
            let (init_width, init_height) = saved_state
                .as_ref()
                .and_then(window_state::validate_window_dimensions)
                .unwrap_or((1360.0, 860.0));

            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(app_url.clone()))
                .title("Caduceus")
                .inner_size(init_width, init_height)
                .min_inner_size(900.0, 620.0)
                .decorations(false)
                .shadow(true)
                .disable_drag_drop_handler()
                .background_color(Color(11, 11, 13, 255))
                .on_navigation(move |url| {
                    let s = url.as_str();
                    if s.starts_with(&allowed_origin) || s == "about:blank" {
                        return true;
                    }
                    if matches!(url.scheme(), "http" | "https" | "mailto") {
                        let _ = app_handle_nav.opener().open_url(s, None::<&str>);
                        return false;
                    }
                    false
                })
                .build()?;

            let monitors: Vec<(i32, i32, u32, u32)> = window
                .available_monitors()
                .unwrap_or_default()
                .into_iter()
                .map(|m| {
                    let pos = m.position();
                    let size = m.size();
                    (pos.x, pos.y, size.width, size.height)
                })
                .collect();

            if let Some(validated) = saved_state
                .as_ref()
                .and_then(|s| window_state::validate_window_bounds(s, &monitors))
            {
                if let Some((x, y)) = validated.position {
                    let _ = window.set_position(tauri::PhysicalPosition::new(x, y));
                } else {
                    let _ = window.center();
                }
                if validated.maximized {
                    let _ = window.maximize();
                }
            } else {
                let _ = window.center();
            }

            #[cfg(windows)]
            apply_rounded_corners(&window);

            let tracked_state = Arc::new(Mutex::new((saved_state, Instant::now())));
            let win_for_events = window.clone();
            window.on_window_event(move |event| match event {
                tauri::WindowEvent::Resized(_) | tauri::WindowEvent::Moved(_) => {
                    if win_for_events.is_minimized().unwrap_or(false) {
                        return;
                    }
                    let is_maximized = win_for_events.is_maximized().unwrap_or(false);
                    let mut guard = match tracked_state.lock() {
                        Ok(g) => g,
                        Err(_) => return,
                    };
                    let updated = if is_maximized {
                        let mut prev = guard.0.clone().unwrap_or(window_state::SavedWindowState {
                            width: init_width,
                            height: init_height,
                            x: 0,
                            y: 0,
                            maximized: true,
                        });
                        prev.maximized = true;
                        prev
                    } else {
                        let scale = win_for_events.scale_factor().unwrap_or(1.0);
                        let Ok(size) = win_for_events.inner_size() else {
                            return;
                        };
                        let Ok(pos) = win_for_events.outer_position() else {
                            return;
                        };
                        let logical = size.to_logical::<f64>(scale);
                        window_state::SavedWindowState {
                            width: logical.width,
                            height: logical.height,
                            x: pos.x,
                            y: pos.y,
                            maximized: false,
                        }
                    };
                    let valid = window_state::validate_window_dimensions(&updated).is_some();
                    if valid {
                        guard.0 = Some(updated.clone());
                        if guard.1.elapsed() >= Duration::from_secs(1) {
                            let _ = window_state::save_window_state(&updated);
                            guard.1 = Instant::now();
                        }
                    }
                }
                tauri::WindowEvent::CloseRequested { api, .. } => {
                    let mut guard = match tracked_state.lock() {
                        Ok(g) => g,
                        Err(_) => return,
                    };
                    if !win_for_events.is_minimized().unwrap_or(false) {
                        let is_maximized = win_for_events.is_maximized().unwrap_or(false);
                        if is_maximized {
                            if let Some(ref mut prev) = guard.0 {
                                prev.maximized = true;
                            }
                        } else if let (Ok(size), Ok(pos)) = (
                            win_for_events.inner_size(),
                            win_for_events.outer_position(),
                        ) {
                            let scale = win_for_events.scale_factor().unwrap_or(1.0);
                            let logical = size.to_logical::<f64>(scale);
                            let candidate = window_state::SavedWindowState {
                                width: logical.width,
                                height: logical.height,
                                x: pos.x,
                                y: pos.y,
                                maximized: false,
                            };
                            if window_state::validate_window_dimensions(&candidate).is_some() {
                                guard.0 = Some(candidate);
                            }
                        }
                    }
                    if let Some(snapshot) = guard.0.clone() {
                        if window_state::validate_window_dimensions(&snapshot).is_some() {
                            let _ = window_state::save_window_state(&snapshot);
                            guard.1 = Instant::now();
                        }
                    }
                    if event_close_to_tray.load(Ordering::Relaxed)
                        && !event_quitting.load(Ordering::Relaxed)
                    {
                        api.prevent_close();
                        let _ = win_for_events.hide();
                    }
                }
                _ => {}
            });

            let show_item = MenuItem::with_id(app, "show", "Show Caduceus", true, None::<&str>)?;
            let new_chat_item = MenuItem::with_id(app, "new-chat", "New Chat", true, None::<&str>)?;
            let sep_1 = PredefinedMenuItem::separator(app)?;
            let check_updates_item =
                MenuItem::with_id(app, "check-updates", "Check for Updates", true, None::<&str>)?;
            let restart_backend_item =
                MenuItem::with_id(app, "restart-backend", "Restart Backend", true, None::<&str>)?;
            let sep_2 = PredefinedMenuItem::separator(app)?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit Caduceus", true, None::<&str>)?;
            let tray_menu = Menu::with_items(
                app,
                &[
                    &show_item,
                    &new_chat_item,
                    &sep_1,
                    &check_updates_item,
                    &restart_backend_item,
                    &sep_2,
                    &quit_item,
                ],
            )?;

            let mut tray_builder = TrayIconBuilder::new()
                .menu(&tray_menu)
                .tooltip("Caduceus")
                .on_menu_event(move |app, event| match event.id.as_ref() {
                    "show" => {
                        if let Some(win) = app.get_webview_window("main") {
                            let _ = win.show();
                            let _ = win.unminimize();
                            let _ = win.set_focus();
                        }
                    }
                    "new-chat" => {
                        if let Some(win) = app.get_webview_window("main") {
                            let _ = win.show();
                            let _ = win.unminimize();
                            let _ = win.set_focus();
                            let _ = win.eval(
                                "window.dispatchEvent(new CustomEvent('caduceus:new-chat'))",
                            );
                        }
                    }
                    "check-updates" => {
                        if let Some(win) = app.get_webview_window("main") {
                            let _ = win.show();
                            let _ = win.unminimize();
                            let _ = win.set_focus();
                        }
                        let app_handle = app.clone();
                        let u = tray_updater.clone();
                        let bu = tray_backend_updater.clone();
                        let gw = tray_gateway.clone();
                        tauri::async_runtime::spawn(async move {
                            let _ = u.check(&app_handle).await;
                            if let Ok(client) = reqwest::Client::builder()
                                .redirect(reqwest::redirect::Policy::none())
                                .build()
                            {
                                let _ = bu.check(&gw, &client).await;
                            }
                        });
                    }
                    "restart-backend" => {
                        let gw = tray_gateway.clone();
                        tauri::async_runtime::spawn(async move {
                            let _ = gw.restart_owner(false).await;
                        });
                    }
                    "quit" => {
                        tray_quitting.store(true, Ordering::Relaxed);
                        app.exit(0);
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
                        if let Some(win) = tray.app_handle().get_webview_window("main") {
                            let _ = win.show();
                            let _ = win.unminimize();
                            let _ = win.set_focus();
                        }
                    }
                });

            if let Some(icon) = app.default_window_icon().cloned() {
                tray_builder = tray_builder.icon(icon);
            }
            tray_builder.build(app)?;

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Caduceus");
}
