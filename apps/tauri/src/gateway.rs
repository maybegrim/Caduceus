use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;
use tokio::sync::RwLock;
use url::Url;

const MAX_RESPONSE_BYTES: usize = 512 * 1024;
const PIPE_TIMEOUT_SECS: u64 = 5;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[cfg(windows)]
const PIPE_CLIENT_SQOS: u32 = 0x0010_0000 | 0x0001_0000;

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
pub struct GatewayEndpoint {
    pub api_origin: String,
    pub instance_id: String,
    pub profile_id: String,
    #[serde(default)]
    pub control_home: Option<String>,
    pub runtime_protocol: u32,
    #[serde(default)]
    pub capabilities: Vec<String>,
}

#[derive(Debug, Deserialize)]
struct GatewayEnsureResponse {
    state: Option<String>,
    reason_code: Option<String>,
    detail: Option<String>,
    endpoint: Option<GatewayEndpoint>,
}

#[derive(Debug, Deserialize)]
struct ControlResponse {
    ok: bool,
    error: Option<String>,
    result: Option<TicketResult>,
}

#[derive(Debug, Deserialize)]
struct TicketResult {
    ticket: String,
}

#[derive(Debug, Clone)]
pub struct CachedGateway {
    pub endpoint: GatewayEndpoint,
    pub gw_host: String,
    pub control_target: String,
}

fn build_cached_gateway(endpoint: GatewayEndpoint) -> CachedGateway {
    let gw_host = Url::parse(&endpoint.api_origin)
        .ok()
        .map(|u| {
            format!(
                "{}:{}",
                u.host_str().unwrap_or("127.0.0.1"),
                u.port_or_known_default().unwrap_or(80)
            )
        })
        .unwrap_or_else(|| "127.0.0.1".to_string());
    let control_home = endpoint
        .control_home
        .as_deref()
        .unwrap_or(&endpoint.profile_id);
    let resolved = resolve_home_path(control_home);
    #[cfg(windows)]
    let control_target = windows_pipe_name(&resolved);
    #[cfg(not(windows))]
    let control_target = resolved;
    CachedGateway {
        endpoint,
        gw_host,
        control_target,
    }
}

#[cfg(test)]
type DiscoverHook = Arc<
    dyn Fn() -> std::pin::Pin<Box<dyn std::future::Future<Output = Result<GatewayEndpoint, String>> + Send>>
        + Send
        + Sync,
>;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GatewayBootStatus {
    pub state: String,
    pub attempt: u32,
    pub detail: Option<String>,
}

impl GatewayBootStatus {
    fn idle() -> Self {
        Self {
            state: "idle".to_string(),
            attempt: 0,
            detail: None,
        }
    }

    fn ready(attempt: u32) -> Self {
        Self {
            state: "ready".to_string(),
            attempt,
            detail: None,
        }
    }
}

pub struct GatewayClient {
    cached: Arc<RwLock<Option<CachedGateway>>>,
    boot_status: Arc<RwLock<GatewayBootStatus>>,
    refresh_lock: Arc<tokio::sync::Mutex<()>>,
    hermes_bin: Option<String>,
    retry_delays: [Duration; 2],
    #[cfg(test)]
    discover_hook: Option<DiscoverHook>,
}

impl GatewayClient {
    pub fn new() -> Self {
        Self {
            cached: Arc::new(RwLock::new(None)),
            boot_status: Arc::new(RwLock::new(GatewayBootStatus::idle())),
            refresh_lock: Arc::new(tokio::sync::Mutex::new(())),
            hermes_bin: std::env::var("HERMES_BIN").ok().filter(|s| !s.trim().is_empty()),
            retry_delays: [Duration::from_secs(2), Duration::from_secs(4)],
            #[cfg(test)]
            discover_hook: None,
        }
    }

    pub fn with_endpoint(endpoint: GatewayEndpoint) -> Self {
        Self {
            cached: Arc::new(RwLock::new(Some(build_cached_gateway(endpoint)))),
            boot_status: Arc::new(RwLock::new(GatewayBootStatus::ready(1))),
            refresh_lock: Arc::new(tokio::sync::Mutex::new(())),
            hermes_bin: None,
            retry_delays: [Duration::from_secs(2), Duration::from_secs(4)],
            #[cfg(test)]
            discover_hook: None,
        }
    }

    #[cfg(test)]
    fn with_discover_hook(hook: DiscoverHook) -> Self {
        Self {
            cached: Arc::new(RwLock::new(None)),
            boot_status: Arc::new(RwLock::new(GatewayBootStatus::idle())),
            refresh_lock: Arc::new(tokio::sync::Mutex::new(())),
            hermes_bin: None,
            retry_delays: [Duration::from_millis(5), Duration::from_millis(10)],
            discover_hook: Some(hook),
        }
    }

    pub async fn boot_status(&self) -> GatewayBootStatus {
        self.boot_status.read().await.clone()
    }

    pub async fn begin_boot_if_needed(&self) -> (bool, GatewayBootStatus) {
        if self.cached.read().await.is_some() {
            let status = GatewayBootStatus::ready(1);
            *self.boot_status.write().await = status.clone();
            return (false, status);
        }
        let mut status = self.boot_status.write().await;
        if status.state == "idle" || status.state == "error" {
            let starting = GatewayBootStatus {
                state: "starting".to_string(),
                attempt: 1,
                detail: None,
            };
            *status = starting.clone();
            (true, starting)
        } else {
            (false, status.clone())
        }
    }

    pub async fn ensure_with_boot_retries(&self) -> Result<GatewayEndpoint, String> {
        {
            let guard = self.cached.read().await;
            if let Some(cached) = guard.as_ref() {
                *self.boot_status.write().await = GatewayBootStatus::ready(1);
                return Ok(cached.endpoint.clone());
            }
        }
        let _refresh_guard = self.refresh_lock.lock().await;
        {
            let guard = self.cached.read().await;
            if let Some(cached) = guard.as_ref() {
                *self.boot_status.write().await = GatewayBootStatus::ready(1);
                return Ok(cached.endpoint.clone());
            }
        }

        let max_attempts = 3u32;
        let mut last_err = String::new();
        for attempt in 1..=max_attempts {
            *self.boot_status.write().await = GatewayBootStatus {
                state: "starting".to_string(),
                attempt,
                detail: None,
            };
            match self.discover_gateway().await {
                Ok(ep) => {
                    let cached = build_cached_gateway(ep.clone());
                    *self.cached.write().await = Some(cached);
                    *self.boot_status.write().await = GatewayBootStatus::ready(attempt);
                    return Ok(ep);
                }
                Err(err) => {
                    last_err = err;
                    if attempt < max_attempts && is_retryable_boot_error(&last_err) {
                        let delay = self.retry_delays[(attempt - 1) as usize];
                        tokio::time::sleep(delay).await;
                        continue;
                    }
                    *self.boot_status.write().await = GatewayBootStatus {
                        state: "error".to_string(),
                        attempt,
                        detail: Some(last_err.clone()),
                    };
                    return Err(last_err);
                }
            }
        }

        *self.boot_status.write().await = GatewayBootStatus {
            state: "error".to_string(),
            attempt: max_attempts,
            detail: Some(last_err.clone()),
        };
        Err(last_err)
    }

    pub async fn ensure_cached(&self) -> Result<CachedGateway, String> {
        {
            let guard = self.cached.read().await;
            if let Some(cached) = guard.as_ref() {
                return Ok(cached.clone());
            }
        }
        let _refresh_guard = self.refresh_lock.lock().await;
        {
            let guard = self.cached.read().await;
            if let Some(cached) = guard.as_ref() {
                return Ok(cached.clone());
            }
        }
        let ep = self.discover_gateway().await?;
        let cached = build_cached_gateway(ep);
        let mut guard = self.cached.write().await;
        *guard = Some(cached.clone());
        drop(guard);
        *self.boot_status.write().await = GatewayBootStatus::ready(1);
        Ok(cached)
    }

    pub async fn ensure(&self) -> Result<GatewayEndpoint, String> {
        self.ensure_cached().await.map(|c| c.endpoint)
    }

    pub async fn refresh_cached(&self) -> Result<CachedGateway, String> {
        let _refresh_guard = self.refresh_lock.lock().await;
        let ep = self.discover_gateway().await?;
        let cached = build_cached_gateway(ep);
        let mut guard = self.cached.write().await;
        *guard = Some(cached.clone());
        drop(guard);
        *self.boot_status.write().await = GatewayBootStatus::ready(1);
        Ok(cached)
    }

    pub async fn refresh(&self) -> Result<GatewayEndpoint, String> {
        self.refresh_cached().await.map(|c| c.endpoint)
    }

    pub async fn invalidate(&self) {
        let mut guard = self.cached.write().await;
        *guard = None;
    }

    async fn discover_gateway(&self) -> Result<GatewayEndpoint, String> {
        #[cfg(test)]
        if let Some(hook) = &self.discover_hook {
            return (hook)().await;
        }
        let bin = self.resolve_hermes_binary();
        let mut cmd = Command::new(&bin);
        cmd.args(["gateway", "ensure", "--json", "--timeout", "90"]);
        cmd.stdin(std::process::Stdio::null());
        cmd.stdout(std::process::Stdio::piped());
        cmd.stderr(std::process::Stdio::piped());
        #[cfg(unix)]
        if let Some(augmented) = augmented_unix_path(
            std::env::var_os("PATH").as_deref(),
            std::env::var_os("HOME").as_deref(),
        ) {
            cmd.env("PATH", augmented);
        }
        #[cfg(windows)]
        cmd.creation_flags(CREATE_NO_WINDOW);

        let output = tokio::time::timeout(Duration::from_secs(105), cmd.output())
            .await
            .map_err(|_| "hermes gateway ensure timed out".to_string())?
            .map_err(|e| format!("failed to run {}: {}", bin, e))?;

        let stdout = String::from_utf8_lossy(&output.stdout);
        let stderr = String::from_utf8_lossy(&output.stderr);
        parse_gateway_ensure_output(output.status.code().unwrap_or(7), &stdout, &stderr)
    }

    fn resolve_hermes_binary(&self) -> String {
        if let Some(explicit) = &self.hermes_bin {
            return explicit.clone();
        }
        let path_env = std::env::var_os("PATH");
        let home_env = std::env::var_os("HOME");
        let userprofile_env = std::env::var_os("USERPROFILE");
        let localappdata_env = std::env::var_os("LOCALAPPDATA");
        for candidate in hermes_binary_candidates(
            path_env.as_deref(),
            home_env.as_deref(),
            userprofile_env.as_deref(),
            localappdata_env.as_deref(),
        ) {
            if is_hermes_binary_candidate(&candidate) {
                return candidate.to_string_lossy().into_owned();
            }
        }
        "hermes".to_string()
    }

    pub async fn mint_ticket(
        &self,
        purpose: &str,
        profile: Option<&str>,
        scope: Option<&str>,
    ) -> Result<String, String> {
        let cached = self.ensure_cached().await?;
        match mint_ticket_once(&cached, purpose, profile, scope).await {
            Ok(ticket) => Ok(ticket),
            Err(err) if is_retryable_control_error(&err) => {
                let refreshed = self.refresh_cached().await?;
                mint_ticket_once(&refreshed, purpose, profile, scope).await
            }
            Err(err) => Err(err),
        }
    }
}

impl Default for GatewayClient {
    fn default() -> Self {
        Self::new()
    }
}

pub fn is_hermes_binary_candidate(path: &Path) -> bool {
    if path.is_file() {
        return true;
    }
    #[cfg(windows)]
    {
        return std::fs::symlink_metadata(path)
            .map(|m| !m.is_dir())
            .unwrap_or(false);
    }
    #[cfg(not(windows))]
    {
        false
    }
}

pub fn is_retryable_boot_error(err: &str) -> bool {
    let lower = err.to_ascii_lowercase();
    lower.contains("starting")
        || lower.contains("deadline")
        || lower.contains("draining")
        || lower.contains("inaccessible")
        || lower.contains("runtime_start_failed")
        || lower.contains("timed out")
        || lower.contains("failed to run")
        || lower.contains("produced no result")
        || lower.contains("pipe")
        || lower.contains("socket")
        || lower.contains("connection")
}

pub fn hermes_binary_candidates(
    path_env: Option<&std::ffi::OsStr>,
    home_env: Option<&std::ffi::OsStr>,
    userprofile_env: Option<&std::ffi::OsStr>,
    localappdata_env: Option<&std::ffi::OsStr>,
) -> Vec<PathBuf> {
    let mut out = Vec::new();
    #[cfg(windows)]
    let exe_name = "hermes.exe";
    #[cfg(not(windows))]
    let exe_name = "hermes";

    if let Some(paths) = path_env {
        for dir in std::env::split_paths(paths) {
            if !dir.as_os_str().is_empty() {
                out.push(dir.join(exe_name));
            }
        }
    }

    #[cfg(unix)]
    {
        let _ = (userprofile_env, localappdata_env);
        if let Some(home) = home_env.map(PathBuf::from) {
            out.push(home.join(".local/bin/hermes"));
            out.push(home.join(".hermes/bin/hermes"));
        }
        out.push(PathBuf::from("/opt/homebrew/bin/hermes"));
        out.push(PathBuf::from("/usr/local/bin/hermes"));
        if let Some(home) = home_env.map(PathBuf::from) {
            out.push(home.join(".cargo/bin/hermes"));
        }
    }

    #[cfg(windows)]
    {
        let _ = home_env;
        if let Some(local) = localappdata_env.map(PathBuf::from) {
            out.push(local.join(r"Microsoft\WindowsApps\hermes.exe"));
        }
        if let Some(profile) = userprofile_env.map(PathBuf::from) {
            out.push(profile.join(r".local\bin\hermes.exe"));
        }
        if let Some(local) = localappdata_env.map(PathBuf::from) {
            out.push(local.join(r"hermes\bin\hermes.exe"));
        }
    }

    out
}

#[cfg(unix)]
fn augmented_unix_path(
    path_env: Option<&std::ffi::OsStr>,
    home_env: Option<&std::ffi::OsStr>,
) -> Option<std::ffi::OsString> {
    let mut dirs: Vec<PathBuf> = Vec::new();
    if let Some(home) = home_env.map(PathBuf::from) {
        dirs.push(home.join(".local/bin"));
    }
    dirs.push(PathBuf::from("/opt/homebrew/bin"));
    dirs.push(PathBuf::from("/usr/local/bin"));

    let existing: Vec<PathBuf> = path_env
        .map(|p| std::env::split_paths(p).collect())
        .unwrap_or_default();
    let mut merged: Vec<PathBuf> = Vec::new();
    for d in dirs.into_iter().chain(existing.into_iter()) {
        if !d.as_os_str().is_empty() && !merged.contains(&d) {
            merged.push(d);
        }
    }
    std::env::join_paths(merged).ok()
}

fn is_retryable_control_error(err: &str) -> bool {
    let lower = err.to_ascii_lowercase();
    lower.contains("pipe")
        || lower.contains("socket")
        || lower.contains("stale runtime instance")
        || lower.contains("connection")
        || lower.contains("closed")
        || lower.contains("timed out")
}

pub fn parse_gateway_ensure_output(
    exit_code: i32,
    stdout: &str,
    stderr: &str,
) -> Result<GatewayEndpoint, String> {
    let payload: GatewayEnsureResponse = serde_json::from_str(stdout.trim()).map_err(|_| {
        let reason = stderr
            .lines()
            .rev()
            .find(|l| !l.trim().is_empty())
            .unwrap_or("")
            .trim();
        if reason.is_empty() {
            format!("hermes gateway ensure produced no result (exit {})", exit_code)
        } else {
            format!(
                "hermes gateway ensure produced no result (exit {}): {}",
                exit_code, reason
            )
        }
    })?;

    let state = payload.state.as_deref().unwrap_or("");
    let is_restart_wait = state == "draining"
        && payload.reason_code.as_deref() == Some("restart_wait")
        && payload.endpoint.is_some();

    if !is_restart_wait && (exit_code != 0 || state != "ready") {
        let detail = payload.detail.as_deref().unwrap_or("").trim();
        return Err(format!(
            "gateway {} ({}){}",
            if state.is_empty() { "inaccessible" } else { state },
            payload.reason_code.as_deref().unwrap_or("ensure_failed"),
            if detail.is_empty() {
                String::new()
            } else {
                format!(": {}", detail)
            }
        ));
    }

    let endpoint = payload
        .endpoint
        .ok_or_else(|| "gateway ensure response missing endpoint".to_string())?;
    validate_local_endpoint(&endpoint)?;
    Ok(endpoint)
}

pub fn validate_local_endpoint(endpoint: &GatewayEndpoint) -> Result<(), String> {
    let parsed = Url::parse(&endpoint.api_origin)
        .map_err(|e| format!("invalid gateway api_origin: {}", e))?;
    let scheme_ok = matches!(parsed.scheme(), "http" | "https");
    let host_ok = matches!(parsed.host_str(), Some("127.0.0.1") | Some("[::1]"));
    if !scheme_ok
        || !host_ok
        || parsed.port().is_none()
        || endpoint.runtime_protocol != 1
        || endpoint.instance_id.is_empty()
        || endpoint.profile_id.is_empty()
    {
        return Err("invalid local gateway endpoint".to_string());
    }
    Ok(())
}

pub fn strip_verbatim_prefix(path: &str) -> String {
    if let Some(rest) = path.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{}", rest)
    } else if let Some(rest) = path.strip_prefix(r"\\?\") {
        rest.to_string()
    } else {
        path.to_string()
    }
}

pub fn normalize_windows_home(home: &str) -> String {
    let stripped = strip_verbatim_prefix(home).replace('/', r"\");
    let trimmed = if stripped.len() > 3 && stripped.ends_with('\\') {
        stripped.trim_end_matches('\\').to_string()
    } else {
        stripped
    };
    trimmed.to_lowercase()
}

pub fn windows_pipe_name(home: &str) -> String {
    let normalized = normalize_windows_home(home);
    let mut hasher = Sha256::new();
    hasher.update(normalized.as_bytes());
    let digest = hex::encode(hasher.finalize());
    format!(r"\\.\pipe\hermes-gateway-{}", &digest[..16])
}

fn resolve_home_path(home: &str) -> String {
    match std::fs::canonicalize(home) {
        Ok(canon) => strip_verbatim_prefix(&canon.to_string_lossy()),
        Err(_) => strip_verbatim_prefix(home),
    }
}

fn is_valid_profile_name(name: &str) -> bool {
    let mut chars = name.chars();
    match chars.next() {
        Some(c) if c.is_ascii_alphanumeric() => {}
        _ => return false,
    }
    chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

pub fn route_profile_id(
    endpoint: &GatewayEndpoint,
    profile: Option<&str>,
) -> Result<String, String> {
    let trimmed = match profile.map(str::trim) {
        Some(p) if !p.is_empty() && p != "current" => p,
        _ => return Ok(endpoint.profile_id.clone()),
    };

    let ep_path = Path::new(&endpoint.profile_id);
    let parent_is_profiles = ep_path
        .parent()
        .and_then(|p| p.file_name())
        .and_then(|n| n.to_str())
        .map(|n| n.eq_ignore_ascii_case("profiles"))
        .unwrap_or(false);

    let own_name = if parent_is_profiles {
        ep_path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("default")
    } else {
        "default"
    };

    if trimmed == own_name {
        return Ok(endpoint.profile_id.clone());
    }

    if !is_valid_profile_name(trimmed) {
        return Err("invalid profile route".to_string());
    }

    let root: PathBuf = if parent_is_profiles {
        ep_path
            .parent()
            .and_then(|p| p.parent())
            .map(Path::to_path_buf)
            .unwrap_or_else(|| ep_path.to_path_buf())
    } else {
        ep_path.to_path_buf()
    };

    let target = if trimmed == "default" {
        root
    } else {
        root.join("profiles").join(trimmed)
    };

    Ok(resolve_home_path(&target.to_string_lossy()))
}

async fn mint_ticket_once(
    cached: &CachedGateway,
    purpose: &str,
    profile: Option<&str>,
    scope: Option<&str>,
) -> Result<String, String> {
    let endpoint = &cached.endpoint;
    let profile_id = route_profile_id(endpoint, profile)?;

    let mut params = serde_json::json!({
        "profile_id": profile_id,
        "instance_id": endpoint.instance_id,
        "purpose": purpose,
    });
    if let Some(s) = scope {
        if purpose == "interactive" && s == "host" {
            params["scope"] = serde_json::Value::String("host".to_string());
        }
    }

    let request = serde_json::json!({
        "protocol": 1,
        "id": 1,
        "verb": "session-ticket",
        "params": params,
    });
    let mut line = serde_json::to_string(&request).map_err(|e| e.to_string())?;
    line.push('\n');

    let response_line = query_control_socket(&cached.control_target, line.as_bytes()).await?;
    let parsed: ControlResponse = serde_json::from_slice(&response_line)
        .map_err(|e| format!("invalid gateway ticket response: {}", e))?;

    if !parsed.ok {
        return Err(parsed
            .error
            .unwrap_or_else(|| "gateway ticket request refused".to_string()));
    }

    parsed
        .result
        .map(|r| r.ticket)
        .filter(|t| !t.is_empty())
        .ok_or_else(|| "gateway ticket response missing ticket".to_string())
}

#[cfg(windows)]
async fn query_control_socket(pipe_name: &str, request: &[u8]) -> Result<Vec<u8>, String> {
    use tokio::net::windows::named_pipe::ClientOptions;

    let deadline = tokio::time::Instant::now() + Duration::from_secs(PIPE_TIMEOUT_SECS);

    let client = loop {
        match ClientOptions::new()
            .security_qos_flags(PIPE_CLIENT_SQOS)
            .open(pipe_name)
        {
            Ok(c) => break c,
            Err(e) if e.raw_os_error() == Some(231) => {
                if tokio::time::Instant::now() >= deadline {
                    return Err("control pipe timed out waiting for busy pipe".to_string());
                }
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
            Err(e) => {
                return Err(format!("failed to open control pipe {}: {}", pipe_name, e));
            }
        }
    };

    let io_future = async {
        let mut stream = client;
        stream
            .write_all(request)
            .await
            .map_err(|e| format!("control pipe write failed: {}", e))?;
        stream
            .flush()
            .await
            .map_err(|e| format!("control pipe flush failed: {}", e))?;

        let mut reader = BufReader::new(stream);
        let mut buf = Vec::new();
        let n = reader
            .read_until(b'\n', &mut buf)
            .await
            .map_err(|e| format!("control pipe read failed: {}", e))?;
        if n == 0 {
            return Err("control pipe closed before response".to_string());
        }
        if buf.len() > MAX_RESPONSE_BYTES {
            return Err("control pipe response too large".to_string());
        }
        Ok(buf)
    };

    tokio::time::timeout_at(deadline, io_future)
        .await
        .map_err(|_| "control pipe I/O timed out".to_string())?
}

#[cfg(unix)]
async fn query_control_socket(resolved_home: &str, request: &[u8]) -> Result<Vec<u8>, String> {
    use tokio::net::UnixStream;

    let home = PathBuf::from(resolved_home);
    let direct = home.join("gateway.sock");
    let socket_path = if direct.exists() {
        direct
    } else {
        let pointer = home.join("gateway.sock.path");
        let target = tokio::fs::read_to_string(&pointer)
            .await
            .map_err(|e| format!("control socket missing: {}", e))?;
        PathBuf::from(target.trim())
    };

    let deadline = tokio::time::Instant::now() + Duration::from_secs(PIPE_TIMEOUT_SECS);
    let io_future = async {
        let mut stream = UnixStream::connect(&socket_path)
            .await
            .map_err(|e| format!("control socket connect failed: {}", e))?;
        stream
            .write_all(request)
            .await
            .map_err(|e| format!("control socket write failed: {}", e))?;
        let mut reader = BufReader::new(stream);
        let mut buf = Vec::new();
        let n = reader
            .read_until(b'\n', &mut buf)
            .await
            .map_err(|e| format!("control socket read failed: {}", e))?;
        if n == 0 {
            return Err("control socket closed before response".to_string());
        }
        if buf.len() > MAX_RESPONSE_BYTES {
            return Err("control socket response too large".to_string());
        }
        Ok(buf)
    };

    tokio::time::timeout_at(deadline, io_future)
        .await
        .map_err(|_| "control socket I/O timed out".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_windows_pipe_name_matches_python_reference() {
        assert_eq!(
            windows_pipe_name(r"C:\Users\Example\Hermes"),
            r"\\.\pipe\hermes-gateway-6ef92cef2f0e4b11"
        );
        assert_eq!(
            windows_pipe_name(r"\\?\C:\Users\Example\Hermes\"),
            r"\\.\pipe\hermes-gateway-6ef92cef2f0e4b11"
        );
        assert_eq!(
            windows_pipe_name("c:/users/example/hermes"),
            r"\\.\pipe\hermes-gateway-6ef92cef2f0e4b11"
        );
    }

    #[test]
    fn test_parse_gateway_ensure_output() {
        let sample = r#"{"state":"ready","endpoint":{"api_origin":"http://127.0.0.1:64692","instance_id":"abc123","profile_id":"C:\\Users\\Example\\Hermes","control_home":null,"runtime_protocol":1,"capabilities":["session-authority-v1"]}}"#;
        let ep = parse_gateway_ensure_output(0, sample, "").expect("should parse valid ensure");
        assert_eq!(ep.api_origin, "http://127.0.0.1:64692");
        assert_eq!(ep.instance_id, "abc123");
        assert_eq!(ep.runtime_protocol, 1);
    }

    #[test]
    fn test_route_profile_id() {
        let ep = GatewayEndpoint {
            api_origin: "http://127.0.0.1:64692".to_string(),
            instance_id: "inst".to_string(),
            profile_id: r"C:\Users\Example\Hermes".to_string(),
            control_home: None,
            runtime_protocol: 1,
            capabilities: vec!["session-authority-v1".to_string()],
        };
        assert_eq!(route_profile_id(&ep, None).unwrap(), ep.profile_id);
        assert_eq!(route_profile_id(&ep, Some("default")).unwrap(), ep.profile_id);
        assert_eq!(route_profile_id(&ep, Some("current")).unwrap(), ep.profile_id);
        assert!(route_profile_id(&ep, Some("../bad")).is_err());
        let routed = route_profile_id(&ep, Some("work")).unwrap();
        assert!(routed.ends_with(r"profiles\work") || routed.ends_with("profiles/work"));
    }

    #[test]
    fn test_hermes_binary_candidates() {
        let candidates = hermes_binary_candidates(
            Some(std::ffi::OsStr::new("/custom/bin")),
            Some(std::ffi::OsStr::new("/home/example")),
            Some(std::ffi::OsStr::new(r"C:\Users\Example")),
            Some(std::ffi::OsStr::new(r"C:\Users\Example\AppData\Local")),
        );
        assert!(!candidates.is_empty());
        assert!(candidates[0].starts_with("/custom/bin"));
        #[cfg(windows)]
        {
            assert!(candidates
                .iter()
                .any(|p| p.ends_with(r"Microsoft\WindowsApps\hermes.exe")));
            assert!(candidates.iter().any(|p| p.ends_with(r"hermes\bin\hermes.exe")));
        }
        #[cfg(unix)]
        {
            assert!(candidates
                .iter()
                .any(|p| p == Path::new("/home/example/.local/bin/hermes")));
            assert!(candidates
                .iter()
                .any(|p| p == Path::new("/opt/homebrew/bin/hermes")));
        }
    }

    #[tokio::test]
    async fn test_gateway_client_single_flight_ensure() {
        use std::sync::atomic::{AtomicUsize, Ordering};

        let calls = Arc::new(AtomicUsize::new(0));
        let calls_ref = calls.clone();
        let client = Arc::new(GatewayClient::with_discover_hook(Arc::new(move || {
            let counter = calls_ref.clone();
            Box::pin(async move {
                counter.fetch_add(1, Ordering::SeqCst);
                tokio::time::sleep(Duration::from_millis(30)).await;
                Ok(GatewayEndpoint {
                    api_origin: "http://127.0.0.1:64692".to_string(),
                    instance_id: "inst-1".to_string(),
                    profile_id: r"C:\Users\Example\Hermes".to_string(),
                    control_home: None,
                    runtime_protocol: 1,
                    capabilities: vec!["session-authority-v1".to_string()],
                })
            })
        })));

        let futs: Vec<_> = (0..8)
            .map(|_| {
                let c = client.clone();
                async move { c.ensure_cached().await }
            })
            .collect();
        let results = futures_util::future::join_all(futs).await;
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        for res in results {
            let cached = res.expect("ensure_cached should succeed");
            assert_eq!(cached.gw_host, "127.0.0.1:64692");
            assert_eq!(cached.endpoint.instance_id, "inst-1");
        }
    }

    #[test]
    fn test_is_retryable_boot_error() {
        assert!(is_retryable_boot_error("gateway starting (deadline)"));
        assert!(is_retryable_boot_error("gateway draining (restart_wait)"));
        assert!(is_retryable_boot_error("gateway inaccessible (runtime_start_failed)"));
        assert!(is_retryable_boot_error("hermes gateway ensure timed out"));
        assert!(is_retryable_boot_error("failed to run hermes: not found"));
        assert!(is_retryable_boot_error("hermes gateway ensure produced no result (exit 1)"));
        assert!(is_retryable_boot_error("control pipe closed"));
        assert!(is_retryable_boot_error("socket refused"));
        assert!(is_retryable_boot_error("connection reset"));
        assert!(!is_retryable_boot_error("invalid local gateway endpoint"));
    }

    #[tokio::test]
    async fn test_ensure_with_boot_retries_recovers_and_exhausts() {
        use std::sync::atomic::{AtomicUsize, Ordering};

        let attempts = Arc::new(AtomicUsize::new(0));
        let attempts_ref = attempts.clone();
        let recovering = GatewayClient::with_discover_hook(Arc::new(move || {
            let counter = attempts_ref.clone();
            Box::pin(async move {
                let n = counter.fetch_add(1, Ordering::SeqCst) + 1;
                if n < 2 {
                    return Err("gateway starting (deadline)".to_string());
                }
                Ok(GatewayEndpoint {
                    api_origin: "http://127.0.0.1:64692".to_string(),
                    instance_id: "inst-boot".to_string(),
                    profile_id: r"C:\Users\Example\Hermes".to_string(),
                    control_home: None,
                    runtime_protocol: 1,
                    capabilities: vec!["session-authority-v1".to_string()],
                })
            })
        }));

        let ep = recovering
            .ensure_with_boot_retries()
            .await
            .expect("should recover on attempt 2");
        assert_eq!(ep.instance_id, "inst-boot");
        assert_eq!(attempts.load(Ordering::SeqCst), 2);
        let status = recovering.boot_status().await;
        assert_eq!(status.state, "ready");
        assert_eq!(status.attempt, 2);
        assert!(status.detail.is_none());

        let fail_attempts = Arc::new(AtomicUsize::new(0));
        let fail_ref = fail_attempts.clone();
        let failing = GatewayClient::with_discover_hook(Arc::new(move || {
            let counter = fail_ref.clone();
            Box::pin(async move {
                counter.fetch_add(1, Ordering::SeqCst);
                Err("gateway inaccessible (runtime_start_failed)".to_string())
            })
        }));

        let err = failing
            .ensure_with_boot_retries()
            .await
            .expect_err("should exhaust retries");
        assert!(err.contains("runtime_start_failed"));
        assert_eq!(fail_attempts.load(Ordering::SeqCst), 3);
        let fail_status = failing.boot_status().await;
        assert_eq!(fail_status.state, "error");
        assert_eq!(fail_status.attempt, 3);
        assert_eq!(fail_status.detail.as_deref(), Some(err.as_str()));
    }

    #[test]
    fn test_is_hermes_binary_candidate() {
        let dir = std::env::temp_dir().join(format!(
            "caduceus-bin-test-{}",
            uuid::Uuid::new_v4().simple()
        ));
        std::fs::create_dir_all(&dir).expect("create dir");
        let file = dir.join("hermes");
        std::fs::write(&file, b"ok").expect("write file");
        assert!(is_hermes_binary_candidate(&file));
        assert!(!is_hermes_binary_candidate(&dir));
        assert!(!is_hermes_binary_candidate(&dir.join("missing")));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
