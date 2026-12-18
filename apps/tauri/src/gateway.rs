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

pub struct GatewayClient {
    cached: Arc<RwLock<Option<GatewayEndpoint>>>,
    hermes_bin: Option<String>,
}

impl GatewayClient {
    pub fn new() -> Self {
        Self {
            cached: Arc::new(RwLock::new(None)),
            hermes_bin: std::env::var("HERMES_BIN").ok().filter(|s| !s.trim().is_empty()),
        }
    }

    pub fn with_endpoint(endpoint: GatewayEndpoint) -> Self {
        Self {
            cached: Arc::new(RwLock::new(Some(endpoint))),
            hermes_bin: None,
        }
    }

    pub async fn ensure(&self) -> Result<GatewayEndpoint, String> {
        {
            let guard = self.cached.read().await;
            if let Some(ep) = guard.as_ref() {
                return Ok(ep.clone());
            }
        }
        self.refresh().await
    }

    pub async fn refresh(&self) -> Result<GatewayEndpoint, String> {
        let ep = self.discover_gateway().await?;
        let mut guard = self.cached.write().await;
        *guard = Some(ep.clone());
        Ok(ep)
    }

    pub async fn invalidate(&self) {
        let mut guard = self.cached.write().await;
        *guard = None;
    }

    async fn discover_gateway(&self) -> Result<GatewayEndpoint, String> {
        let bin = self.hermes_bin.as_deref().unwrap_or("hermes");
        let mut cmd = Command::new(bin);
        cmd.args(["gateway", "ensure", "--json"]);
        cmd.stdin(std::process::Stdio::null());
        cmd.stdout(std::process::Stdio::piped());
        cmd.stderr(std::process::Stdio::piped());
        #[cfg(windows)]
        cmd.creation_flags(CREATE_NO_WINDOW);

        let output = tokio::time::timeout(Duration::from_secs(75), cmd.output())
            .await
            .map_err(|_| "hermes gateway ensure timed out".to_string())?
            .map_err(|e| format!("failed to run {}: {}", bin, e))?;

        let stdout = String::from_utf8_lossy(&output.stdout);
        let stderr = String::from_utf8_lossy(&output.stderr);
        parse_gateway_ensure_output(output.status.code().unwrap_or(7), &stdout, &stderr)
    }

    pub async fn mint_ticket(
        &self,
        purpose: &str,
        profile: Option<&str>,
        scope: Option<&str>,
    ) -> Result<String, String> {
        let ep = self.ensure().await?;
        match mint_ticket_once(&ep, purpose, profile, scope).await {
            Ok(ticket) => Ok(ticket),
            Err(err) if is_retryable_control_error(&err) => {
                let refreshed = self.refresh().await?;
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
    endpoint: &GatewayEndpoint,
    purpose: &str,
    profile: Option<&str>,
    scope: Option<&str>,
) -> Result<String, String> {
    let profile_id = route_profile_id(endpoint, profile)?;
    let control_home = endpoint
        .control_home
        .as_deref()
        .unwrap_or(&endpoint.profile_id);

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

    let response_line = query_control_socket(control_home, line.as_bytes()).await?;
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
async fn query_control_socket(control_home: &str, request: &[u8]) -> Result<Vec<u8>, String> {
    use tokio::net::windows::named_pipe::ClientOptions;

    let resolved = resolve_home_path(control_home);
    let pipe_name = windows_pipe_name(&resolved);
    let deadline = tokio::time::Instant::now() + Duration::from_secs(PIPE_TIMEOUT_SECS);

    let client = loop {
        match ClientOptions::new()
            .security_qos_flags(PIPE_CLIENT_SQOS)
            .open(&pipe_name)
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
async fn query_control_socket(control_home: &str, request: &[u8]) -> Result<Vec<u8>, String> {
    use tokio::net::UnixStream;

    let home = PathBuf::from(resolve_home_path(control_home));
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
}
