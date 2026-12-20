use crate::gateway::{strip_verbatim_prefix, GatewayClient};
use crate::shell_prefs::{save_shell_prefs, SavedShellPrefs};
use crate::updater::{
    CaduceusUpdateState, CaduceusUpdater, HermesBackendUpdateState, HermesBackendUpdater,
};
use axum::body::{to_bytes, Body};
use axum::extract::ws::{Message as AxumWsMessage, WebSocket, WebSocketUpgrade};
use axum::extract::{DefaultBodyLimit, FromRequestParts, Multipart, Query, Request, State};
use axum::http::header::{HeaderName, HeaderValue, AUTHORIZATION, CACHE_CONTROL, CONTENT_TYPE, ORIGIN};
use axum::http::{HeaderMap, Method, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{any, get, post};
use axum::Router;
use futures_util::{stream, SinkExt, StreamExt};
use serde::Deserialize;
use std::collections::HashMap;
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant, SystemTime};
use tauri::Manager;
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;
use tokio::net::TcpListener;
use tokio::sync::RwLock;
use tokio::task::JoinHandle;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::Message as TungWsMessage;
use url::Url;

const MAX_BATCH_BODY_BYTES: usize = 8 * 1024;
const MAX_BATCH_TICKETS: usize = 64;
const MAX_API_BODY_BYTES: usize = 64 * 1024 * 1024;
const MAX_CONTROL_BODY_BYTES: usize = 4 * 1024;
const MAX_CHAT_FILE_UPLOAD_BYTES: usize = 16 * 1024 * 1024;
const MAX_FILE_UPLOAD_MULTIPART_BYTES: usize = 20 * 1024 * 1024;
const UPLOAD_RETENTION_SECS: u64 = 7 * 24 * 60 * 60;
const TICKET_TTL_SECONDS: u32 = 30;
const FANOUT_CONCURRENCY: usize = 8;
const PROFILES_CACHE_TTL: Duration = Duration::from_secs(8);
pub const DEFAULT_PROXY_PORT: u16 = 19420;
const FALLBACK_PROXY_PORT_END: u16 = 19429;

#[derive(Clone)]
pub struct ProxyConfig {
    pub gateway: Arc<GatewayClient>,
    pub dev_url: Option<String>,
    pub static_dir: Option<PathBuf>,
    pub session_token: String,
    pub app_handle: Option<Arc<OnceLock<tauri::AppHandle>>>,
    pub updater: Option<Arc<CaduceusUpdater>>,
    pub backend_updater: Option<Arc<HermesBackendUpdater>>,
    pub close_to_tray: Option<Arc<AtomicBool>>,
}

#[derive(Clone)]
struct ProxyState {
    config: ProxyConfig,
    http_client: reqwest::Client,
    profiles_cache: Arc<RwLock<Option<(Instant, Vec<String>)>>>,
    local_file_ticket: String,
    bound_port: Arc<OnceLock<u16>>,
    #[cfg(test)]
    hermes_home_override: Option<PathBuf>,
}

async fn bind_loopback_listener(preferred_ports: &[u16]) -> Result<TcpListener, String> {
    for &port in preferred_ports {
        if let Ok(listener) = TcpListener::bind(("127.0.0.1", port)).await {
            return Ok(listener);
        }
    }
    TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|e| format!("failed to bind loopback proxy: {}", e))
}

pub async fn start_proxy(config: ProxyConfig) -> Result<(u16, JoinHandle<()>), String> {
    start_proxy_with_ports(config, &[]).await
}

pub async fn start_proxy_stable(config: ProxyConfig) -> Result<(u16, JoinHandle<()>), String> {
    let ports: Vec<u16> = (DEFAULT_PROXY_PORT..=FALLBACK_PROXY_PORT_END).collect();
    start_proxy_with_ports(config, &ports).await
}

async fn start_proxy_with_ports(
    config: ProxyConfig,
    preferred_ports: &[u16],
) -> Result<(u16, JoinHandle<()>), String> {
    let listener = bind_loopback_listener(preferred_ports).await?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("failed to read proxy addr: {}", e))?
        .port();

    let http_client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| format!("failed to build http client: {}", e))?;

    let bound_port = Arc::new(OnceLock::new());
    let _ = bound_port.set(port);

    let state = Arc::new(ProxyState {
        config,
        http_client,
        profiles_cache: Arc::new(RwLock::new(None)),
        local_file_ticket: uuid::Uuid::new_v4().to_string(),
        bound_port,
        #[cfg(test)]
        hermes_home_override: None,
    });

    let app = build_proxy_router(state);

    let handle = tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });

    Ok((port, handle))
}

fn constant_time_eq(a: &str, b: &str) -> bool {
    let ab = a.as_bytes();
    let bb = b.as_bytes();
    if ab.len() != bb.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in ab.iter().zip(bb.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn has_valid_session_token(headers: &HeaderMap, expected: &str) -> bool {
    if expected.is_empty() {
        return false;
    }
    if let Some(val) = headers
        .get("x-hermes-session-token")
        .and_then(|v| v.to_str().ok())
    {
        if constant_time_eq(val.trim(), expected) {
            return true;
        }
    }
    if let Some(auth) = headers.get(AUTHORIZATION).and_then(|v| v.to_str().ok()) {
        let mut parts = auth.splitn(2, ' ');
        if let (Some(scheme), Some(token)) = (parts.next(), parts.next()) {
            if scheme.eq_ignore_ascii_case("bearer") && constant_time_eq(token.trim(), expected) {
                return true;
            }
        }
    }
    false
}

fn parse_loopback_host_port(host: &str) -> Option<u16> {
    let trimmed = host.trim();
    if let Some(port_str) = trimmed.strip_prefix("127.0.0.1:") {
        return port_str.parse::<u16>().ok();
    }
    if let Some(port_str) = trimmed.strip_prefix("localhost:") {
        return port_str.parse::<u16>().ok();
    }
    None
}

fn is_allowed_loopback_origin(
    origin: &str,
    bound_port: Option<u16>,
    host_header: Option<&str>,
) -> bool {
    let Ok(parsed) = Url::parse(origin.trim()) else {
        return false;
    };
    if parsed.scheme() != "http" {
        return false;
    }
    if !matches!(parsed.host_str(), Some("127.0.0.1") | Some("localhost")) {
        return false;
    }
    if !matches!(parsed.path(), "" | "/") || parsed.query().is_some() || parsed.fragment().is_some()
    {
        return false;
    }
    let Some(origin_port) = parsed.port_or_known_default() else {
        return false;
    };
    let expected_port = bound_port.or_else(|| host_header.and_then(parse_loopback_host_port));
    expected_port == Some(origin_port)
}

fn csrf_forbidden_response() -> Response {
    let payload = serde_json::json!({
        "error": "Forbidden: missing or invalid session token"
    });
    Response::builder()
        .status(StatusCode::FORBIDDEN)
        .header(CONTENT_TYPE, "application/json")
        .header(CACHE_CONTROL, "no-store")
        .body(Body::from(payload.to_string()))
        .unwrap_or_else(|_| StatusCode::FORBIDDEN.into_response())
}

async fn enforce_local_csrf(
    State(state): State<Arc<ProxyState>>,
    req: Request,
    next: Next,
) -> Response {
    if has_valid_session_token(req.headers(), &state.config.session_token) {
        return next.run(req).await;
    }

    let is_safe_method = matches!(*req.method(), Method::GET | Method::HEAD | Method::OPTIONS);
    if !is_safe_method {
        return csrf_forbidden_response();
    }

    let sec_fetch_site = req
        .headers()
        .get("sec-fetch-site")
        .and_then(|v| v.to_str().ok());
    if sec_fetch_site
        .map(|s| s.eq_ignore_ascii_case("cross-site"))
        .unwrap_or(false)
    {
        return csrf_forbidden_response();
    }

    if let Some(origin) = req.headers().get(ORIGIN).and_then(|v| v.to_str().ok()) {
        let host = req.headers().get("host").and_then(|v| v.to_str().ok());
        if !is_allowed_loopback_origin(origin, state.bound_port.get().copied(), host) {
            return csrf_forbidden_response();
        }
    }

    next.run(req).await
}

fn build_proxy_router(state: Arc<ProxyState>) -> Router {
    let protected = Router::new()
        .route("/__hermesbot/window/start-drag", post(handle_window_start_drag))
        .route("/__hermesbot/window/minimize", post(handle_window_minimize))
        .route(
            "/__hermesbot/window/toggle-maximize",
            post(handle_window_toggle_maximize),
        )
        .route("/__hermesbot/window/close", post(handle_window_close))
        .route("/__hermesbot/window/focus", post(handle_window_focus))
        .route("/__hermesbot/window/state", get(handle_window_state))
        .route(
            "/__hermesbot/shell/prefs",
            get(handle_shell_prefs_get).post(handle_shell_prefs_post),
        )
        .route("/__hermesbot/notify", post(handle_notify))
        .route("/__hermesbot/open-external", post(handle_open_external))
        .route("/__hermesbot/reveal-logs", post(handle_reveal_logs))
        .route("/__hermesbot/dialog/pick-folder", post(handle_pick_folder))
        .route("/__hermesbot/gateway/status", get(handle_gateway_status))
        .route("/__hermesbot/gateway/ensure", post(handle_gateway_ensure))
        .route("/__hermesbot/gateway/restart", post(handle_gateway_restart))
        .route("/__hermesbot/gateway/recheck", post(handle_gateway_recheck))
        .route("/__hermesbot/app/update/status", get(handle_app_update_status))
        .route("/__hermesbot/app/update/check", post(handle_app_update_check))
        .route(
            "/__hermesbot/app/update/install",
            post(handle_app_update_install),
        )
        .route(
            "/__hermesbot/backend/update/status",
            get(handle_backend_update_status),
        )
        .route(
            "/__hermesbot/backend/update/check",
            post(handle_backend_update_check),
        )
        .route(
            "/api/chat/file-upload",
            post(handle_local_file_upload)
                .layer(DefaultBodyLimit::max(MAX_FILE_UPLOAD_MULTIPART_BYTES)),
        )
        .route("/api/files/ticket", post(handle_local_files_ticket))
        .route("/api/webapp/socket-ticket", post(handle_socket_ticket))
        .route("/api", any(handle_api))
        .route("/api/{*rest}", any(handle_api))
        .route_layer(middleware::from_fn_with_state(
            state.clone(),
            enforce_local_csrf,
        ));

    Router::new()
        .merge(protected)
        .fallback(any(handle_frontend))
        .with_state(state)
}

fn main_window(state: &ProxyState) -> Option<tauri::WebviewWindow> {
    state
        .config
        .app_handle
        .as_ref()
        .and_then(|slot| slot.get())
        .and_then(|app| app.get_webview_window("main"))
}

async fn handle_window_start_drag(State(state): State<Arc<ProxyState>>) -> Response {
    if let Some(win) = main_window(&state) {
        let _ = win.start_dragging();
    }
    json_ok(serde_json::json!({ "ok": true }))
}

async fn handle_window_minimize(State(state): State<Arc<ProxyState>>) -> Response {
    if let Some(win) = main_window(&state) {
        let _ = win.minimize();
    }
    json_ok(serde_json::json!({ "ok": true }))
}

async fn handle_window_toggle_maximize(State(state): State<Arc<ProxyState>>) -> Response {
    let mut maximized = false;
    if let Some(win) = main_window(&state) {
        let is_max = win.is_maximized().unwrap_or(false);
        if is_max {
            let _ = win.unmaximize();
            maximized = false;
        } else {
            let _ = win.maximize();
            maximized = true;
        }
    }
    json_ok(serde_json::json!({ "maximized": maximized }))
}

async fn handle_window_close(State(state): State<Arc<ProxyState>>) -> Response {
    if let Some(win) = main_window(&state) {
        let _ = win.close();
    }
    json_ok(serde_json::json!({ "ok": true }))
}

async fn handle_window_state(State(state): State<Arc<ProxyState>>) -> Response {
    let maximized = main_window(&state)
        .and_then(|win| win.is_maximized().ok())
        .unwrap_or(false);
    json_ok(serde_json::json!({ "maximized": maximized }))
}

async fn handle_window_focus(State(state): State<Arc<ProxyState>>) -> Response {
    if let Some(win) = main_window(&state) {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
    json_ok(serde_json::json!({ "ok": true }))
}

fn current_shell_prefs_json(state: &ProxyState) -> serde_json::Value {
    let close_to_tray = state
        .config
        .close_to_tray
        .as_ref()
        .map(|flag| flag.load(Ordering::Relaxed))
        .unwrap_or(false);
    let app = state.config.app_handle.as_ref().and_then(|slot| slot.get());
    let launch_at_login_supported = app.is_some();
    let launch_at_login = app
        .and_then(|a| a.autolaunch().is_enabled().ok())
        .unwrap_or(false);
    serde_json::json!({
        "closeToTray": close_to_tray,
        "launchAtLogin": launch_at_login,
        "launchAtLoginSupported": launch_at_login_supported,
    })
}

async fn handle_shell_prefs_get(State(state): State<Arc<ProxyState>>) -> Response {
    json_ok(current_shell_prefs_json(&state))
}

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct ShellPrefsPatchBody {
    #[serde(default)]
    close_to_tray: Option<bool>,
    #[serde(default)]
    launch_at_login: Option<bool>,
}

async fn handle_shell_prefs_post(
    State(state): State<Arc<ProxyState>>,
    body: Body,
) -> Response {
    let raw = match to_bytes(body, MAX_CONTROL_BODY_BYTES).await {
        Ok(b) => b,
        Err(_) => return json_error(StatusCode::PAYLOAD_TOO_LARGE, "Request body too large"),
    };
    let patch: ShellPrefsPatchBody = if raw.is_empty() {
        ShellPrefsPatchBody::default()
    } else {
        match serde_json::from_slice(&raw) {
            Ok(v) => v,
            Err(_) => return json_error(StatusCode::BAD_REQUEST, "Invalid JSON payload"),
        }
    };
    if let Some(enabled) = patch.close_to_tray {
        if let Some(flag) = &state.config.close_to_tray {
            flag.store(enabled, Ordering::Relaxed);
        }
        if state.config.app_handle.is_some() {
            let _ = save_shell_prefs(&SavedShellPrefs {
                close_to_tray: enabled,
            });
        }
    }
    if let Some(enabled) = patch.launch_at_login {
        if let Some(app) = state.config.app_handle.as_ref().and_then(|slot| slot.get()) {
            let res = if enabled {
                app.autolaunch().enable()
            } else {
                app.autolaunch().disable()
            };
            if let Err(err) = res {
                let mut obj = current_shell_prefs_json(&state);
                if let Some(map) = obj.as_object_mut() {
                    map.insert("error".to_string(), serde_json::Value::String(err.to_string()));
                }
                return json_ok(obj);
            }
        }
    }
    json_ok(current_shell_prefs_json(&state))
}

#[derive(Debug, Deserialize)]
struct NotifyBody {
    title: String,
    #[serde(default)]
    body: Option<String>,
}

async fn handle_notify(State(state): State<Arc<ProxyState>>, body: Body) -> Response {
    let raw = match to_bytes(body, MAX_CONTROL_BODY_BYTES).await {
        Ok(b) => b,
        Err(_) => return json_error(StatusCode::PAYLOAD_TOO_LARGE, "Request body too large"),
    };
    let parsed: NotifyBody = match serde_json::from_slice(&raw) {
        Ok(v) => v,
        Err(_) => return json_error(StatusCode::BAD_REQUEST, "Invalid JSON payload"),
    };
    let title = parsed.title.trim();
    if title.is_empty() {
        return json_error(StatusCode::BAD_REQUEST, "Notification title must not be empty");
    }
    if let Some(app) = state.config.app_handle.as_ref().and_then(|slot| slot.get()) {
        let mut builder = app.notification().builder().title(title);
        if let Some(text) = parsed.body.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            builder = builder.body(text);
        }
        if let Err(err) = builder.show() {
            return json_ok(serde_json::json!({
                "ok": false,
                "error": err.to_string(),
            }));
        }
    }
    json_ok(serde_json::json!({ "ok": true }))
}

async fn handle_gateway_status(State(state): State<Arc<ProxyState>>) -> Response {
    let status = state.config.gateway.boot_status().await;
    json_ok(serde_json::to_value(status).unwrap_or_else(|_| serde_json::json!({})))
}

async fn handle_gateway_ensure(State(state): State<Arc<ProxyState>>) -> Response {
    let (should_spawn, status) = state.config.gateway.begin_boot_if_needed().await;
    if should_spawn {
        let gateway = state.config.gateway.clone();
        tokio::spawn(async move {
            let _ = gateway.ensure_with_boot_retries().await;
        });
    }
    json_ok(serde_json::to_value(status).unwrap_or_else(|_| serde_json::json!({})))
}

#[derive(Debug, Deserialize, Default)]
struct GatewayRestartBody {
    #[serde(default)]
    force: bool,
}

async fn handle_gateway_restart(
    State(state): State<Arc<ProxyState>>,
    body: Body,
) -> Response {
    let raw = match to_bytes(body, MAX_CONTROL_BODY_BYTES).await {
        Ok(b) => b,
        Err(_) => return json_error(StatusCode::PAYLOAD_TOO_LARGE, "Request body too large"),
    };
    let force = if raw.is_empty() {
        false
    } else {
        serde_json::from_slice::<GatewayRestartBody>(&raw)
            .map(|b| b.force)
            .unwrap_or(false)
    };
    match state.config.gateway.restart_owner(force).await {
        Ok(status) => {
            if status.state == "ready" && !status.stale_restart_required {
                if let Some(updater) = state.config.backend_updater.clone() {
                    let gateway = state.config.gateway.clone();
                    let http_client = state.http_client.clone();
                    tokio::spawn(async move {
                        let _ = updater.check(&gateway, &http_client).await;
                    });
                }
            }
            json_ok(serde_json::to_value(status).unwrap_or_else(|_| serde_json::json!({})))
        }
        Err(e) => json_error(StatusCode::BAD_GATEWAY, &e),
    }
}

#[derive(Debug, Deserialize, Default)]
struct GatewayRecheckBody {
    #[serde(default)]
    force: bool,
}

async fn handle_gateway_recheck(
    State(state): State<Arc<ProxyState>>,
    body: Body,
) -> Response {
    let raw = match to_bytes(body, MAX_CONTROL_BODY_BYTES).await {
        Ok(b) => b,
        Err(_) => return json_error(StatusCode::PAYLOAD_TOO_LARGE, "Request body too large"),
    };
    let force = if raw.is_empty() {
        false
    } else {
        serde_json::from_slice::<GatewayRecheckBody>(&raw)
            .map(|b| b.force)
            .unwrap_or(false)
    };
    let (status, reconnected) = state
        .config
        .gateway
        .recheck_health(&state.http_client, force)
        .await;
    let mut obj = serde_json::to_value(status).unwrap_or_else(|_| serde_json::json!({}));
    if let Some(map) = obj.as_object_mut() {
        map.insert("reconnected".to_string(), serde_json::Value::Bool(reconnected));
    }
    json_ok(obj)
}

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct PickFolderBody {
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    default_path: Option<String>,
    #[serde(default)]
    multiple: Option<bool>,
}

async fn handle_pick_folder(
    State(state): State<Arc<ProxyState>>,
    body: Body,
) -> Response {
    let raw = match to_bytes(body, MAX_CONTROL_BODY_BYTES).await {
        Ok(b) => b,
        Err(_) => return json_error(StatusCode::PAYLOAD_TOO_LARGE, "Request body too large"),
    };
    let req: PickFolderBody = if raw.is_empty() {
        PickFolderBody::default()
    } else {
        match serde_json::from_slice(&raw) {
            Ok(v) => v,
            Err(_) => return json_error(StatusCode::BAD_REQUEST, "Invalid JSON payload"),
        }
    };
    let Some(app) = state.config.app_handle.as_ref().and_then(|slot| slot.get()) else {
        return json_ok(serde_json::json!({ "paths": [] }));
    };

    let mut builder = app.dialog().file();
    if let Some(title) = req.title.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        builder = builder.set_title(title);
    }
    if let Some(default_path) = req
        .default_path
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        builder = builder.set_directory(default_path);
    }

    let (tx, rx) = tokio::sync::oneshot::channel::<Vec<String>>();
    if req.multiple.unwrap_or(true) {
        builder.pick_folders(move |picked| {
            let paths = picked
                .unwrap_or_default()
                .into_iter()
                .map(|p| match p.into_path() {
                    Ok(path) => path.to_string_lossy().into_owned(),
                    Err(fp) => fp.to_string(),
                })
                .collect();
            let _ = tx.send(paths);
        });
    } else {
        builder.pick_folder(move |picked| {
            let paths = picked
                .into_iter()
                .map(|p| match p.into_path() {
                    Ok(path) => path.to_string_lossy().into_owned(),
                    Err(fp) => fp.to_string(),
                })
                .collect();
            let _ = tx.send(paths);
        });
    }

    let paths = rx.await.unwrap_or_default();
    json_ok(serde_json::json!({ "paths": paths }))
}

async fn handle_backend_update_status(State(state): State<Arc<ProxyState>>) -> Response {
    let snap = state
        .config
        .backend_updater
        .as_ref()
        .map(|u| u.snapshot())
        .unwrap_or_else(HermesBackendUpdateState::initial);
    json_ok(serde_json::to_value(snap).unwrap_or_else(|_| serde_json::json!({})))
}

async fn handle_backend_update_check(State(state): State<Arc<ProxyState>>) -> Response {
    let Some(updater) = state.config.backend_updater.as_ref() else {
        return json_ok(
            serde_json::to_value(HermesBackendUpdateState::initial())
                .unwrap_or_else(|_| serde_json::json!({})),
        );
    };
    let snap = updater
        .check(&state.config.gateway, &state.http_client)
        .await;
    json_ok(serde_json::to_value(snap).unwrap_or_else(|_| serde_json::json!({})))
}

async fn handle_app_update_status(State(state): State<Arc<ProxyState>>) -> Response {
    let snap = state
        .config
        .updater
        .as_ref()
        .map(|u| u.snapshot())
        .unwrap_or_else(CaduceusUpdateState::initial);
    json_ok(serde_json::to_value(snap).unwrap_or_else(|_| serde_json::json!({})))
}

async fn handle_app_update_check(State(state): State<Arc<ProxyState>>) -> Response {
    let Some(updater) = state.config.updater.as_ref() else {
        return json_ok(
            serde_json::to_value(CaduceusUpdateState::initial())
                .unwrap_or_else(|_| serde_json::json!({})),
        );
    };
    let Some(app) = state.config.app_handle.as_ref().and_then(|slot| slot.get()) else {
        let mut snap = updater.snapshot();
        snap.state = "error".to_string();
        snap.error = Some("Desktop app handle unavailable".to_string());
        return json_ok(serde_json::to_value(snap).unwrap_or_else(|_| serde_json::json!({})));
    };
    let snap = updater.check(app).await;
    json_ok(serde_json::to_value(snap).unwrap_or_else(|_| serde_json::json!({})))
}

async fn handle_app_update_install(State(state): State<Arc<ProxyState>>) -> Response {
    let Some(updater) = state.config.updater.as_ref() else {
        return json_error(StatusCode::SERVICE_UNAVAILABLE, "Updater unavailable");
    };
    let Some(app) = state
        .config
        .app_handle
        .as_ref()
        .and_then(|slot| slot.get())
        .cloned()
    else {
        return json_error(StatusCode::SERVICE_UNAVAILABLE, "Desktop app handle unavailable");
    };
    let snap = updater.install(app).await;
    json_ok(serde_json::to_value(snap).unwrap_or_else(|_| serde_json::json!({})))
}

#[derive(Debug, Deserialize)]
struct OpenExternalBody {
    url: String,
}

pub fn validate_external_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("URL must not be empty".to_string());
    }
    let parsed = Url::parse(trimmed).map_err(|_| "Invalid URL".to_string())?;
    if !matches!(parsed.scheme(), "http" | "https" | "mailto") {
        return Err("Unsupported URL scheme".to_string());
    }
    Ok(parsed.to_string())
}

fn resolve_hermes_home() -> Option<PathBuf> {
    std::env::var_os("HERMES_HOME")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .or_else(|| {
            #[cfg(windows)]
            {
                std::env::var_os("LOCALAPPDATA")
                    .filter(|v| !v.is_empty())
                    .map(|base| PathBuf::from(base).join("hermes"))
            }
            #[cfg(not(windows))]
            {
                std::env::var_os("HOME")
                    .filter(|v| !v.is_empty())
                    .map(|base| PathBuf::from(base).join(".hermes"))
            }
        })
}

fn resolve_hermes_logs_dir() -> Option<PathBuf> {
    let home = resolve_hermes_home()?;
    let logs = home.join("logs");
    if logs.exists() {
        Some(logs)
    } else {
        Some(home)
    }
}

fn is_safe_upload_profile_name(name: &str) -> bool {
    if name.is_empty() || name == "." || name == ".." {
        return false;
    }
    !name
        .chars()
        .any(|c| matches!(c, '/' | '\\' | ':' | '\0') || c.is_control())
}

fn sanitize_ascii_run(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut prev_dash = false;
    for ch in input.chars() {
        if ch.is_ascii_alphanumeric() || matches!(ch, '.' | '_' | '-') {
            out.push(ch);
            prev_dash = false;
        } else if !prev_dash {
            out.push('-');
            prev_dash = true;
        }
    }
    out
}

pub fn sanitize_upload_filename(raw: Option<&str>) -> String {
    let base = raw
        .unwrap_or("")
        .split(['/', '\\'])
        .filter(|s| !s.is_empty())
        .next_back()
        .unwrap_or("");

    let cleaned = sanitize_ascii_run(base);
    let (raw_stem, raw_ext) = match cleaned.rfind('.') {
        Some(idx) if idx > 0 && idx + 1 < cleaned.len() => (&cleaned[..idx], Some(&cleaned[idx + 1..])),
        _ => (cleaned.as_str(), None),
    };

    let stem_trimmed = raw_stem.trim_matches(|c| c == '.' || c == '-');
    let mut stem = if stem_trimmed.is_empty() {
        "attachment".to_string()
    } else {
        stem_trimmed.to_string()
    };

    if let Some(ext_raw) = raw_ext {
        let ext_trimmed = ext_raw.trim_matches(|c| c == '.' || c == '-');
        if !ext_trimmed.is_empty() {
            let ext: String = ext_trimmed.chars().take(119).collect();
            let max_stem = 120usize.saturating_sub(ext.len() + 1);
            if max_stem == 0 {
                return format!(".{}", ext.chars().take(119).collect::<String>());
            }
            if stem.len() > max_stem {
                stem.truncate(max_stem);
                let trimmed = stem.trim_matches(|c| c == '.' || c == '-');
                if trimmed.is_empty() {
                    stem = "a".to_string();
                } else {
                    stem = trimmed.to_string();
                }
            }
            return format!("{}.{}", stem, ext);
        }
    }

    if stem.len() > 120 {
        stem.truncate(120);
        let trimmed = stem.trim_matches(|c| c == '.' || c == '-');
        if trimmed.is_empty() {
            return "attachment".to_string();
        }
        return trimmed.to_string();
    }
    stem
}

fn prune_stale_uploads(uploads_dir: &Path) {
    let Ok(entries) = std::fs::read_dir(uploads_dir) else {
        return;
    };
    let cutoff = SystemTime::now()
        .checked_sub(Duration::from_secs(UPLOAD_RETENTION_SECS))
        .unwrap_or(SystemTime::UNIX_EPOCH);
    for entry in entries.flatten() {
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if !name.starts_with("web-") {
            continue;
        }
        let Ok(meta) = std::fs::symlink_metadata(&path) else {
            continue;
        };
        if !meta.file_type().is_file() {
            continue;
        }
        if let Ok(modified) = meta.modified() {
            if modified < cutoff {
                let _ = std::fs::remove_file(&path);
            }
        }
    }
}

fn write_upload_file_blocking(
    hermes_home: PathBuf,
    named_profile: Option<String>,
    safe_name: String,
    bytes: Vec<u8>,
) -> Result<(String, usize), (StatusCode, String)> {
    let profile_home = match named_profile {
        Some(ref prof) => {
            let dir = hermes_home.join("profiles").join(prof);
            if !dir.is_dir() {
                return Err((
                    StatusCode::NOT_FOUND,
                    "Profile home is unavailable".to_string(),
                ));
            }
            dir
        }
        None => hermes_home,
    };

    let uploads_dir = profile_home.join("uploads");
    if let Err(e) = std::fs::create_dir_all(&uploads_dir) {
        return Err((
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("Failed to create uploads directory: {}", e),
        ));
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&uploads_dir, std::fs::Permissions::from_mode(0o700));
    }

    prune_stale_uploads(&uploads_dir);

    let hex_prefix = &uuid::Uuid::new_v4().simple().to_string()[..16];
    let dest = uploads_dir.join(format!("web-{}-{}", hex_prefix, safe_name));

    let mut opts = std::fs::OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }

    let mut file = opts.open(&dest).map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("Failed to create upload file: {}", e),
        )
    })?;

    if let Err(e) = file.write_all(&bytes).and_then(|_| file.sync_all()) {
        drop(file);
        let _ = std::fs::remove_file(&dest);
        return Err((
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("Failed to write upload file: {}", e),
        ));
    }

    let clean_path = strip_verbatim_prefix(&dest.to_string_lossy());
    Ok((clean_path, bytes.len()))
}

async fn handle_local_files_ticket(State(state): State<Arc<ProxyState>>) -> Response {
    json_ok(serde_json::json!({
        "ticket": state.local_file_ticket,
    }))
}

async fn handle_local_file_upload(
    State(state): State<Arc<ProxyState>>,
    Query(params): Query<HashMap<String, String>>,
    mut multipart: Multipart,
) -> Response {
    let raw_profile = params.get("profile").map(|s| s.trim()).unwrap_or("");
    let named_profile = if raw_profile.is_empty()
        || raw_profile == "default"
        || raw_profile == "current"
    {
        None
    } else if is_safe_upload_profile_name(raw_profile) {
        Some(raw_profile.to_string())
    } else {
        return json_error(StatusCode::BAD_REQUEST, "Invalid profile name");
    };

    #[cfg(test)]
    let hermes_home = state
        .hermes_home_override
        .clone()
        .or_else(resolve_hermes_home);
    #[cfg(not(test))]
    let hermes_home = {
        let _ = &state;
        resolve_hermes_home()
    };

    let Some(hermes_home) = hermes_home else {
        return json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Could not resolve Hermes home directory",
        );
    };

    let mut file_bytes: Option<Vec<u8>> = None;
    let mut file_name: Option<String> = None;

    loop {
        let next = match multipart.next_field().await {
            Ok(f) => f,
            Err(e) => {
                let msg = e.body_text();
                if msg.to_ascii_lowercase().contains("length limit") {
                    return json_error(
                        StatusCode::PAYLOAD_TOO_LARGE,
                        "File is too large; cap is 16 MiB",
                    );
                }
                return json_error(StatusCode::BAD_REQUEST, &msg);
            }
        };
        let Some(mut field) = next else {
            break;
        };

        let is_file_field = field.name() == Some("file");
        let has_filename = field.file_name().is_some();
        if !is_file_field && (file_bytes.is_some() || !has_filename) {
            continue;
        }

        let candidate_name = field.file_name().map(ToString::to_string);
        let mut buf: Vec<u8> = Vec::new();
        while let Some(chunk) = match field.chunk().await {
            Ok(c) => c,
            Err(e) => return json_error(StatusCode::BAD_REQUEST, &e.body_text()),
        } {
            if buf.len().saturating_add(chunk.len()) > MAX_CHAT_FILE_UPLOAD_BYTES {
                return json_error(
                    StatusCode::PAYLOAD_TOO_LARGE,
                    "File is too large; cap is 16 MiB",
                );
            }
            buf.extend_from_slice(&chunk);
        }

        file_bytes = Some(buf);
        file_name = candidate_name;
        if is_file_field {
            break;
        }
    }

    let Some(bytes) = file_bytes else {
        return json_error(StatusCode::BAD_REQUEST, "Missing file field");
    };

    let safe_name = sanitize_upload_filename(file_name.as_deref());
    let result = tokio::task::spawn_blocking(move || {
        write_upload_file_blocking(hermes_home, named_profile, safe_name, bytes)
    })
    .await;

    match result {
        Ok(Ok((path, size))) => json_ok(serde_json::json!({
            "ok": true,
            "path": path,
            "size": size,
        })),
        Ok(Err((status, detail))) => json_error(status, &detail),
        Err(e) => json_error(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string()),
    }
}

pub fn strip_local_file_ticket_query(
    path: &str,
    query: Option<&str>,
    local_ticket: &str,
) -> Option<String> {
    let q = query?;
    if path != "/api/fs/download" && path != "/api/files/stream" {
        return Some(q.to_string());
    }
    let pairs: Vec<(String, String)> = url::form_urlencoded::parse(q.as_bytes())
        .filter(|(k, v)| !(k == "ticket" && v == local_ticket))
        .map(|(k, v)| (k.into_owned(), v.into_owned()))
        .collect();
    if pairs.is_empty() {
        return None;
    }
    let mut ser = url::form_urlencoded::Serializer::new(String::new());
    for (k, v) in &pairs {
        ser.append_pair(k, v);
    }
    Some(ser.finish())
}

async fn handle_open_external(State(state): State<Arc<ProxyState>>, body: Body) -> Response {
    let raw = match to_bytes(body, MAX_CONTROL_BODY_BYTES).await {
        Ok(b) => b,
        Err(_) => return json_error(StatusCode::PAYLOAD_TOO_LARGE, "Request body too large"),
    };
    let parsed: OpenExternalBody = match serde_json::from_slice(&raw) {
        Ok(v) => v,
        Err(_) => return json_error(StatusCode::BAD_REQUEST, "Invalid JSON payload"),
    };
    let safe_url = match validate_external_url(&parsed.url) {
        Ok(u) => u,
        Err(e) => return json_error(StatusCode::BAD_REQUEST, &e),
    };
    if let Some(app) = state.config.app_handle.as_ref().and_then(|slot| slot.get()) {
        if let Err(e) = app.opener().open_url(&safe_url, None::<&str>) {
            return json_error(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string());
        }
    }
    json_ok(serde_json::json!({ "ok": true }))
}

async fn handle_reveal_logs(State(state): State<Arc<ProxyState>>) -> Response {
    let Some(target) = resolve_hermes_logs_dir() else {
        return json_error(StatusCode::NOT_FOUND, "Could not resolve Hermes home directory");
    };
    if let Some(app) = state.config.app_handle.as_ref().and_then(|slot| slot.get()) {
        if let Err(e) = app
            .opener()
            .open_path(target.to_string_lossy().as_ref(), None::<&str>)
        {
            return json_error(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string());
        }
    }
    json_ok(serde_json::json!({
        "ok": true,
        "path": target.to_string_lossy(),
    }))
}

pub fn inject_bootstrap_html(html: &str, session_token: &str) -> String {
    let quoted_token = serde_json::to_string(session_token).unwrap_or_else(|_| "\"\"".to_string());
    let script = format!(
        "<script>window.__HERMES_UI_SURFACE__=\"webapp\";window.__HERMES_BASE_PATH__=\"\";window.__HERMES_AUTH_REQUIRED__=false;window.__HERMES_DASHBOARD_PROFILE__=\"default\";window.__HERMESBOT_FRAMELESS__=true;window.__HERMESBOT_SESSION_TOKEN__={tok};window.__HERMESBOT_WINDOW__={{startDrag:()=>fetch('/__hermesbot/window/start-drag',{{method:'POST',headers:{{'X-Hermes-Session-Token':{tok}}}}}),minimize:()=>fetch('/__hermesbot/window/minimize',{{method:'POST',headers:{{'X-Hermes-Session-Token':{tok}}}}}),toggleMaximize:()=>fetch('/__hermesbot/window/toggle-maximize',{{method:'POST',headers:{{'X-Hermes-Session-Token':{tok}}}}}).then(r=>r.json()),close:()=>fetch('/__hermesbot/window/close',{{method:'POST',headers:{{'X-Hermes-Session-Token':{tok}}}}}),getState:()=>fetch('/__hermesbot/window/state',{{headers:{{'X-Hermes-Session-Token':{tok}}}}}).then(r=>r.json()),openExternal:(url)=>fetch('/__hermesbot/open-external',{{method:'POST',headers:{{'Content-Type':'application/json','X-Hermes-Session-Token':{tok}}},body:JSON.stringify({{url}})}}).then(r=>r.json()),revealLogs:()=>fetch('/__hermesbot/reveal-logs',{{method:'POST',headers:{{'X-Hermes-Session-Token':{tok}}}}}).then(r=>r.json())}};try{{sessionStorage.setItem(\"hermes.webapp.session.v1:\"+JSON.stringify([location.origin,\"\"]),{tok});}}catch(e){{}}(function(){{var skip='button,a,input,textarea,select,[role=\"button\"],[contenteditable],[data-no-drag]';document.addEventListener('mousedown',function(e){{if(e.button!==0)return;var t=e.target;if(!t||!t.closest)return;if(!t.closest('[data-tauri-drag-region]')||t.closest(skip))return;if(window.__HERMESBOT_WINDOW__)window.__HERMESBOT_WINDOW__.startDrag();}});document.addEventListener('dblclick',function(e){{var t=e.target;if(!t||!t.closest)return;if(!t.closest('[data-tauri-drag-region]')||t.closest(skip))return;if(window.__HERMESBOT_WINDOW__)window.__HERMESBOT_WINDOW__.toggleMaximize();}});}})();</script>",
        tok = quoted_token
    );

    let lower = html.to_ascii_lowercase();
    if let Some(head_start) = lower.find("<head") {
        if let Some(rel_end) = lower[head_start..].find('>') {
            let insert_at = head_start + rel_end + 1;
            let mut out = String::with_capacity(html.len() + script.len());
            out.push_str(&html[..insert_at]);
            out.push_str(&script);
            out.push_str(&html[insert_at..]);
            return out;
        }
    }

    format!("{}{}", script, html)
}

pub fn socket_ticket_target(socket: &str) -> Option<(&'static str, Option<&'static str>)> {
    match socket {
        "" | "gateway" => Some(("interactive", Some("host"))),
        "speak-stream" | "transcribe-stream" => Some(("interactive", None)),
        "host-terminal" => Some(("interactive", None)),
        "plugin" | "relay" => Some(("native-http", None)),
        _ => None,
    }
}

fn is_profile_collection_route(segment: &str, method: &Method) -> bool {
    match segment {
        "sessions" | "export" | "reorder" | "defaults" => true,
        "active" | "import" => !matches!(*method, Method::PATCH | Method::DELETE),
        _ => false,
    }
}

pub fn native_grant_purpose(path: &str, method: &Method) -> &'static str {
    let trimmed = path.trim_end_matches('/');
    if *method == Method::POST && trimmed == "/api/profiles" {
        return "native-profile-create";
    }
    if matches!(*method, Method::PATCH | Method::DELETE) {
        if let Some(suffix) = trimmed.strip_prefix("/api/profiles/") {
            if !suffix.is_empty()
                && !suffix.contains('/')
                && !is_profile_collection_route(suffix, method)
            {
                return "native-profile-registry";
            }
        }
    }
    "native-http"
}

fn query_param(query: Option<&str>, key: &str) -> Option<String> {
    let q = query?;
    for (k, v) in url::form_urlencoded::parse(q.as_bytes()) {
        if k == key {
            let trimmed = v.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }
    None
}

fn scoped_profile_from_request(
    path: &str,
    query: Option<&str>,
    method: &Method,
    body_profile: Option<&str>,
) -> Option<String> {
    let trimmed = path.trim_end_matches('/');
    if trimmed == "/api/profiles/sessions/sidebar" {
        if let Some(p) = query_param(query, "recents_profile") {
            if !p.eq_ignore_ascii_case("all") {
                return Some(p);
            }
        }
    }
    if let Some(suffix) = trimmed.strip_prefix("/api/profiles/") {
        if let Some(seg) = suffix.split('/').next() {
            if !seg.is_empty() && !is_profile_collection_route(seg, method) {
                return Some(seg.to_string());
            }
        }
    }
    if let Some(p) = query_param(query, "profile") {
        if !p.eq_ignore_ascii_case("all") {
            return Some(p);
        }
    }
    body_profile
        .map(str::trim)
        .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case("all"))
        .map(ToString::to_string)
}

fn is_all_profiles_sidebar(path: &str, query: Option<&str>, method: &Method) -> bool {
    if *method != Method::GET || path.trim_end_matches('/') != "/api/profiles/sessions/sidebar" {
        return false;
    }
    match query_param(query, "recents_profile") {
        None => true,
        Some(p) => p.eq_ignore_ascii_case("all"),
    }
}

fn is_all_profiles_sessions(path: &str, query: Option<&str>, method: &Method) -> bool {
    if *method != Method::GET || path.trim_end_matches('/') != "/api/profiles/sessions" {
        return false;
    }
    match query_param(query, "profile") {
        None => true,
        Some(p) => p.eq_ignore_ascii_case("all"),
    }
}

fn is_all_profiles_cron_jobs(path: &str, query: Option<&str>, method: &Method) -> bool {
    if *method != Method::GET || path.trim_end_matches('/') != "/api/cron/jobs" {
        return false;
    }
    match query_param(query, "profile") {
        None => true,
        Some(p) => p.eq_ignore_ascii_case("all"),
    }
}

fn rewrite_query_params(query: Option<&str>, overrides: &[(&str, &str)]) -> String {
    let mut pairs: Vec<(String, String)> = query
        .map(|q| {
            url::form_urlencoded::parse(q.as_bytes())
                .map(|(k, v)| (k.into_owned(), v.into_owned()))
                .collect()
        })
        .unwrap_or_default();

    for (key, val) in overrides {
        pairs.retain(|(k, _)| k != key);
        pairs.push(((*key).to_string(), (*val).to_string()));
    }

    let mut ser = url::form_urlencoded::Serializer::new(String::new());
    for (k, v) in &pairs {
        ser.append_pair(k, v);
    }
    ser.finish()
}

fn session_recency(row: &serde_json::Value) -> f64 {
    for key in ["last_active", "updated_at", "started_at", "created_at"] {
        if let Some(n) = row.get(key).and_then(|v| v.as_f64()) {
            return n;
        }
    }
    0.0
}

fn parse_limit(query: Option<&str>, key: &str, fallback: usize) -> usize {
    query_param(query, key)
        .and_then(|s| s.parse::<usize>().ok())
        .filter(|&n| n > 0)
        .unwrap_or(fallback)
        .min(500)
}

fn merge_sidebar_responses(
    reads: Vec<(String, Result<serde_json::Value, String>)>,
    recents_limit: usize,
    cron_limit: usize,
    messaging_limit: usize,
) -> serde_json::Value {
    let mut recents_rows: Vec<serde_json::Value> = Vec::new();
    let mut cron_rows: Vec<serde_json::Value> = Vec::new();
    let mut messaging_rows: Vec<serde_json::Value> = Vec::new();
    let mut truncated = serde_json::Map::new();
    let mut usage = serde_json::Map::new();
    let mut errors: Vec<serde_json::Value> = Vec::new();
    let mut storage = serde_json::Map::new();
    let mut messaging_total: u64 = 0;

    for (profile, res) in reads {
        match res {
            Err(err) => {
                errors.push(serde_json::json!({ "profile": profile, "error": err }));
            }
            Ok(data) => {
                if let Some(obj) = data.get("storage").and_then(|v| v.as_object()) {
                    for (k, v) in obj {
                        storage.insert(k.clone(), v.clone());
                    }
                }
                if let Some(errs) = data.get("errors").and_then(|v| v.as_array()) {
                    errors.extend(errs.iter().cloned());
                }
                if let Some(arr) = data
                    .get("recents")
                    .and_then(|v| v.get("sessions"))
                    .and_then(|v| v.as_array())
                {
                    recents_rows.extend(arr.iter().cloned());
                }
                if let Some(obj) = data
                    .get("recents")
                    .and_then(|v| v.get("profiles_truncated"))
                    .and_then(|v| v.as_object())
                {
                    for (k, v) in obj {
                        truncated.insert(k.clone(), v.clone());
                    }
                }
                if let Some(obj) = data
                    .get("recents")
                    .and_then(|v| v.get("profiles_usage"))
                    .and_then(|v| v.as_object())
                {
                    for (k, v) in obj {
                        usage.insert(k.clone(), v.clone());
                    }
                }
                if let Some(arr) = data
                    .get("cron")
                    .and_then(|v| v.get("sessions"))
                    .and_then(|v| v.as_array())
                {
                    cron_rows.extend(arr.iter().cloned());
                }
                if let Some(arr) = data
                    .get("messaging")
                    .and_then(|v| v.get("sessions"))
                    .and_then(|v| v.as_array())
                {
                    let len = arr.len() as u64;
                    messaging_total += data
                        .get("messaging")
                        .and_then(|v| v.get("total"))
                        .and_then(|v| v.as_u64())
                        .unwrap_or(len);
                    messaging_rows.extend(arr.iter().cloned());
                }
            }
        }
    }

    recents_rows.sort_by(|a, b| {
        session_recency(b)
            .partial_cmp(&session_recency(a))
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    recents_rows.truncate(recents_limit);

    cron_rows.sort_by(|a, b| {
        session_recency(b)
            .partial_cmp(&session_recency(a))
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    cron_rows.truncate(cron_limit);

    messaging_rows.sort_by(|a, b| {
        session_recency(b)
            .partial_cmp(&session_recency(a))
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    messaging_rows.truncate(messaging_limit);

    serde_json::json!({
        "recents": {
            "sessions": recents_rows,
            "profiles_truncated": truncated,
            "profiles_usage": usage,
        },
        "cron": {
            "sessions": cron_rows,
        },
        "messaging": {
            "sessions": messaging_rows,
            "total": messaging_total,
        },
        "errors": errors,
        "storage": storage,
    })
}

async fn fetch_gateway_json(
    state: &ProxyState,
    api_origin: &str,
    gw_host: &str,
    path_and_query: &str,
    profile: Option<&str>,
) -> Result<serde_json::Value, String> {
    let ticket = state
        .config
        .gateway
        .mint_ticket("native-http", profile, None)
        .await?;
    let url = format!("{}{}", api_origin, path_and_query);
    let resp = match state
        .http_client
        .get(&url)
        .header("host", gw_host)
        .header("x-hermes-gateway-ticket", &ticket)
        .send()
        .await
    {
        Ok(r) => r,
        Err(e) => {
            state.config.gateway.invalidate().await;
            return Err(e.to_string());
        }
    };
    let status = resp.status();
    let text = resp.text().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        return Err(format!("{}: {}", status.as_u16(), text));
    }
    serde_json::from_str(&text).map_err(|e| e.to_string())
}

async fn list_gateway_profiles(
    state: &ProxyState,
    api_origin: &str,
    gw_host: &str,
) -> Vec<String> {
    {
        let guard = state.profiles_cache.read().await;
        if let Some((cached_at, names)) = guard.as_ref() {
            if cached_at.elapsed() < PROFILES_CACHE_TTL {
                return names.clone();
            }
        }
    }
    let fallback = vec!["default".to_string()];
    let Ok(val) = fetch_gateway_json(state, api_origin, gw_host, "/api/profiles", None).await else {
        return fallback;
    };
    let arr = val
        .get("profiles")
        .and_then(|v| v.as_array())
        .or_else(|| val.as_array());
    let Some(items) = arr else {
        return fallback;
    };
    let names: Vec<String> = items
        .iter()
        .filter_map(|item| item.get("name").and_then(|n| n.as_str()).map(ToString::to_string))
        .filter(|n| !n.is_empty())
        .collect();
    let resolved = if names.is_empty() { fallback } else { names };
    let mut guard = state.profiles_cache.write().await;
    *guard = Some((Instant::now(), resolved.clone()));
    resolved
}

async fn handle_all_profiles_sidebar(
    state: Arc<ProxyState>,
    api_origin: &str,
    gw_host: &str,
    query: Option<&str>,
) -> Response {
    let profiles = list_gateway_profiles(&state, api_origin, gw_host).await;
    let recents_limit = parse_limit(query, "recents_limit", 20);
    let cron_limit = parse_limit(query, "cron_limit", 50);
    let messaging_limit = parse_limit(query, "messaging_limit", 100);
    let has_profile_param = query_param(query, "profile").is_some();

    let reads: Vec<(String, Result<serde_json::Value, String>)> = stream::iter(profiles)
        .map(|profile| {
            let state = state.clone();
            let api_origin = api_origin.to_string();
            let gw_host = gw_host.to_string();
            let query = query.map(ToString::to_string);
            async move {
                let qs = if has_profile_param {
                    rewrite_query_params(
                        query.as_deref(),
                        &[("recents_profile", &profile), ("profile", &profile)],
                    )
                } else {
                    rewrite_query_params(query.as_deref(), &[("recents_profile", &profile)])
                };
                let path_and_query = format!("/api/profiles/sessions/sidebar?{}", qs);
                let res = fetch_gateway_json(
                    &state,
                    &api_origin,
                    &gw_host,
                    &path_and_query,
                    Some(&profile),
                )
                .await;
                (profile, res)
            }
        })
        .buffer_unordered(FANOUT_CONCURRENCY)
        .collect()
        .await;

    json_ok(merge_sidebar_responses(
        reads,
        recents_limit,
        cron_limit,
        messaging_limit,
    ))
}

async fn handle_all_profiles_sessions(
    state: Arc<ProxyState>,
    api_origin: &str,
    gw_host: &str,
    query: Option<&str>,
) -> Response {
    let profiles = list_gateway_profiles(&state, api_origin, gw_host).await;
    let limit = parse_limit(query, "limit", 50);
    let offset = query_param(query, "offset")
        .and_then(|s| s.parse::<usize>().ok())
        .unwrap_or(0);

    let reads: Vec<(String, Result<serde_json::Value, String>)> = stream::iter(profiles)
        .map(|profile| {
            let state = state.clone();
            let api_origin = api_origin.to_string();
            let gw_host = gw_host.to_string();
            let query = query.map(ToString::to_string);
            async move {
                let qs = rewrite_query_params(query.as_deref(), &[("profile", &profile)]);
                let path_and_query = format!("/api/profiles/sessions?{}", qs);
                let res = fetch_gateway_json(
                    &state,
                    &api_origin,
                    &gw_host,
                    &path_and_query,
                    Some(&profile),
                )
                .await;
                (profile, res)
            }
        })
        .buffer_unordered(FANOUT_CONCURRENCY)
        .collect()
        .await;

    let mut rows: Vec<serde_json::Value> = Vec::new();
    let mut profile_totals = serde_json::Map::new();
    let mut total: u64 = 0;
    let mut errors: Vec<serde_json::Value> = Vec::new();
    let mut storage = serde_json::Map::new();

    for (profile, res) in reads {
        match res {
            Err(err) => {
                errors.push(serde_json::json!({ "profile": profile, "error": err }));
            }
            Ok(data) => {
                if let Some(obj) = data.get("storage").and_then(|v| v.as_object()) {
                    for (k, v) in obj {
                        storage.insert(k.clone(), v.clone());
                    }
                }
                if let Some(arr) = data.get("sessions").and_then(|v| v.as_array()) {
                    let count = data
                        .get("total")
                        .and_then(|v| v.as_u64())
                        .unwrap_or(arr.len() as u64);
                    total += count;
                    profile_totals.insert(profile, serde_json::Value::from(count));
                    rows.extend(arr.iter().cloned());
                }
            }
        }
    }

    rows.sort_by(|a, b| {
        session_recency(b)
            .partial_cmp(&session_recency(a))
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    let window: Vec<serde_json::Value> = rows.into_iter().skip(offset).take(limit).collect();

    json_ok(serde_json::json!({
        "sessions": window,
        "total": total,
        "profile_totals": profile_totals,
        "limit": limit,
        "offset": offset,
        "errors": errors,
        "storage": storage,
    }))
}

async fn handle_all_profiles_cron_jobs(
    state: Arc<ProxyState>,
    api_origin: &str,
    gw_host: &str,
    query: Option<&str>,
) -> Response {
    let profiles = list_gateway_profiles(&state, api_origin, gw_host).await;

    let reads: Vec<Result<serde_json::Value, String>> = stream::iter(profiles)
        .map(|profile| {
            let state = state.clone();
            let api_origin = api_origin.to_string();
            let gw_host = gw_host.to_string();
            let query = query.map(ToString::to_string);
            async move {
                let qs = rewrite_query_params(query.as_deref(), &[("profile", &profile)]);
                let path_and_query = format!("/api/cron/jobs?{}", qs);
                fetch_gateway_json(
                    &state,
                    &api_origin,
                    &gw_host,
                    &path_and_query,
                    Some(&profile),
                )
                .await
            }
        })
        .buffer_unordered(FANOUT_CONCURRENCY)
        .collect()
        .await;

    let mut jobs: Vec<serde_json::Value> = Vec::new();
    for res in reads {
        if let Ok(data) = res {
            if let Some(arr) = data.get("jobs").and_then(|v| v.as_array()) {
                jobs.extend(arr.iter().cloned());
            } else if let Some(arr) = data.as_array() {
                jobs.extend(arr.iter().cloned());
            }
        }
    }

    json_ok(serde_json::Value::Array(jobs))
}

#[derive(Debug, Deserialize)]
struct BatchSocketTicketBody {
    sockets: Option<Vec<String>>,
    socket: Option<String>,
    count: Option<usize>,
}

async fn handle_socket_ticket(
    State(state): State<Arc<ProxyState>>,
    Query(params): Query<HashMap<String, String>>,
    body: Body,
) -> Response {
    let default_socket = params.get("socket").map(String::as_str).unwrap_or("gateway");
    let profile = params.get("profile").map(String::as_str);

    let raw = match to_bytes(body, MAX_BATCH_BODY_BYTES).await {
        Ok(b) => b,
        Err(_) => {
            return json_error(StatusCode::PAYLOAD_TOO_LARGE, "Batch ticket body too large");
        }
    };

    if !raw.is_empty() {
        let parsed: serde_json::Value = match serde_json::from_slice(&raw) {
            Ok(v) => v,
            Err(_) => return json_error(StatusCode::BAD_REQUEST, "Batch ticket body is not JSON"),
        };
        if let Some(obj) = parsed.as_object() {
            if !obj.is_empty() {
                let batch: BatchSocketTicketBody = match serde_json::from_value(parsed) {
                    Ok(b) => b,
                    Err(_) => {
                        return json_error(StatusCode::BAD_REQUEST, "Invalid batch ticket body");
                    }
                };
                let names: Vec<String> = if let Some(count) = batch.count {
                    if batch.sockets.is_some() || count == 0 {
                        return json_error(StatusCode::BAD_REQUEST, "Invalid batch count");
                    }
                    if count > MAX_BATCH_TICKETS {
                        return json_error(
                            StatusCode::TOO_MANY_REQUESTS,
                            "Too many tickets requested",
                        );
                    }
                    let target = batch
                        .socket
                        .as_deref()
                        .filter(|s| !s.is_empty())
                        .unwrap_or(default_socket);
                    vec![target.to_string(); count]
                } else if let Some(sockets) = batch.sockets {
                    if sockets.is_empty() {
                        return json_error(StatusCode::BAD_REQUEST, "Empty sockets list");
                    }
                    if sockets.len() > MAX_BATCH_TICKETS {
                        return json_error(
                            StatusCode::TOO_MANY_REQUESTS,
                            "Too many tickets requested",
                        );
                    }
                    sockets
                } else {
                    return json_error(StatusCode::BAD_REQUEST, "Invalid batch ticket payload");
                };

                let mut specs: Vec<(String, String, Option<String>, Option<String>)> =
                    Vec::with_capacity(names.len());
                for name in names {
                    let Some((purpose, scope)) = socket_ticket_target(&name) else {
                        return json_error(StatusCode::BAD_REQUEST, "Unknown socket");
                    };
                    let target_profile = if name == "gateway" || name.is_empty() {
                        profile.map(ToString::to_string)
                    } else {
                        None
                    };
                    specs.push((
                        name,
                        purpose.to_string(),
                        scope.map(ToString::to_string),
                        target_profile,
                    ));
                }

                let results: Vec<Result<serde_json::Value, String>> = stream::iter(specs)
                    .map(|(name, purpose, scope, target_profile)| {
                        let gateway = state.config.gateway.clone();
                        async move {
                            let ticket = gateway
                                .mint_ticket(&purpose, target_profile.as_deref(), scope.as_deref())
                                .await?;
                            Ok(serde_json::json!({
                                "socket": name,
                                "ticket": ticket,
                                "ttl_seconds": TICKET_TTL_SECONDS,
                            }))
                        }
                    })
                    .buffered(FANOUT_CONCURRENCY)
                    .collect()
                    .await;

                let mut tickets = Vec::with_capacity(results.len());
                for res in results {
                    match res {
                        Ok(item) => tickets.push(item),
                        Err(e) => return json_error(StatusCode::BAD_GATEWAY, &e),
                    }
                }
                return json_ok(serde_json::json!({
                    "tickets": tickets,
                    "ttl_seconds": TICKET_TTL_SECONDS,
                }));
            }
        }
    }

    let Some((purpose, scope)) = socket_ticket_target(default_socket) else {
        return json_error(StatusCode::BAD_REQUEST, "Unknown socket");
    };
    let target_profile = if default_socket == "gateway" || default_socket.is_empty() || default_socket == "plugin" {
        profile
    } else {
        None
    };

    match state
        .config
        .gateway
        .mint_ticket(purpose, target_profile, scope)
        .await
    {
        Ok(ticket) => json_ok(serde_json::json!({
            "ticket": ticket,
            "ttl_seconds": TICKET_TTL_SECONDS,
        })),
        Err(e) => json_error(StatusCode::BAD_GATEWAY, &e),
    }
}

fn is_websocket_upgrade(headers: &HeaderMap) -> bool {
    headers
        .get("upgrade")
        .and_then(|v| v.to_str().ok())
        .map(|v| v.eq_ignore_ascii_case("websocket"))
        .unwrap_or(false)
}

async fn handle_api(State(state): State<Arc<ProxyState>>, req: Request) -> Response {
    if is_websocket_upgrade(req.headers()) {
        let (mut parts, body) = req.into_parts();
        if let Ok(ws_upgrade) = WebSocketUpgrade::from_request_parts(&mut parts, &state).await {
            let req = Request::from_parts(parts, body);
            return handle_api_ws(state, ws_upgrade, req).await;
        }
        let req = Request::from_parts(parts, body);
        return handle_api_http(state, req).await;
    }
    handle_api_http(state, req).await
}

async fn handle_api_http(state: Arc<ProxyState>, req: Request) -> Response {
    let cached = match state.config.gateway.ensure_cached().await {
        Ok(ep) => ep,
        Err(e) => return json_error(StatusCode::BAD_GATEWAY, &e),
    };
    let endpoint = &cached.endpoint;
    let gw_host = &cached.gw_host;

    let method = req.method().clone();
    let uri = req.uri().clone();
    let path = uri.path().to_string();
    let query = uri.query().map(ToString::to_string);

    if matches!(method, Method::POST | Method::PATCH | Method::DELETE)
        && path.starts_with("/api/profiles")
    {
        *state.profiles_cache.write().await = None;
    }

    if is_all_profiles_sidebar(&path, query.as_deref(), &method) {
        return handle_all_profiles_sidebar(state, &endpoint.api_origin, gw_host, query.as_deref())
            .await;
    }
    if is_all_profiles_sessions(&path, query.as_deref(), &method) {
        return handle_all_profiles_sessions(
            state,
            &endpoint.api_origin,
            gw_host,
            query.as_deref(),
        )
        .await;
    }
    if is_all_profiles_cron_jobs(&path, query.as_deref(), &method) {
        return handle_all_profiles_cron_jobs(
            state,
            &endpoint.api_origin,
            gw_host,
            query.as_deref(),
        )
        .await;
    }

    let req_headers = req.headers().clone();

    let body_bytes = match to_bytes(req.into_body(), MAX_API_BODY_BYTES).await {
        Ok(b) => b,
        Err(_) => return json_error(StatusCode::PAYLOAD_TOO_LARGE, "Request body too large"),
    };

    let body_profile = if !body_bytes.is_empty()
        && req_headers
            .get(CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .map(|ct| ct.contains("application/json"))
            .unwrap_or(false)
    {
        serde_json::from_slice::<serde_json::Value>(&body_bytes)
            .ok()
            .and_then(|v| {
                v.get("profile")
                    .and_then(|p| p.as_str())
                    .map(ToString::to_string)
            })
    } else {
        None
    };

    let purpose = native_grant_purpose(&path, &method);
    let profile = scoped_profile_from_request(
        &path,
        query.as_deref(),
        &method,
        body_profile.as_deref(),
    );

    let ticket = match state
        .config
        .gateway
        .mint_ticket(purpose, profile.as_deref(), None)
        .await
    {
        Ok(t) => t,
        Err(e) => return json_error(StatusCode::BAD_GATEWAY, &e),
    };

    let forwarded_query =
        strip_local_file_ticket_query(&path, query.as_deref(), &state.local_file_ticket);
    let reqwest_method = match reqwest::Method::from_bytes(method.as_str().as_bytes()) {
        Ok(m) => m,
        Err(e) => return json_error(StatusCode::BAD_REQUEST, &e.to_string()),
    };

    let build_upstream = |api_origin: &str, host: &str, tok: &str| {
        let target_url = match &forwarded_query {
            Some(q) => format!("{}{}?{}", api_origin, path, q),
            None => format!("{}{}", api_origin, path),
        };
        let mut upstream = state
            .http_client
            .request(reqwest_method.clone(), &target_url);
        for (name, value) in &req_headers {
            if should_strip_request_header(name.as_str()) {
                continue;
            }
            if let Ok(rn) = reqwest::header::HeaderName::from_bytes(name.as_str().as_bytes()) {
                if let Ok(rv) = reqwest::header::HeaderValue::from_bytes(value.as_bytes()) {
                    upstream = upstream.header(rn, rv);
                }
            }
        }
        upstream = upstream.header("host", host);
        upstream = upstream.header("x-hermes-gateway-ticket", tok);
        if !body_bytes.is_empty() {
            upstream = upstream.body(body_bytes.clone());
        }
        upstream
    };

    let resp = match build_upstream(&endpoint.api_origin, gw_host, &ticket)
        .send()
        .await
    {
        Ok(r) => r,
        Err(first_err) => {
            state.config.gateway.invalidate().await;
            let refreshed = match state.config.gateway.refresh_cached().await {
                Ok(c) => c,
                Err(_) => {
                    return json_error(
                        StatusCode::BAD_GATEWAY,
                        &format!("gateway request failed: {}", first_err),
                    );
                }
            };
            let retry_ticket = match state
                .config
                .gateway
                .mint_ticket(purpose, profile.as_deref(), None)
                .await
            {
                Ok(t) => t,
                Err(e) => return json_error(StatusCode::BAD_GATEWAY, &e),
            };
            match build_upstream(
                &refreshed.endpoint.api_origin,
                &refreshed.gw_host,
                &retry_ticket,
            )
            .send()
            .await
            {
                Ok(r) => r,
                Err(e) => {
                    state.config.gateway.invalidate().await;
                    return json_error(
                        StatusCode::BAD_GATEWAY,
                        &format!("gateway request failed: {}", e),
                    );
                }
            }
        }
    };

    stream_reqwest_response(resp)
}

async fn handle_api_ws(
    state: Arc<ProxyState>,
    ws_upgrade: WebSocketUpgrade,
    req: Request,
) -> Response {
    let cached = match state.config.gateway.ensure_cached().await {
        Ok(ep) => ep,
        Err(e) => return json_error(StatusCode::BAD_GATEWAY, &e),
    };
    let endpoint = &cached.endpoint;
    let gw_host = &cached.gw_host;

    let path = req.uri().path().to_string();
    let mut query_pairs: Vec<(String, String)> = req
        .uri()
        .query()
        .map(|q| {
            url::form_urlencoded::parse(q.as_bytes())
                .map(|(k, v)| (k.into_owned(), v.into_owned()))
                .collect()
        })
        .unwrap_or_default();

    let mut subprotocols: Vec<String> = req
        .headers()
        .get_all("sec-websocket-protocol")
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|s| s.split(','))
        .map(|p| p.trim().to_string())
        .filter(|p| !p.is_empty())
        .collect();

    let is_audio = path == "/api/audio/speak-stream" || path == "/api/audio/transcribe-stream";
    if is_audio
        && !subprotocols
            .iter()
            .any(|p| p.starts_with("hermes-gateway-ticket."))
    {
        if let Some(pos) = query_pairs.iter().position(|(k, _)| k == "ticket") {
            let (_, ticket) = query_pairs.remove(pos);
            if !subprotocols.iter().any(|p| p == "hermes-gateway-v1") {
                subprotocols.push("hermes-gateway-v1".to_string());
            }
            subprotocols.push(format!("hermes-gateway-ticket.{}", ticket));
        }
    }

    let mut extra_ticket_header: Option<String> = None;
    if path.starts_with("/api/plugins/") {
        let profile = query_pairs
            .iter()
            .find(|(k, _)| k == "profile")
            .map(|(_, v)| v.as_str());
        match state
            .config
            .gateway
            .mint_ticket("native-http", profile, None)
            .await
        {
            Ok(t) => extra_ticket_header = Some(t),
            Err(e) => return json_error(StatusCode::BAD_GATEWAY, &e),
        }
    }

    let ws_origin = endpoint
        .api_origin
        .replacen("https://", "wss://", 1)
        .replacen("http://", "ws://", 1);

    let encoded_query = if query_pairs.is_empty() {
        String::new()
    } else {
        let mut ser = url::form_urlencoded::Serializer::new(String::new());
        for (k, v) in &query_pairs {
            ser.append_pair(k, v);
        }
        format!("?{}", ser.finish())
    };
    let upstream_url = format!("{}{}{}", ws_origin, path, encoded_query);

    let mut client_req = match upstream_url.into_client_request() {
        Ok(r) => r,
        Err(e) => return json_error(StatusCode::BAD_GATEWAY, &e.to_string()),
    };
    if let Ok(hv) = gw_host.parse() {
        client_req.headers_mut().insert("host", hv);
    }
    if !subprotocols.is_empty() {
        if let Ok(hv) = subprotocols.join(", ").parse() {
            client_req
                .headers_mut()
                .insert("sec-websocket-protocol", hv);
        }
    }
    if let Some(ticket) = extra_ticket_header {
        if let Ok(hv) = ticket.parse() {
            client_req
                .headers_mut()
                .insert("x-hermes-gateway-ticket", hv);
        }
    }

    let (upstream_ws, upstream_resp) = match tokio_tungstenite::connect_async(client_req).await {
        Ok(pair) => pair,
        Err(e) => {
            state.config.gateway.invalidate().await;
            return json_error(
                StatusCode::BAD_GATEWAY,
                &format!("gateway websocket connect failed: {}", e),
            );
        }
    };

    let selected_proto = upstream_resp
        .headers()
        .get("sec-websocket-protocol")
        .and_then(|v| v.to_str().ok())
        .map(ToString::to_string);

    let ws_upgrade = if let Some(proto) = selected_proto {
        ws_upgrade.protocols([proto])
    } else {
        ws_upgrade
    };

    ws_upgrade.on_upgrade(move |client_ws| bridge_websockets(client_ws, upstream_ws))
}

async fn handle_frontend(State(state): State<Arc<ProxyState>>, req: Request) -> Response {
    if let Some(dev_url) = state.config.dev_url.clone() {
        if is_websocket_upgrade(req.headers()) {
            let (mut parts, body) = req.into_parts();
            if let Ok(ws_upgrade) = WebSocketUpgrade::from_request_parts(&mut parts, &state).await {
                let req = Request::from_parts(parts, body);
                return handle_dev_ws(dev_url, ws_upgrade, req).await;
            }
            let req = Request::from_parts(parts, body);
            return handle_dev_http(state, dev_url, req).await;
        }
        return handle_dev_http(state, dev_url, req).await;
    }

    handle_static(state, req).await
}

async fn handle_dev_ws(
    dev_url: String,
    ws_upgrade: WebSocketUpgrade,
    req: Request,
) -> Response {
    let ws_base = dev_url
        .trim_end_matches('/')
        .replacen("https://", "wss://", 1)
        .replacen("http://", "ws://", 1);
    let path_and_query = req
        .uri()
        .path_and_query()
        .map(|pq| pq.as_str())
        .unwrap_or("/");
    let target = format!("{}{}", ws_base, path_and_query);

    let mut client_req = match target.into_client_request() {
        Ok(r) => r,
        Err(e) => return json_error(StatusCode::BAD_GATEWAY, &e.to_string()),
    };

    if let Some(proto_hdr) = req.headers().get("sec-websocket-protocol") {
        if let Ok(s) = proto_hdr.to_str() {
            if let Ok(hv) = s.parse() {
                client_req
                    .headers_mut()
                    .insert("sec-websocket-protocol", hv);
            }
        }
    }

    let (upstream_ws, upstream_resp) = match tokio_tungstenite::connect_async(client_req).await {
        Ok(pair) => pair,
        Err(e) => {
            return json_error(
                StatusCode::BAD_GATEWAY,
                &format!("dev websocket connect failed: {}", e),
            );
        }
    };

    let selected_proto = upstream_resp
        .headers()
        .get("sec-websocket-protocol")
        .and_then(|v| v.to_str().ok())
        .map(ToString::to_string);

    let ws_upgrade = if let Some(proto) = selected_proto {
        ws_upgrade.protocols([proto])
    } else {
        ws_upgrade
    };

    ws_upgrade.on_upgrade(move |client_ws| bridge_websockets(client_ws, upstream_ws))
}

async fn handle_dev_http(state: Arc<ProxyState>, dev_url: String, req: Request) -> Response {
    let base = dev_url.trim_end_matches('/');
    let path_and_query = req
        .uri()
        .path_and_query()
        .map(|pq| pq.as_str())
        .unwrap_or("/");
    let target_url = format!("{}{}", base, path_and_query);

    let method = match reqwest::Method::from_bytes(req.method().as_str().as_bytes()) {
        Ok(m) => m,
        Err(e) => return json_error(StatusCode::BAD_REQUEST, &e.to_string()),
    };

    let req_headers = req.headers().clone();
    let body_bytes = match to_bytes(req.into_body(), MAX_API_BODY_BYTES).await {
        Ok(b) => b,
        Err(_) => return json_error(StatusCode::PAYLOAD_TOO_LARGE, "Request body too large"),
    };

    let mut upstream = state.http_client.request(method, &target_url);
    for (name, value) in &req_headers {
        let lower = name.as_str().to_ascii_lowercase();
        if matches!(
            lower.as_str(),
            "host" | "connection" | "content-length" | "transfer-encoding" | "accept-encoding"
        ) {
            continue;
        }
        if let Ok(rn) = reqwest::header::HeaderName::from_bytes(name.as_str().as_bytes()) {
            if let Ok(rv) = reqwest::header::HeaderValue::from_bytes(value.as_bytes()) {
                upstream = upstream.header(rn, rv);
            }
        }
    }
    if !body_bytes.is_empty() {
        upstream = upstream.body(body_bytes);
    }

    let resp = match upstream.send().await {
        Ok(r) => r,
        Err(e) => {
            return json_error(
                StatusCode::BAD_GATEWAY,
                &format!("dev server request failed: {}", e),
            );
        }
    };

    let is_html = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(|ct| ct.to_ascii_lowercase().contains("text/html"))
        .unwrap_or(false);

    if is_html {
        let status = StatusCode::from_u16(resp.status().as_u16()).unwrap_or(StatusCode::OK);
        let text = match resp.text().await {
            Ok(t) => t,
            Err(e) => return json_error(StatusCode::BAD_GATEWAY, &e.to_string()),
        };
        let injected = inject_bootstrap_html(&text, &state.config.session_token);
        let builder = Response::builder()
            .status(status)
            .header(CONTENT_TYPE, "text/html; charset=utf-8")
            .header(CACHE_CONTROL, "no-store");
        return builder
            .body(Body::from(injected))
            .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response());
    }

    stream_reqwest_response(resp)
}

fn embedded_asset_key(rel: &Path) -> String {
    rel.components()
        .filter_map(|c| match c {
            Component::Normal(s) => s.to_str(),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("/")
}

fn is_missing_static_asset(asset_key: &str) -> bool {
    if asset_key.starts_with("assets/") {
        return true;
    }
    let Some(ext) = Path::new(asset_key)
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
    else {
        return false;
    };
    matches!(
        ext.as_str(),
        "js" | "mjs"
            | "css"
            | "map"
            | "png"
            | "jpg"
            | "jpeg"
            | "gif"
            | "svg"
            | "webp"
            | "ico"
            | "woff"
            | "woff2"
            | "ttf"
            | "otf"
            | "wasm"
            | "json"
            | "mp3"
            | "wav"
            | "ogg"
    )
}

pub fn static_cache_control(asset_key: &str) -> &'static str {
    if asset_key.starts_with("assets/") {
        "public, max-age=31536000, immutable"
    } else {
        "public, max-age=3600"
    }
}

fn looks_like_html_fallback(bytes: &[u8]) -> bool {
    let prefix = std::str::from_utf8(&bytes[..bytes.len().min(64)])
        .unwrap_or("")
        .trim_start()
        .to_ascii_lowercase();
    prefix.starts_with("<!doctype html") || prefix.starts_with("<html")
}

async fn handle_static(state: Arc<ProxyState>, req: Request) -> Response {
    let req_path = req.uri().path();
    let rel = sanitize_static_path(req_path);
    let asset_key = embedded_asset_key(&rel);

    if let Some(root) = state.config.static_dir.as_ref() {
        let candidate = root.join(&rel);

        if !rel.as_os_str().is_empty() && rel != Path::new("index.html") {
            if candidate.is_file() {
                match tokio::fs::read(&candidate).await {
                    Ok(bytes) => {
                        let mime = mime_guess::from_path(&candidate)
                            .first_or_octet_stream()
                            .to_string();
                        return Response::builder()
                            .status(StatusCode::OK)
                            .header(CONTENT_TYPE, mime)
                            .header(CACHE_CONTROL, static_cache_control(&asset_key))
                            .body(Body::from(bytes))
                            .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response());
                    }
                    Err(_) => return StatusCode::NOT_FOUND.into_response(),
                }
            }
            if is_missing_static_asset(&asset_key) {
                return StatusCode::NOT_FOUND.into_response();
            }
        }

        let index_path = root.join("index.html");
        return match tokio::fs::read_to_string(&index_path).await {
            Ok(html) => {
                let injected = inject_bootstrap_html(&html, &state.config.session_token);
                Response::builder()
                    .status(StatusCode::OK)
                    .header(CONTENT_TYPE, "text/html; charset=utf-8")
                    .header(CACHE_CONTROL, "no-store")
                    .body(Body::from(injected))
                    .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
            }
            Err(_) => (
                StatusCode::NOT_FOUND,
                "index.html not found in static directory",
            )
                .into_response(),
        };
    }

    let Some(app) = state.config.app_handle.as_ref().and_then(|slot| slot.get()) else {
        return (
            StatusCode::SERVICE_UNAVAILABLE,
            "Frontend static directory not found. Build dist-webapp or set HERMESBOT_DEV_URL.",
        )
            .into_response();
    };

    let resolver = app.asset_resolver();
    if !asset_key.is_empty() && asset_key != "index.html" {
        let resolved = resolver
            .get(asset_key.clone())
            .or_else(|| resolver.get(format!("/{}", asset_key)));
        if let Some(asset) = resolved {
            if is_missing_static_asset(&asset_key)
                && (asset.mime_type.starts_with("text/html")
                    || looks_like_html_fallback(&asset.bytes))
            {
                return StatusCode::NOT_FOUND.into_response();
            }
            let mime = mime_guess::from_path(&rel)
                .first_raw()
                .map(ToString::to_string)
                .unwrap_or(asset.mime_type);
            return Response::builder()
                .status(StatusCode::OK)
                .header(CONTENT_TYPE, mime)
                .header(CACHE_CONTROL, static_cache_control(&asset_key))
                .body(Body::from(asset.bytes))
                .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response());
        }
        if is_missing_static_asset(&asset_key) {
            return StatusCode::NOT_FOUND.into_response();
        }
    }

    let index_asset = resolver
        .get("index.html".to_string())
        .or_else(|| resolver.get("/index.html".to_string()));
    match index_asset {
        Some(asset) => {
            let html = String::from_utf8_lossy(&asset.bytes);
            let injected = inject_bootstrap_html(&html, &state.config.session_token);
            Response::builder()
                .status(StatusCode::OK)
                .header(CONTENT_TYPE, "text/html; charset=utf-8")
                .header(CACHE_CONTROL, "no-store")
                .body(Body::from(injected))
                .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
        }
        None => (
            StatusCode::NOT_FOUND,
            "index.html not found in embedded assets",
        )
            .into_response(),
    }
}

fn sanitize_static_path(path: &str) -> PathBuf {
    let trimmed = path.trim_start_matches('/');
    let mut clean = PathBuf::new();
    for comp in Path::new(trimmed).components() {
        if let Component::Normal(seg) = comp {
            clean.push(seg);
        }
    }
    clean
}

fn should_strip_request_header(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    matches!(
        lower.as_str(),
        "host"
            | "origin"
            | "connection"
            | "content-length"
            | "transfer-encoding"
            | "x-hermes-session-token"
            | "x-hermes-gateway-ticket"
    ) || lower.starts_with("x-forwarded-")
}

fn stream_reqwest_response(resp: reqwest::Response) -> Response {
    let status = StatusCode::from_u16(resp.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    let mut headers = HeaderMap::new();
    for (name, value) in resp.headers() {
        let lower = name.as_str().to_ascii_lowercase();
        if matches!(
            lower.as_str(),
            "connection" | "transfer-encoding" | "keep-alive" | "upgrade"
        ) {
            continue;
        }
        if let (Ok(hn), Ok(hv)) = (
            HeaderName::from_bytes(name.as_str().as_bytes()),
            HeaderValue::from_bytes(value.as_bytes()),
        ) {
            headers.append(hn, hv);
        }
    }

    let body = Body::from_stream(resp.bytes_stream());
    let mut out = Response::new(body);
    *out.status_mut() = status;
    *out.headers_mut() = headers;
    out
}

async fn bridge_websockets(
    client_ws: WebSocket,
    upstream_ws: tokio_tungstenite::WebSocketStream<
        tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>,
    >,
) {
    let (mut client_tx, mut client_rx) = client_ws.split();
    let (mut upstream_tx, mut upstream_rx) = upstream_ws.split();

    let c_to_u = async {
        while let Some(Ok(msg)) = client_rx.next().await {
            let mapped = match msg {
                AxumWsMessage::Text(t) => TungWsMessage::Text(t.to_string().into()),
                AxumWsMessage::Binary(b) => TungWsMessage::Binary(b),
                AxumWsMessage::Ping(p) => TungWsMessage::Ping(p),
                AxumWsMessage::Pong(p) => TungWsMessage::Pong(p),
                AxumWsMessage::Close(_) => {
                    let _ = upstream_tx.send(TungWsMessage::Close(None)).await;
                    break;
                }
            };
            if upstream_tx.send(mapped).await.is_err() {
                break;
            }
        }
    };

    let u_to_c = async {
        while let Some(Ok(msg)) = upstream_rx.next().await {
            let mapped = match msg {
                TungWsMessage::Text(t) => AxumWsMessage::Text(t.to_string().into()),
                TungWsMessage::Binary(b) => AxumWsMessage::Binary(b),
                TungWsMessage::Ping(p) => AxumWsMessage::Ping(p),
                TungWsMessage::Pong(p) => AxumWsMessage::Pong(p),
                TungWsMessage::Close(_) => {
                    let _ = client_tx.send(AxumWsMessage::Close(None)).await;
                    break;
                }
                TungWsMessage::Frame(_) => continue,
            };
            if client_tx.send(mapped).await.is_err() {
                break;
            }
        }
    };

    tokio::select! {
        _ = c_to_u => {}
        _ = u_to_c => {}
    }
}

fn json_ok(value: serde_json::Value) -> Response {
    Response::builder()
        .status(StatusCode::OK)
        .header(CONTENT_TYPE, "application/json")
        .header(CACHE_CONTROL, "no-store")
        .body(Body::from(value.to_string()))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

fn json_error(status: StatusCode, detail: &str) -> Response {
    let payload = serde_json::json!({ "detail": detail });
    Response::builder()
        .status(status)
        .header(CONTENT_TYPE, "application/json")
        .header(CACHE_CONTROL, "no-store")
        .body(Body::from(payload.to_string()))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_inject_bootstrap_html() {
        let html = "<!doctype html><html><head><meta charset=\"utf-8\"><script type=\"module\" src=\"/app.js\"></script></head><body></body></html>";
        let out = inject_bootstrap_html(html, "tok-123");
        let script_idx = out.find("window.__HERMES_UI_SURFACE__=\"webapp\"").unwrap();
        let module_idx = out.find("<script type=\"module\"").unwrap();
        assert!(script_idx < module_idx);
        assert!(out.contains("window.__HERMES_BASE_PATH__=\"\""));
        assert!(out.contains("window.__HERMES_AUTH_REQUIRED__=false"));
        assert!(out.contains("window.__HERMES_DASHBOARD_PROFILE__=\"default\""));
        assert!(out.contains("window.__HERMESBOT_FRAMELESS__=true"));
        assert!(out.contains("window.__HERMESBOT_SESSION_TOKEN__=\"tok-123\""));
        assert!(out.contains("window.__HERMESBOT_WINDOW__="));
        assert!(out.contains("openExternal:"));
        assert!(out.contains("revealLogs:"));
        assert!(out.contains("'X-Hermes-Session-Token':\"tok-123\""));
        assert!(out.contains("data-tauri-drag-region"));
        assert!(out.contains("hermes.webapp.session.v1:"));
        assert!(out.contains("\"tok-123\""));
        assert_eq!(out.matches("'X-Hermes-Session-Token':\"tok-123\"").count(), 7);
    }

    #[test]
    fn test_socket_ticket_purpose_mapping() {
        assert_eq!(socket_ticket_target(""), Some(("interactive", Some("host"))));
        assert_eq!(
            socket_ticket_target("gateway"),
            Some(("interactive", Some("host")))
        );
        assert_eq!(
            socket_ticket_target("speak-stream"),
            Some(("interactive", None))
        );
        assert_eq!(
            socket_ticket_target("transcribe-stream"),
            Some(("interactive", None))
        );
        assert_eq!(
            socket_ticket_target("host-terminal"),
            Some(("interactive", None))
        );
        assert_eq!(socket_ticket_target("plugin"), Some(("native-http", None)));
        assert_eq!(socket_ticket_target("unknown"), None);
    }

    #[test]
    fn test_native_grant_purpose() {
        assert_eq!(
            native_grant_purpose("/api/profiles", &Method::POST),
            "native-profile-create"
        );
        assert_eq!(
            native_grant_purpose("/api/profiles", &Method::GET),
            "native-http"
        );
        assert_eq!(
            native_grant_purpose("/api/profiles/work", &Method::PATCH),
            "native-profile-registry"
        );
        assert_eq!(
            native_grant_purpose("/api/profiles/work", &Method::DELETE),
            "native-profile-registry"
        );
        assert_eq!(
            native_grant_purpose("/api/profiles/work/config", &Method::PATCH),
            "native-http"
        );
        assert_eq!(
            native_grant_purpose("/api/profiles/sessions", &Method::DELETE),
            "native-http"
        );
    }

    #[test]
    fn test_scoped_profile_handles_recents_profile_all() {
        assert!(is_all_profiles_sidebar(
            "/api/profiles/sessions/sidebar",
            Some("recents_profile=all&recents_limit=20&profile=default"),
            &Method::GET
        ));
        assert!(!is_all_profiles_sidebar(
            "/api/profiles/sessions/sidebar",
            Some("recents_profile=work&profile=work"),
            &Method::GET
        ));
        assert_eq!(
            scoped_profile_from_request(
                "/api/profiles/sessions/sidebar",
                Some("recents_profile=all&profile=default"),
                &Method::GET,
                None
            ),
            Some("default".to_string())
        );
        assert_eq!(
            scoped_profile_from_request(
                "/api/profiles/sessions/sidebar",
                Some("recents_profile=work&profile=default"),
                &Method::GET,
                None
            ),
            Some("work".to_string())
        );
    }

    #[test]
    fn test_merge_sidebar_responses() {
        let merged = merge_sidebar_responses(
            vec![
                (
                    "default".to_string(),
                    Ok(serde_json::json!({
                        "recents": { "sessions": [{ "id": "d1", "last_active": 100.0 }] },
                        "cron": { "sessions": [{ "id": "dc", "last_active": 50.0 }] },
                        "messaging": { "sessions": [{ "id": "dm", "last_active": 80.0 }], "total": 1 }
                    })),
                ),
                (
                    "work".to_string(),
                    Ok(serde_json::json!({
                        "recents": { "sessions": [{ "id": "w1", "last_active": 200.0 }] },
                        "cron": { "sessions": [] },
                        "messaging": { "sessions": [{ "id": "wm", "last_active": 90.0 }], "total": 2 }
                    })),
                ),
            ],
            20,
            50,
            100,
        );
        assert_eq!(merged["recents"]["sessions"][0]["id"], "w1");
        assert_eq!(merged["recents"]["sessions"][1]["id"], "d1");
        assert_eq!(merged["cron"]["sessions"][0]["id"], "dc");
        assert_eq!(merged["messaging"]["sessions"][0]["id"], "wm");
        assert_eq!(merged["messaging"]["total"], 3);
    }

    #[test]
    fn test_all_profiles_cron_jobs_detection() {
        assert!(is_all_profiles_cron_jobs("/api/cron/jobs", None, &Method::GET));
        assert!(is_all_profiles_cron_jobs(
            "/api/cron/jobs",
            Some("profile=all"),
            &Method::GET
        ));
        assert!(!is_all_profiles_cron_jobs(
            "/api/cron/jobs",
            Some("profile=default"),
            &Method::GET
        ));
        assert!(!is_all_profiles_cron_jobs("/api/cron/jobs", None, &Method::POST));
    }

    #[tokio::test]
    async fn test_bind_loopback_listener_prefers_first_port_and_falls_back() {
        let occupied = TcpListener::bind("127.0.0.1:0").await.expect("bind occupied");
        let p1 = occupied.local_addr().unwrap().port();
        let probe = TcpListener::bind("127.0.0.1:0").await.expect("bind probe");
        let p2 = probe.local_addr().unwrap().port();
        drop(probe);

        let chosen = bind_loopback_listener(&[p1, p2])
            .await
            .expect("fallback bind");
        assert_eq!(chosen.local_addr().unwrap().port(), p2);
        drop(chosen);

        let direct = bind_loopback_listener(&[p2])
            .await
            .expect("preferred bind");
        assert_eq!(direct.local_addr().unwrap().port(), p2);
    }

    #[test]
    fn test_embedded_asset_key_and_missing_asset_classification() {
        let rel = sanitize_static_path("/assets/index-abc123.js");
        assert_eq!(embedded_asset_key(&rel), "assets/index-abc123.js");
        assert!(is_missing_static_asset("assets/index-abc123.js"));
        assert!(is_missing_static_asset("assets/missing"));
        assert!(is_missing_static_asset("apple-touch-icon.png"));

        let traversal = sanitize_static_path("/../../assets/app.css");
        assert_eq!(embedded_asset_key(&traversal), "assets/app.css");

        let spa = sanitize_static_path("/settings/appearance");
        assert_eq!(embedded_asset_key(&spa), "settings/appearance");
        assert!(!is_missing_static_asset("settings/appearance"));
        assert!(!is_missing_static_asset(""));
    }

    #[test]
    fn test_static_cache_control_headers() {
        assert_eq!(
            static_cache_control("assets/index-abc123.js"),
            "public, max-age=31536000, immutable"
        );
        assert_eq!(
            static_cache_control("assets/style-def456.css"),
            "public, max-age=31536000, immutable"
        );
        assert_eq!(
            static_cache_control("apple-touch-icon.png"),
            "public, max-age=3600"
        );
    }

    #[test]
    fn test_validate_external_url_scheme_allowlist() {
        assert!(validate_external_url("https://github.com/maybegrim/Caduceus").is_ok());
        assert!(validate_external_url("http://example.com").is_ok());
        assert!(validate_external_url("mailto:support@example.com").is_ok());
        assert!(validate_external_url("javascript:alert(1)").is_err());
        assert!(validate_external_url("file:///etc/passwd").is_err());
        assert!(validate_external_url("data:text/html,hi").is_err());
        assert!(validate_external_url("").is_err());
    }

    #[test]
    fn test_sanitize_upload_filename() {
        assert_eq!(sanitize_upload_filename(Some("report.pdf")), "report.pdf");
        assert_eq!(
            sanitize_upload_filename(Some("../../etc/passwd")),
            "passwd"
        );
        assert_eq!(
            sanitize_upload_filename(Some(r"C:\Users\Example\my file (1).png")),
            "my-file-1.png"
        );
        assert_eq!(
            sanitize_upload_filename(Some("日本語ファイル.txt")),
            "attachment.txt"
        );
        assert_eq!(sanitize_upload_filename(Some("")), "attachment");
        assert_eq!(sanitize_upload_filename(None), "attachment");
        let long_name = format!("{}.txt", "a".repeat(200));
        let sanitized = sanitize_upload_filename(Some(&long_name));
        assert!(sanitized.len() <= 120);
        assert!(sanitized.ends_with(".txt"));
    }

    #[test]
    fn test_strip_local_file_ticket_query() {
        assert_eq!(
            strip_local_file_ticket_query(
                "/api/fs/download",
                Some("path=%2Ftmp%2Fa.png&ticket=tok-local&profile=default"),
                "tok-local"
            ),
            Some("path=%2Ftmp%2Fa.png&profile=default".to_string())
        );
        assert_eq!(
            strip_local_file_ticket_query(
                "/api/files/stream",
                Some("ticket=tok-local"),
                "tok-local"
            ),
            None
        );
        assert_eq!(
            strip_local_file_ticket_query(
                "/api/fs/download",
                Some("path=a.png&ticket=other-ticket"),
                "tok-local"
            ),
            Some("path=a.png&ticket=other-ticket".to_string())
        );
        assert_eq!(
            strip_local_file_ticket_query(
                "/api/other",
                Some("ticket=tok-local"),
                "tok-local"
            ),
            Some("ticket=tok-local".to_string())
        );
    }

    fn build_multipart_body(boundary: &str, field_name: &str, filename: &str, content: &[u8]) -> Vec<u8> {
        let mut body = Vec::new();
        body.extend_from_slice(format!("--{}\r\n", boundary).as_bytes());
        body.extend_from_slice(
            format!(
                "Content-Disposition: form-data; name=\"{}\"; filename=\"{}\"\r\nContent-Type: application/octet-stream\r\n\r\n",
                field_name, filename
            )
            .as_bytes(),
        );
        body.extend_from_slice(content);
        body.extend_from_slice(format!("\r\n--{}--\r\n", boundary).as_bytes());
        body
    }

    #[tokio::test]
    async fn test_local_file_upload_and_files_ticket_routes() {
        let temp_home = std::env::temp_dir().join(format!(
            "caduceus-upload-test-{}",
            uuid::Uuid::new_v4().simple()
        ));
        let named_profile_dir = temp_home.join("profiles").join("atlas");
        std::fs::create_dir_all(&named_profile_dir).expect("create temp profile dir");

        let state = Arc::new(ProxyState {
            config: ProxyConfig {
                gateway: Arc::new(GatewayClient::new()),
                dev_url: None,
                static_dir: None,
                session_token: "sess-token-xyz".to_string(),
                app_handle: None,
                updater: None,
                backend_updater: None,
                close_to_tray: None,
            },
            http_client: reqwest::Client::new(),
            profiles_cache: Arc::new(RwLock::new(None)),
            local_file_ticket: uuid::Uuid::new_v4().to_string(),
            bound_port: Arc::new(OnceLock::new()),
            hermes_home_override: Some(temp_home.clone()),
        });

        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let port = listener.local_addr().unwrap().port();
        let _ = state.bound_port.set(port);
        let app = build_proxy_router(state);
        let server = tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        let client = reqwest::Client::new();
        let base = format!("http://127.0.0.1:{}", port);

        let ticket_resp = client
            .post(format!("{}/api/files/ticket", base))
            .header("X-Hermes-Session-Token", "sess-token-xyz")
            .send()
            .await
            .expect("files ticket");
        assert_eq!(ticket_resp.status(), reqwest::StatusCode::OK);
        let ticket_json: serde_json::Value =
            serde_json::from_str(&ticket_resp.text().await.unwrap()).unwrap();
        let file_ticket = ticket_json["ticket"].as_str().unwrap();
        assert!(!file_ticket.is_empty());
        assert_ne!(file_ticket, "sess-token-xyz");

        let boundary = "----CaduceusTestBoundary";
        let payload = b"hello caduceus upload";
        let default_resp = client
            .post(format!("{}/api/chat/file-upload", base))
            .header("X-Hermes-Session-Token", "sess-token-xyz")
            .header(
                "content-type",
                format!("multipart/form-data; boundary={}", boundary),
            )
            .body(build_multipart_body(boundary, "file", "notes.txt", payload))
            .send()
            .await
            .expect("default upload");
        assert_eq!(default_resp.status(), reqwest::StatusCode::OK);
        let default_json: serde_json::Value =
            serde_json::from_str(&default_resp.text().await.unwrap()).unwrap();
        assert_eq!(default_json["ok"], true);
        assert_eq!(default_json["size"], payload.len());
        let saved_default = PathBuf::from(default_json["path"].as_str().unwrap());
        assert_eq!(std::fs::read(&saved_default).unwrap(), payload);

        let named_resp = client
            .post(format!("{}/api/chat/file-upload?profile=atlas", base))
            .header("X-Hermes-Session-Token", "sess-token-xyz")
            .header(
                "content-type",
                format!("multipart/form-data; boundary={}", boundary),
            )
            .body(build_multipart_body(boundary, "file", "pic.png", b"PNGDATA"))
            .send()
            .await
            .expect("named upload");
        assert_eq!(named_resp.status(), reqwest::StatusCode::OK);
        let named_json: serde_json::Value =
            serde_json::from_str(&named_resp.text().await.unwrap()).unwrap();
        let saved_named = PathBuf::from(named_json["path"].as_str().unwrap());
        assert!(saved_named.starts_with(&named_profile_dir));
        assert_eq!(std::fs::read(&saved_named).unwrap(), b"PNGDATA");

        let missing_profile_resp = client
            .post(format!("{}/api/chat/file-upload?profile=deleted-bot", base))
            .header("X-Hermes-Session-Token", "sess-token-xyz")
            .header(
                "content-type",
                format!("multipart/form-data; boundary={}", boundary),
            )
            .body(build_multipart_body(boundary, "file", "a.txt", b"x"))
            .send()
            .await
            .expect("missing profile upload");
        assert_eq!(missing_profile_resp.status(), reqwest::StatusCode::NOT_FOUND);
        assert!(!temp_home.join("profiles").join("deleted-bot").exists());

        let bad_profile_resp = client
            .post(format!("{}/api/chat/file-upload?profile=..%2Fescape", base))
            .header("X-Hermes-Session-Token", "sess-token-xyz")
            .header(
                "content-type",
                format!("multipart/form-data; boundary={}", boundary),
            )
            .body(build_multipart_body(boundary, "file", "a.txt", b"x"))
            .send()
            .await
            .expect("bad profile upload");
        assert_eq!(bad_profile_resp.status(), reqwest::StatusCode::BAD_REQUEST);

        let missing_field_resp = client
            .post(format!("{}/api/chat/file-upload", base))
            .header("X-Hermes-Session-Token", "sess-token-xyz")
            .header(
                "content-type",
                format!("multipart/form-data; boundary={}", boundary),
            )
            .body(format!(
                "--{}\r\nContent-Disposition: form-data; name=\"other\"\r\n\r\nval\r\n--{}--\r\n",
                boundary, boundary
            ))
            .send()
            .await
            .expect("missing file field");
        assert_eq!(missing_field_resp.status(), reqwest::StatusCode::BAD_REQUEST);

        let oversized = vec![0u8; MAX_CHAT_FILE_UPLOAD_BYTES + 1];
        let oversized_resp = client
            .post(format!("{}/api/chat/file-upload", base))
            .header("X-Hermes-Session-Token", "sess-token-xyz")
            .header(
                "content-type",
                format!("multipart/form-data; boundary={}", boundary),
            )
            .body(build_multipart_body(boundary, "file", "big.bin", &oversized))
            .send()
            .await
            .expect("oversized upload");
        assert_eq!(
            oversized_resp.status(),
            reqwest::StatusCode::PAYLOAD_TOO_LARGE
        );

        server.abort();
        let _ = std::fs::remove_dir_all(&temp_home);
    }

    #[tokio::test]
    async fn test_boot_and_backend_update_routes() {
        let ep = crate::gateway::GatewayEndpoint {
            api_origin: "http://127.0.0.1:64692".to_string(),
            instance_id: "inst-route-test".to_string(),
            profile_id: r"C:\Users\Example\Hermes".to_string(),
            control_home: None,
            runtime_protocol: 1,
            capabilities: vec!["session-authority-v1".to_string()],
            code_sha: None,
        };
        let state = Arc::new(ProxyState {
            config: ProxyConfig {
                gateway: Arc::new(GatewayClient::with_endpoint(ep)),
                dev_url: None,
                static_dir: None,
                session_token: "sess-token-boot".to_string(),
                app_handle: None,
                updater: None,
                backend_updater: Some(Arc::new(HermesBackendUpdater::new())),
                close_to_tray: None,
            },
            http_client: reqwest::Client::new(),
            profiles_cache: Arc::new(RwLock::new(None)),
            local_file_ticket: uuid::Uuid::new_v4().to_string(),
            bound_port: Arc::new(OnceLock::new()),
            hermes_home_override: None,
        });

        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let port = listener.local_addr().unwrap().port();
        let _ = state.bound_port.set(port);
        let app = build_proxy_router(state);
        let server = tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        let client = reqwest::Client::new();
        let base = format!("http://127.0.0.1:{}", port);

        let gw_status_resp = client
            .get(format!("{}/__hermesbot/gateway/status", base))
            .header("X-Hermes-Session-Token", "sess-token-boot")
            .send()
            .await
            .expect("gateway status");
        assert_eq!(gw_status_resp.status(), reqwest::StatusCode::OK);
        let gw_status: serde_json::Value =
            serde_json::from_str(&gw_status_resp.text().await.unwrap()).unwrap();
        assert_eq!(gw_status["state"], "ready");
        assert_eq!(gw_status["attempt"], 1);
        assert_eq!(gw_status["staleRestartRequired"], false);
        assert!(gw_status["staleRestartDetail"].is_null());

        let gw_ensure_resp = client
            .post(format!("{}/__hermesbot/gateway/ensure", base))
            .header("X-Hermes-Session-Token", "sess-token-boot")
            .send()
            .await
            .expect("gateway ensure");
        assert_eq!(gw_ensure_resp.status(), reqwest::StatusCode::OK);
        let gw_ensure: serde_json::Value =
            serde_json::from_str(&gw_ensure_resp.text().await.unwrap()).unwrap();
        assert_eq!(gw_ensure["state"], "ready");

        let backend_status_resp = client
            .get(format!("{}/__hermesbot/backend/update/status", base))
            .header("X-Hermes-Session-Token", "sess-token-boot")
            .send()
            .await
            .expect("backend update status");
        assert_eq!(backend_status_resp.status(), reqwest::StatusCode::OK);
        let backend_status: serde_json::Value =
            serde_json::from_str(&backend_status_resp.text().await.unwrap()).unwrap();
        assert_eq!(backend_status["state"], "idle");
        assert_eq!(
            backend_status["releaseUrl"],
            "https://github.com/NousResearch/hermes-agent/releases"
        );

        server.abort();
    }

    #[tokio::test]
    async fn test_gateway_restart_route_accepts_optional_force_body() {
        let state = Arc::new(ProxyState {
            config: ProxyConfig {
                gateway: Arc::new(GatewayClient::with_restart_hook_for_test(Arc::new(
                    |owner, force| {
                        Box::pin(async move {
                            if owner != "default" {
                                return Err("unexpected owner".to_string());
                            }
                            if !force {
                                return Err("live session would be interrupted".to_string());
                            }
                            Ok(())
                        })
                    },
                ))),
                dev_url: None,
                static_dir: None,
                session_token: "sess-token-restart".to_string(),
                app_handle: None,
                updater: None,
                backend_updater: None,
                close_to_tray: None,
            },
            http_client: reqwest::Client::new(),
            profiles_cache: Arc::new(RwLock::new(None)),
            local_file_ticket: uuid::Uuid::new_v4().to_string(),
            bound_port: Arc::new(OnceLock::new()),
            hermes_home_override: None,
        });

        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let port = listener.local_addr().unwrap().port();
        let _ = state.bound_port.set(port);
        let app = build_proxy_router(state);
        let server = tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        let client = reqwest::Client::new();
        let base = format!("http://127.0.0.1:{}", port);

        let resp = client
            .post(format!("{}/__hermesbot/gateway/restart", base))
            .header("X-Hermes-Session-Token", "sess-token-restart")
            .header("content-type", "application/json")
            .body(r#"{"force":false}"#)
            .send()
            .await
            .expect("restart route");
        assert_eq!(resp.status(), reqwest::StatusCode::OK);
        let json: serde_json::Value =
            serde_json::from_str(&resp.text().await.unwrap()).unwrap();
        assert_eq!(json["staleRestartRequired"], true);
        assert!(json["staleRestartDetail"]
            .as_str()
            .unwrap_or("")
            .contains("live session"));

        server.abort();
    }

    #[tokio::test]
    async fn test_csrf_hardening_blocks_unauth_and_cross_site() {
        let temp_static = std::env::temp_dir().join(format!(
            "caduceus-csrf-static-{}",
            uuid::Uuid::new_v4().simple()
        ));
        std::fs::create_dir_all(&temp_static).expect("create static dir");
        std::fs::write(
            temp_static.join("index.html"),
            "<!doctype html><html><head></head><body>ok</body></html>",
        )
        .expect("write index");

        let ep = crate::gateway::GatewayEndpoint {
            api_origin: "http://127.0.0.1:64692".to_string(),
            instance_id: "inst-csrf".to_string(),
            profile_id: r"C:\Users\Example\Hermes".to_string(),
            control_home: None,
            runtime_protocol: 1,
            capabilities: vec!["session-authority-v1".to_string()],
            code_sha: None,
        };
        let state = Arc::new(ProxyState {
            config: ProxyConfig {
                gateway: Arc::new(GatewayClient::with_endpoint(ep)),
                dev_url: None,
                static_dir: Some(temp_static.clone()),
                session_token: "csrf-secret-token".to_string(),
                app_handle: None,
                updater: None,
                backend_updater: None,
                close_to_tray: None,
            },
            http_client: reqwest::Client::new(),
            profiles_cache: Arc::new(RwLock::new(None)),
            local_file_ticket: uuid::Uuid::new_v4().to_string(),
            bound_port: Arc::new(OnceLock::new()),
            hermes_home_override: None,
        });

        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let port = listener.local_addr().unwrap().port();
        let _ = state.bound_port.set(port);
        let app = build_proxy_router(state);
        let server = tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        let client = reqwest::Client::new();
        let base = format!("http://127.0.0.1:{}", port);

        let index_resp = client.get(format!("{}/", base)).send().await.unwrap();
        assert_eq!(index_resp.status(), reqwest::StatusCode::OK);
        let index_html = index_resp.text().await.unwrap();
        assert!(index_html.contains("window.__HERMESBOT_SESSION_TOKEN__=\"csrf-secret-token\""));

        let unauth_post = client
            .post(format!("{}/__hermesbot/gateway/ensure", base))
            .send()
            .await
            .unwrap();
        assert_eq!(unauth_post.status(), reqwest::StatusCode::FORBIDDEN);
        let err_json: serde_json::Value =
            serde_json::from_str(&unauth_post.text().await.unwrap()).unwrap();
        assert_eq!(
            err_json["error"],
            "Forbidden: missing or invalid session token"
        );

        let unauth_upload = client
            .post(format!("{}/api/chat/file-upload", base))
            .send()
            .await
            .unwrap();
        assert_eq!(unauth_upload.status(), reqwest::StatusCode::FORBIDDEN);

        let unauth_picker = client
            .post(format!("{}/__hermesbot/dialog/pick-folder", base))
            .header("content-type", "application/json")
            .body("{}")
            .send()
            .await
            .unwrap();
        assert_eq!(unauth_picker.status(), reqwest::StatusCode::FORBIDDEN);

        let wrong_tok = client
            .post(format!("{}/__hermesbot/gateway/ensure", base))
            .header("X-Hermes-Session-Token", "wrong-token")
            .send()
            .await
            .unwrap();
        assert_eq!(wrong_tok.status(), reqwest::StatusCode::FORBIDDEN);

        let cross_site_get = client
            .get(format!("{}/__hermesbot/gateway/status", base))
            .header("Sec-Fetch-Site", "cross-site")
            .send()
            .await
            .unwrap();
        assert_eq!(cross_site_get.status(), reqwest::StatusCode::FORBIDDEN);

        let evil_origin_get = client
            .get(format!("{}/__hermesbot/gateway/status", base))
            .header("Origin", "https://evil.example")
            .send()
            .await
            .unwrap();
        assert_eq!(evil_origin_get.status(), reqwest::StatusCode::FORBIDDEN);

        let wrong_port_origin = client
            .get(format!("{}/__hermesbot/gateway/status", base))
            .header("Origin", format!("http://127.0.0.1:{}", port.wrapping_add(1)))
            .send()
            .await
            .unwrap();
        assert_eq!(wrong_port_origin.status(), reqwest::StatusCode::FORBIDDEN);

        let same_origin_get = client
            .get(format!("{}/__hermesbot/gateway/status", base))
            .header("Origin", format!("http://127.0.0.1:{}", port))
            .header("Sec-Fetch-Site", "same-origin")
            .send()
            .await
            .unwrap();
        assert_eq!(same_origin_get.status(), reqwest::StatusCode::OK);

        let header_ok = client
            .post(format!("{}/__hermesbot/gateway/ensure", base))
            .header("X-Hermes-Session-Token", "csrf-secret-token")
            .send()
            .await
            .unwrap();
        assert_eq!(header_ok.status(), reqwest::StatusCode::OK);

        let bearer_ok = client
            .post(format!("{}/__hermesbot/dialog/pick-folder", base))
            .header("Authorization", "Bearer csrf-secret-token")
            .header("content-type", "application/json")
            .body("{}")
            .send()
            .await
            .unwrap();
        assert_eq!(bearer_ok.status(), reqwest::StatusCode::OK);
        let picker_json: serde_json::Value =
            serde_json::from_str(&bearer_ok.text().await.unwrap()).unwrap();
        assert_eq!(picker_json["paths"], serde_json::json!([]));

        server.abort();
        let _ = std::fs::remove_dir_all(&temp_static);
    }

    #[tokio::test]
    async fn test_handle_api_http_dead_port_retries_once() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        use tokio::io::{AsyncReadExt, AsyncWriteExt};

        let dead_listener = TcpListener::bind("127.0.0.1:0").await.expect("bind dead");
        let dead_port = dead_listener.local_addr().unwrap().port();
        drop(dead_listener);

        let live_listener = TcpListener::bind("127.0.0.1:0").await.expect("bind live");
        let live_port = live_listener.local_addr().unwrap().port();
        let upstream = tokio::spawn(async move {
            let (mut sock, _) = live_listener.accept().await.expect("accept live");
            let mut buf = [0u8; 2048];
            let n = sock.read(&mut buf).await.unwrap_or(0);
            let req_str = String::from_utf8_lossy(&buf[..n]);
            assert!(req_str.to_ascii_lowercase().contains("x-hermes-gateway-ticket: ticket-2"));
            let _ = sock
                .write_all(
                    b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 11\r\nConnection: close\r\n\r\n{\"ok\":true}",
                )
                .await;
        });

        let refresh_calls = Arc::new(AtomicUsize::new(0));
        let ticket_calls = Arc::new(AtomicUsize::new(0));
        let rc = refresh_calls.clone();
        let tc = ticket_calls.clone();

        let dead_ep = crate::gateway::GatewayEndpoint {
            api_origin: format!("http://127.0.0.1:{}", dead_port),
            instance_id: "inst-old".to_string(),
            profile_id: r"C:\Users\Example\Hermes".to_string(),
            control_home: None,
            runtime_protocol: 1,
            capabilities: vec!["session-authority-v1".to_string()],
            code_sha: None,
        };
        let gateway = Arc::new(GatewayClient::with_recovery_hooks_for_test(
            dead_ep,
            Arc::new(move || {
                let counter = rc.clone();
                Box::pin(async move {
                    counter.fetch_add(1, Ordering::SeqCst);
                    Ok(crate::gateway::GatewayEndpoint {
                        api_origin: format!("http://127.0.0.1:{}", live_port),
                        instance_id: "inst-new".to_string(),
                        profile_id: r"C:\Users\Example\Hermes".to_string(),
                        control_home: None,
                        runtime_protocol: 1,
                        capabilities: vec!["session-authority-v1".to_string()],
                        code_sha: None,
                    })
                })
            }),
            Some(Arc::new(move |_, _, _| {
                let counter = tc.clone();
                Box::pin(async move {
                    let n = counter.fetch_add(1, Ordering::SeqCst) + 1;
                    Ok(format!("ticket-{}", n))
                })
            })),
        ));

        let state = Arc::new(ProxyState {
            config: ProxyConfig {
                gateway: gateway.clone(),
                dev_url: None,
                static_dir: None,
                session_token: "retry-tok".to_string(),
                app_handle: None,
                updater: None,
                backend_updater: None,
                close_to_tray: None,
            },
            http_client: reqwest::Client::new(),
            profiles_cache: Arc::new(RwLock::new(None)),
            local_file_ticket: uuid::Uuid::new_v4().to_string(),
            bound_port: Arc::new(OnceLock::new()),
            hermes_home_override: None,
        });

        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind proxy");
        let port = listener.local_addr().unwrap().port();
        let _ = state.bound_port.set(port);
        let app = build_proxy_router(state);
        let server = tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        let client = reqwest::Client::new();
        let resp = client
            .post(format!("http://127.0.0.1:{}/api/ping", port))
            .header("X-Hermes-Session-Token", "retry-tok")
            .header("content-type", "application/json")
            .body(r#"{"msg":"hi"}"#)
            .send()
            .await
            .expect("retry request");
        assert_eq!(resp.status(), reqwest::StatusCode::OK);
        assert_eq!(resp.text().await.unwrap(), r#"{"ok":true}"#);
        assert_eq!(refresh_calls.load(Ordering::SeqCst), 1);
        assert_eq!(ticket_calls.load(Ordering::SeqCst), 2);
        assert_eq!(
            gateway.ensure_cached().await.unwrap().endpoint.instance_id,
            "inst-new"
        );

        let _ = upstream.await;
        server.abort();
    }

    #[tokio::test]
    async fn test_handle_api_ws_invalidates_cache_on_failed_dial() {
        let dead_listener = TcpListener::bind("127.0.0.1:0").await.expect("bind dead");
        let dead_port = dead_listener.local_addr().unwrap().port();
        drop(dead_listener);

        let dead_ep = crate::gateway::GatewayEndpoint {
            api_origin: format!("http://127.0.0.1:{}", dead_port),
            instance_id: "inst-ws-dead".to_string(),
            profile_id: r"C:\Users\Example\Hermes".to_string(),
            control_home: None,
            runtime_protocol: 1,
            capabilities: vec!["session-authority-v1".to_string()],
            code_sha: None,
        };
        let gateway = Arc::new(GatewayClient::with_endpoint(dead_ep));
        assert!(gateway.has_cached().await);

        let state = Arc::new(ProxyState {
            config: ProxyConfig {
                gateway: gateway.clone(),
                dev_url: None,
                static_dir: None,
                session_token: "ws-tok".to_string(),
                app_handle: None,
                updater: None,
                backend_updater: None,
                close_to_tray: None,
            },
            http_client: reqwest::Client::new(),
            profiles_cache: Arc::new(RwLock::new(None)),
            local_file_ticket: uuid::Uuid::new_v4().to_string(),
            bound_port: Arc::new(OnceLock::new()),
            hermes_home_override: None,
        });

        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind proxy");
        let port = listener.local_addr().unwrap().port();
        let _ = state.bound_port.set(port);
        let app = build_proxy_router(state);
        let server = tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        let ws_url = format!("ws://127.0.0.1:{}/api/ws", port);
        let mut req = ws_url.into_client_request().unwrap();
        req.headers_mut().insert(
            "origin",
            format!("http://127.0.0.1:{}", port).parse().unwrap(),
        );
        let err = tokio_tungstenite::connect_async(req)
            .await
            .expect_err("expected 502 on dead upstream");
        match err {
            tokio_tungstenite::tungstenite::Error::Http(resp) => {
                assert_eq!(resp.status(), http::StatusCode::BAD_GATEWAY);
            }
            other => panic!("unexpected ws error: {}", other),
        }
        assert!(!gateway.has_cached().await);

        server.abort();
    }

    #[tokio::test]
    async fn test_gateway_recheck_route_returns_reconnected_flag() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};

        let mock_listener = TcpListener::bind("127.0.0.1:0").await.expect("bind health");
        let mock_port = mock_listener.local_addr().unwrap().port();
        let mock_server = tokio::spawn(async move {
            let (mut sock, _) = mock_listener.accept().await.expect("accept");
            let mut buf = [0u8; 512];
            let _ = sock.read(&mut buf).await;
            let _ = sock
                .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok")
                .await;
        });

        let ep = crate::gateway::GatewayEndpoint {
            api_origin: format!("http://127.0.0.1:{}", mock_port),
            instance_id: "inst-recheck".to_string(),
            profile_id: r"C:\Users\Example\Hermes".to_string(),
            control_home: None,
            runtime_protocol: 1,
            capabilities: vec!["session-authority-v1".to_string()],
            code_sha: None,
        };
        let state = Arc::new(ProxyState {
            config: ProxyConfig {
                gateway: Arc::new(GatewayClient::with_endpoint(ep)),
                dev_url: None,
                static_dir: None,
                session_token: "recheck-tok".to_string(),
                app_handle: None,
                updater: None,
                backend_updater: None,
                close_to_tray: None,
            },
            http_client: reqwest::Client::new(),
            profiles_cache: Arc::new(RwLock::new(None)),
            local_file_ticket: uuid::Uuid::new_v4().to_string(),
            bound_port: Arc::new(OnceLock::new()),
            hermes_home_override: None,
        });

        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind proxy");
        let port = listener.local_addr().unwrap().port();
        let _ = state.bound_port.set(port);
        let app = build_proxy_router(state);
        let server = tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        let client = reqwest::Client::new();
        let resp = client
            .post(format!("http://127.0.0.1:{}/__hermesbot/gateway/recheck", port))
            .header("X-Hermes-Session-Token", "recheck-tok")
            .header("content-type", "application/json")
            .body(r#"{"force":false}"#)
            .send()
            .await
            .expect("recheck route");
        assert_eq!(resp.status(), reqwest::StatusCode::OK);
        let json: serde_json::Value =
            serde_json::from_str(&resp.text().await.unwrap()).unwrap();
        assert_eq!(json["state"], "ready");
        assert_eq!(json["reconnected"], false);

        mock_server.abort();
        server.abort();
    }

    #[tokio::test]
    async fn test_shell_prefs_focus_and_notify_routes_enforce_csrf() {
        let close_to_tray = Arc::new(AtomicBool::new(false));
        let ep = crate::gateway::GatewayEndpoint {
            api_origin: "http://127.0.0.1:64692".to_string(),
            instance_id: "inst-shell".to_string(),
            profile_id: r"C:\Users\Example\Hermes".to_string(),
            control_home: None,
            runtime_protocol: 1,
            capabilities: vec!["session-authority-v1".to_string()],
            code_sha: None,
        };
        let state = Arc::new(ProxyState {
            config: ProxyConfig {
                gateway: Arc::new(GatewayClient::with_endpoint(ep)),
                dev_url: None,
                static_dir: None,
                session_token: "shell-tok".to_string(),
                app_handle: None,
                updater: None,
                backend_updater: None,
                close_to_tray: Some(close_to_tray.clone()),
            },
            http_client: reqwest::Client::new(),
            profiles_cache: Arc::new(RwLock::new(None)),
            local_file_ticket: uuid::Uuid::new_v4().to_string(),
            bound_port: Arc::new(OnceLock::new()),
            hermes_home_override: None,
        });

        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind proxy");
        let port = listener.local_addr().unwrap().port();
        let _ = state.bound_port.set(port);
        let app = build_proxy_router(state);
        let server = tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        let client = reqwest::Client::new();
        let base = format!("http://127.0.0.1:{}", port);

        for (path, body) in [
            ("/__hermesbot/shell/prefs", r#"{"closeToTray":true}"#),
            ("/__hermesbot/window/focus", "{}"),
            ("/__hermesbot/notify", r#"{"title":"Hi","body":"There"}"#),
        ] {
            let resp = client
                .post(format!("{}{}", base, path))
                .header("content-type", "application/json")
                .body(body)
                .send()
                .await
                .expect("unauth post");
            assert_eq!(resp.status(), reqwest::StatusCode::FORBIDDEN);
        }

        let get_resp = client
            .get(format!("{}/__hermesbot/shell/prefs", base))
            .header("X-Hermes-Session-Token", "shell-tok")
            .send()
            .await
            .expect("get prefs");
        assert_eq!(get_resp.status(), reqwest::StatusCode::OK);
        let initial: serde_json::Value =
            serde_json::from_str(&get_resp.text().await.unwrap()).unwrap();
        assert_eq!(initial["closeToTray"], false);
        assert_eq!(initial["launchAtLogin"], false);
        assert_eq!(initial["launchAtLoginSupported"], false);

        let post_resp = client
            .post(format!("{}/__hermesbot/shell/prefs", base))
            .header("X-Hermes-Session-Token", "shell-tok")
            .header("content-type", "application/json")
            .body(r#"{"closeToTray":true}"#)
            .send()
            .await
            .expect("update prefs");
        assert_eq!(post_resp.status(), reqwest::StatusCode::OK);
        let updated: serde_json::Value =
            serde_json::from_str(&post_resp.text().await.unwrap()).unwrap();
        assert_eq!(updated["closeToTray"], true);
        assert!(close_to_tray.load(Ordering::Relaxed));

        let focus_resp = client
            .post(format!("{}/__hermesbot/window/focus", base))
            .header("X-Hermes-Session-Token", "shell-tok")
            .send()
            .await
            .expect("focus window");
        assert_eq!(focus_resp.status(), reqwest::StatusCode::OK);

        let notify_resp = client
            .post(format!("{}/__hermesbot/notify", base))
            .header("X-Hermes-Session-Token", "shell-tok")
            .header("content-type", "application/json")
            .body(r#"{"title":"Turn ready","body":"Done"}"#)
            .send()
            .await
            .expect("notify");
        assert_eq!(notify_resp.status(), reqwest::StatusCode::OK);
        let notify_json: serde_json::Value =
            serde_json::from_str(&notify_resp.text().await.unwrap()).unwrap();
        assert_eq!(notify_json["ok"], true);

        server.abort();
    }
}
