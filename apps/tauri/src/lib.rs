pub mod gateway;
pub mod proxy;
pub mod updater;

use crate::gateway::GatewayClient;
use crate::proxy::{start_proxy_stable, ProxyConfig};
use crate::updater::{CaduceusUpdater, HermesBackendUpdater};
use std::path::PathBuf;
use std::sync::{Arc, OnceLock};
use std::time::Duration;
use tauri::menu::{Menu, MenuItem};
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

    tauri::Builder::default()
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
                };
                let (port, _handle) = start_proxy_stable(config)
                    .await
                    .expect("failed to start Caduceus loopback proxy");
                port
            });

            let bg_gateway = gateway.clone();
            let bg_backend_updater = backend_updater.clone();
            tauri::async_runtime::spawn(async move {
                if bg_gateway.ensure_with_boot_retries().await.is_ok() {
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

            let _window = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(app_url.clone()))
                .title("Caduceus")
                .inner_size(1360.0, 860.0)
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

            #[cfg(windows)]
            apply_rounded_corners(&_window);

            let show_item = MenuItem::with_id(app, "show", "Show Caduceus", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit Caduceus", true, None::<&str>)?;
            let tray_menu = Menu::with_items(app, &[&show_item, &quit_item])?;

            let mut tray_builder = TrayIconBuilder::new()
                .menu(&tray_menu)
                .tooltip("Caduceus")
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => {
                        if let Some(win) = app.get_webview_window("main") {
                            let _ = win.show();
                            let _ = win.unminimize();
                            let _ = win.set_focus();
                        }
                    }
                    "quit" => {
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
