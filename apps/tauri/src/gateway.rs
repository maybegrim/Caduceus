use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;
use tokio::sync::RwLock;
use url::Url;

const MAX_RESPONSE_BYTES: usize = 512 * 1024;
const PIPE_TIMEOUT_SECS: u64 = 5;
const CODE_RECHECK_INTERVAL: Duration = Duration::from_secs(300);
const HEALTH_PROBE_TIMEOUT: Duration = Duration::from_secs(3);
const ENSURE_COMMAND_TIMEOUT: Duration = Duration::from_secs(180);
const MAX_BOOT_LOG_BYTES: u64 = 256 * 1024;
const MAX_BOOT_LOG_LINE_CHARS: usize = 512;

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
    #[serde(default)]
    pub code_sha: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GatewayEnsureResponse {
    state: Option<String>,
    reason_code: Option<String>,
    detail: Option<String>,
    endpoint: Option<GatewayEndpoint>,
    #[serde(default)]
    client_code_sha: Option<String>,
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
type VerdictHook = Arc<
    dyn Fn() -> std::pin::Pin<
            Box<
                dyn std::future::Future<
                        Output = Result<(GatewayEndpoint, Option<String>, bool), String>,
                    > + Send,
            >,
        > + Send
        + Sync,
>;

#[cfg(test)]
pub(crate) type RestartHook = Arc<
    dyn Fn(
            String,
            bool,
        ) -> std::pin::Pin<Box<dyn std::future::Future<Output = Result<(), String>> + Send>>
        + Send
        + Sync,
>;

#[cfg(test)]
pub(crate) type TicketHook = Arc<
    dyn Fn(
            String,
            Option<String>,
            Option<String>,
        ) -> std::pin::Pin<Box<dyn std::future::Future<Output = Result<String, String>> + Send>>
        + Send
        + Sync,
>;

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
    pub stale_restart_required: bool,
    pub stale_restart_detail: Option<String>,
}

impl GatewayBootStatus {
    fn idle() -> Self {
        Self {
            state: "idle".to_string(),
            attempt: 0,
            detail: None,
            stale_restart_required: false,
            stale_restart_detail: None,
        }
    }

    fn ready(attempt: u32) -> Self {
        Self {
            state: "ready".to_string(),
            attempt,
            detail: None,
            stale_restart_required: false,
            stale_restart_detail: None,
        }
    }
}

pub struct GatewayClient {
    cached: Arc<RwLock<Option<CachedGateway>>>,
    boot_status: Arc<RwLock<GatewayBootStatus>>,
    refresh_lock: Arc<tokio::sync::Mutex<()>>,
    restarted_stale_instances: Arc<tokio::sync::Mutex<std::collections::HashSet<String>>>,
    last_code_check: Arc<RwLock<Option<std::time::Instant>>>,
    code_check_interval: Duration,
    hermes_bin: Option<String>,
    retry_delays: [Duration; 2],
    #[cfg(test)]
    verdict_hook: Option<VerdictHook>,
    #[cfg(test)]
    restart_hook: Option<RestartHook>,
    #[cfg(test)]
    ticket_hook: Option<TicketHook>,
}

impl GatewayClient {
    pub fn new() -> Self {
        Self {
            cached: Arc::new(RwLock::new(None)),
            boot_status: Arc::new(RwLock::new(GatewayBootStatus::idle())),
            refresh_lock: Arc::new(tokio::sync::Mutex::new(())),
            restarted_stale_instances: Arc::new(tokio::sync::Mutex::new(
                std::collections::HashSet::new(),
            )),
            last_code_check: Arc::new(RwLock::new(None)),
            code_check_interval: CODE_RECHECK_INTERVAL,
            hermes_bin: std::env::var("HERMES_BIN").ok().filter(|s| !s.trim().is_empty()),
            retry_delays: [Duration::from_secs(2), Duration::from_secs(4)],
            #[cfg(test)]
            verdict_hook: None,
            #[cfg(test)]
            restart_hook: None,
            #[cfg(test)]
            ticket_hook: None,
        }
    }

    pub fn with_endpoint(endpoint: GatewayEndpoint) -> Self {
        Self {
            cached: Arc::new(RwLock::new(Some(build_cached_gateway(endpoint)))),
            boot_status: Arc::new(RwLock::new(GatewayBootStatus::ready(1))),
            refresh_lock: Arc::new(tokio::sync::Mutex::new(())),
            restarted_stale_instances: Arc::new(tokio::sync::Mutex::new(
                std::collections::HashSet::new(),
            )),
            last_code_check: Arc::new(RwLock::new(Some(std::time::Instant::now()))),
            code_check_interval: CODE_RECHECK_INTERVAL,
            hermes_bin: None,
            retry_delays: [Duration::from_secs(2), Duration::from_secs(4)],
            #[cfg(test)]
            verdict_hook: None,
            #[cfg(test)]
            restart_hook: None,
            #[cfg(test)]
            ticket_hook: None,
        }
    }

    #[cfg(test)]
    fn with_discover_hook(hook: DiscoverHook) -> Self {
        let wrapped: VerdictHook = Arc::new(move || {
            let fut = (hook)();
            Box::pin(async move { fut.await.map(|ep| (ep, None, false)) })
        });
        Self::with_verdict_hooks(wrapped, None)
    }

    #[cfg(test)]
    pub(crate) fn with_restart_hook_for_test(restart_hook: RestartHook) -> Self {
        Self {
            cached: Arc::new(RwLock::new(None)),
            boot_status: Arc::new(RwLock::new(GatewayBootStatus::idle())),
            refresh_lock: Arc::new(tokio::sync::Mutex::new(())),
            restarted_stale_instances: Arc::new(tokio::sync::Mutex::new(
                std::collections::HashSet::new(),
            )),
            last_code_check: Arc::new(RwLock::new(None)),
            code_check_interval: CODE_RECHECK_INTERVAL,
            hermes_bin: None,
            retry_delays: [Duration::from_millis(5), Duration::from_millis(10)],
            verdict_hook: None,
            restart_hook: Some(restart_hook),
            ticket_hook: None,
        }
    }

    #[cfg(test)]
    fn with_verdict_hooks(verdict_hook: VerdictHook, restart_hook: Option<RestartHook>) -> Self {
        Self {
            cached: Arc::new(RwLock::new(None)),
            boot_status: Arc::new(RwLock::new(GatewayBootStatus::idle())),
            refresh_lock: Arc::new(tokio::sync::Mutex::new(())),
            restarted_stale_instances: Arc::new(tokio::sync::Mutex::new(
                std::collections::HashSet::new(),
            )),
            last_code_check: Arc::new(RwLock::new(None)),
            code_check_interval: CODE_RECHECK_INTERVAL,
            hermes_bin: None,
            retry_delays: [Duration::from_millis(5), Duration::from_millis(10)],
            verdict_hook: Some(verdict_hook),
            restart_hook,
            ticket_hook: None,
        }
    }

    #[cfg(test)]
    pub(crate) fn with_endpoint_and_discover_hook(
        endpoint: GatewayEndpoint,
        hook: DiscoverHook,
    ) -> Self {
        Self::with_recovery_hooks_for_test(endpoint, hook, None)
    }

    #[cfg(test)]
    pub(crate) fn with_recovery_hooks_for_test(
        endpoint: GatewayEndpoint,
        hook: DiscoverHook,
        ticket_hook: Option<TicketHook>,
    ) -> Self {
        let wrapped: VerdictHook = Arc::new(move || {
            let fut = (hook)();
            Box::pin(async move { fut.await.map(|ep| (ep, None, false)) })
        });
        Self {
            cached: Arc::new(RwLock::new(Some(build_cached_gateway(endpoint)))),
            boot_status: Arc::new(RwLock::new(GatewayBootStatus::ready(1))),
            refresh_lock: Arc::new(tokio::sync::Mutex::new(())),
            restarted_stale_instances: Arc::new(tokio::sync::Mutex::new(
                std::collections::HashSet::new(),
            )),
            last_code_check: Arc::new(RwLock::new(Some(std::time::Instant::now()))),
            code_check_interval: CODE_RECHECK_INTERVAL,
            hermes_bin: None,
            retry_delays: [Duration::from_millis(5), Duration::from_millis(10)],
            verdict_hook: Some(wrapped),
            restart_hook: None,
            ticket_hook,
        }
    }

    pub async fn has_cached(&self) -> bool {
        self.cached.read().await.is_some()
    }

    pub async fn boot_status(&self) -> GatewayBootStatus {
        self.boot_status.read().await.clone()
    }

    async fn mark_boot_ready(&self, attempt: u32) {
        let mut status = self.boot_status.write().await;
        status.state = "ready".to_string();
        status.attempt = attempt;
        status.detail = None;
    }

    pub async fn begin_boot_if_needed(&self) -> (bool, GatewayBootStatus) {
        if self.cached.read().await.is_some() {
            self.mark_boot_ready(1).await;
            return (false, self.boot_status.read().await.clone());
        }
        let mut status = self.boot_status.write().await;
        if status.state == "idle" || status.state == "error" {
            let starting = GatewayBootStatus {
                state: "starting".to_string(),
                attempt: 1,
                detail: None,
                stale_restart_required: false,
                stale_restart_detail: None,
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
                self.mark_boot_ready(1).await;
                return Ok(cached.endpoint.clone());
            }
        }
        let _refresh_guard = self.refresh_lock.lock().await;
        {
            let guard = self.cached.read().await;
            if let Some(cached) = guard.as_ref() {
                self.mark_boot_ready(1).await;
                return Ok(cached.endpoint.clone());
            }
        }

        let max_attempts = 3u32;
        let mut last_err = String::new();
        for attempt in 1..=max_attempts {
            {
                let mut status = self.boot_status.write().await;
                status.state = "starting".to_string();
                status.attempt = attempt;
                status.detail = None;
            }
            match self.discover_gateway().await {
                Ok(ep) => {
                    let cached = build_cached_gateway(ep.clone());
                    *self.cached.write().await = Some(cached);
                    self.mark_boot_ready(attempt).await;
                    return Ok(ep);
                }
                Err(err) => {
                    last_err = err;
                    if attempt < max_attempts && is_retryable_boot_error(&last_err) {
                        let delay = self.retry_delays[(attempt - 1) as usize];
                        tokio::time::sleep(delay).await;
                        continue;
                    }
                    let mut status = self.boot_status.write().await;
                    status.state = "error".to_string();
                    status.attempt = attempt;
                    status.detail = Some(last_err.clone());
                    return Err(last_err);
                }
            }
        }

        let mut status = self.boot_status.write().await;
        status.state = "error".to_string();
        status.attempt = max_attempts;
        status.detail = Some(last_err.clone());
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
        self.mark_boot_ready(1).await;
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
        self.mark_boot_ready(1).await;
        Ok(cached)
    }

    pub async fn restart_owner(&self, force: bool) -> Result<GatewayBootStatus, String> {
        let owner = {
            let guard = self.cached.read().await;
            guard
                .as_ref()
                .map(|c| gateway_owner_profile(&c.endpoint))
                .unwrap_or_else(|| "default".to_string())
        };
        {
            let mut status = self.boot_status.write().await;
            status.state = "starting".to_string();
            status.detail = Some("Restarting Hermes backend…".to_string());
        }
        if let Err(reason) = self.restart_gateway_owner(&owner, force).await {
            let has_cached = self.cached.read().await.is_some();
            let mut status = self.boot_status.write().await;
            status.state = if has_cached { "ready" } else { "error" }.to_string();
            status.detail = if has_cached {
                None
            } else {
                Some(reason.clone())
            };
            status.stale_restart_required = true;
            status.stale_restart_detail = Some(reason);
            return Ok(status.clone());
        }
        self.invalidate().await;
        self.restarted_stale_instances.lock().await.clear();
        {
            let mut status = self.boot_status.write().await;
            status.stale_restart_required = false;
            status.stale_restart_detail = None;
        }
        let _ = self.ensure_with_boot_retries().await;
        Ok(self.boot_status().await)
    }

    pub async fn refresh(&self) -> Result<GatewayEndpoint, String> {
        self.refresh_cached().await.map(|c| c.endpoint)
    }

    pub async fn invalidate(&self) {
        let mut guard = self.cached.write().await;
        *guard = None;
    }

    async fn record_code_check(&self) {
        *self.last_code_check.write().await = Some(std::time::Instant::now());
    }

    async fn probe_gateway_health(
        &self,
        http_client: &reqwest::Client,
        api_origin: &str,
        gw_host: &str,
    ) -> bool {
        let url = format!("{}/api/health", api_origin.trim_end_matches('/'));
        match http_client
            .get(&url)
            .header("host", gw_host)
            .timeout(HEALTH_PROBE_TIMEOUT)
            .send()
            .await
        {
            Ok(resp) => resp.status().is_success(),
            Err(_) => false,
        }
    }

    pub async fn recheck_health(
        &self,
        http_client: &reqwest::Client,
        force_code_check: bool,
    ) -> (GatewayBootStatus, bool) {
        let cached = self.cached.read().await.clone();
        let Some(cached) = cached else {
            let _ = self.ensure_with_boot_retries().await;
            let reconnected = self.cached.read().await.is_some();
            return (self.boot_status().await, reconnected);
        };

        let healthy = self
            .probe_gateway_health(http_client, &cached.endpoint.api_origin, &cached.gw_host)
            .await;
        if !healthy {
            self.invalidate().await;
            let _ = self.ensure_with_boot_retries().await;
            return (self.boot_status().await, true);
        }

        let code_check_due = force_code_check
            || self
                .last_code_check
                .read()
                .await
                .map(|t| t.elapsed() >= self.code_check_interval)
                .unwrap_or(true);
        if !code_check_due {
            return (self.boot_status().await, false);
        }

        let _refresh_guard = self.refresh_lock.lock().await;
        let Ok(ep) = self.discover_gateway().await else {
            return (self.boot_status().await, false);
        };
        let instance_changed = ep.instance_id != cached.endpoint.instance_id
            || ep.api_origin != cached.endpoint.api_origin;
        if instance_changed {
            *self.cached.write().await = Some(build_cached_gateway(ep));
            self.mark_boot_ready(1).await;
        }
        (self.boot_status().await, instance_changed)
    }

    async fn run_ensure_verdict(&self) -> Result<(GatewayEndpoint, Option<String>, bool), String> {
        #[cfg(test)]
        if let Some(hook) = &self.verdict_hook {
            return (hook)().await;
        }
        let bin = self.resolve_hermes_binary();
        let args = ["gateway", "ensure", "--json"];
        let mut cmd = Command::new(&bin);
        cmd.args(args);
        apply_hermes_spawn_env(&mut cmd);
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

        let started = Instant::now();
        let output = match tokio::time::timeout(ENSURE_COMMAND_TIMEOUT, cmd.output()).await {
            Ok(Ok(out)) => out,
            Ok(Err(e)) => {
                let err = format!("failed to run {}: {}", bin, e);
                append_boot_log(&format!(
                    "ensure bin={} args=\"{}\" elapsed_ms={} err={}",
                    bin,
                    args.join(" "),
                    started.elapsed().as_millis(),
                    err
                ));
                return Err(err);
            }
            Err(_) => {
                let err = "hermes gateway ensure timed out".to_string();
                append_boot_log(&format!(
                    "ensure bin={} args=\"{}\" elapsed_ms={} err={}",
                    bin,
                    args.join(" "),
                    started.elapsed().as_millis(),
                    err
                ));
                return Err(err);
            }
        };

        let exit_code = output.status.code().unwrap_or(7);
        let stdout = String::from_utf8_lossy(&output.stdout);
        let stderr = String::from_utf8_lossy(&output.stderr);
        let verdict = parse_gateway_ensure_verdict(exit_code, &stdout, &stderr);
        match &verdict {
            Ok((ep, _, is_restart_wait)) => {
                append_boot_log(&format!(
                    "ensure ok bin={} args=\"{}\" exit={} elapsed_ms={} restart_wait={} instance={}",
                    bin,
                    args.join(" "),
                    exit_code,
                    started.elapsed().as_millis(),
                    is_restart_wait,
                    ep.instance_id
                ));
            }
            Err(err) => {
                append_boot_log(&format!(
                    "ensure fail bin={} args=\"{}\" exit={} elapsed_ms={} err={}",
                    bin,
                    args.join(" "),
                    exit_code,
                    started.elapsed().as_millis(),
                    err
                ));
            }
        }
        verdict
    }

    async fn run_restart_command(
        &self,
        owner_profile: &str,
        detach: bool,
        force: bool,
    ) -> Result<(i32, String, String), String> {
        let bin = self.resolve_hermes_binary();
        let mut cmd = Command::new(&bin);
        let mut args = vec!["--profile", owner_profile, "gateway", "restart"];
        if detach {
            args.push("--detach");
        }
        if force {
            args.push("--yes");
        }
        cmd.args(&args);
        apply_hermes_spawn_env(&mut cmd);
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

        let started = Instant::now();
        let output = match tokio::time::timeout(Duration::from_secs(90), cmd.output()).await {
            Ok(Ok(out)) => out,
            Ok(Err(e)) => {
                let err = format!("failed to run {}: {}", bin, e);
                append_boot_log(&format!(
                    "restart bin={} args=\"{}\" elapsed_ms={} err={}",
                    bin,
                    args.join(" "),
                    started.elapsed().as_millis(),
                    err
                ));
                return Err(err);
            }
            Err(_) => {
                let err = "hermes gateway restart timed out".to_string();
                append_boot_log(&format!(
                    "restart bin={} args=\"{}\" elapsed_ms={} err={}",
                    bin,
                    args.join(" "),
                    started.elapsed().as_millis(),
                    err
                ));
                return Err(err);
            }
        };

        let exit_code = output.status.code().unwrap_or(1);
        let stdout = String::from_utf8_lossy(&output.stdout).into_owned();
        let stderr = String::from_utf8_lossy(&output.stderr).into_owned();
        if exit_code != 0 {
            append_boot_log(&format!(
                "restart fail bin={} args=\"{}\" exit={} elapsed_ms={} detail={}",
                bin,
                args.join(" "),
                exit_code,
                started.elapsed().as_millis(),
                format_restart_failure(exit_code, &stdout, &stderr)
            ));
        }
        Ok((exit_code, stdout, stderr))
    }

    async fn restart_gateway_owner(
        &self,
        owner_profile: &str,
        force: bool,
    ) -> Result<(), String> {
        #[cfg(test)]
        if let Some(hook) = &self.restart_hook {
            return (hook)(owner_profile.to_string(), force).await;
        }
        let (code, stdout, stderr) = self.run_restart_command(owner_profile, true, force).await?;
        let (final_code, final_stdout, final_stderr) =
            if code == 2 && stderr.contains("unrecognized arguments") && stderr.contains("--detach")
            {
                self.run_restart_command(owner_profile, false, force).await?
            } else {
                (code, stdout, stderr)
            };
        if final_code == 0 {
            Ok(())
        } else {
            Err(format_restart_failure(
                final_code,
                &final_stdout,
                &final_stderr,
            ))
        }
    }

    async fn discover_gateway(&self) -> Result<GatewayEndpoint, String> {
        let (endpoint, client_code_sha, is_restart_wait) = self.run_ensure_verdict().await?;
        if is_restart_wait
            || !is_stale_gateway_code(client_code_sha.as_deref(), endpoint.code_sha.as_deref())
        {
            let mut status = self.boot_status.write().await;
            status.stale_restart_required = false;
            status.stale_restart_detail = None;
            drop(status);
            self.record_code_check().await;
            return Ok(endpoint);
        }

        let should_restart = {
            let mut seen = self.restarted_stale_instances.lock().await;
            seen.insert(endpoint.instance_id.clone())
        };
        if !should_restart {
            self.record_code_check().await;
            return Ok(endpoint);
        }

        {
            let mut status = self.boot_status.write().await;
            status.state = "starting".to_string();
            status.detail = Some("Restarting updated Hermes backend…".to_string());
        }
        let owner = gateway_owner_profile(&endpoint);
        if let Err(reason) = self.restart_gateway_owner(&owner, false).await {
            let mut status = self.boot_status.write().await;
            status.stale_restart_required = true;
            status.stale_restart_detail = Some(reason);
            drop(status);
            self.record_code_check().await;
            return Ok(endpoint);
        }

        let (re_endpoint, re_client_sha, re_restart_wait) = self.run_ensure_verdict().await?;
        if re_restart_wait
            || !is_stale_gateway_code(re_client_sha.as_deref(), re_endpoint.code_sha.as_deref())
        {
            let mut status = self.boot_status.write().await;
            status.stale_restart_required = false;
            status.stale_restart_detail = None;
        }
        self.record_code_check().await;
        Ok(re_endpoint)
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
        #[cfg(test)]
        if let Some(hook) = &self.ticket_hook {
            return (hook)(
                purpose.to_string(),
                profile.map(ToString::to_string),
                scope.map(ToString::to_string),
            )
            .await;
        }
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

pub fn resolve_hermes_home_from(
    hermes_home_env: Option<&std::ffi::OsStr>,
    localappdata_env: Option<&std::ffi::OsStr>,
    userprofile_env: Option<&std::ffi::OsStr>,
    home_env: Option<&std::ffi::OsStr>,
) -> Option<PathBuf> {
    if let Some(explicit) = hermes_home_env.filter(|v| !v.is_empty()) {
        return Some(PathBuf::from(explicit));
    }
    #[cfg(windows)]
    {
        let _ = home_env;
        localappdata_env
            .filter(|v| !v.is_empty())
            .map(|base| PathBuf::from(base).join("hermes"))
            .or_else(|| {
                userprofile_env
                    .filter(|v| !v.is_empty())
                    .map(|base| PathBuf::from(base).join(".hermes"))
            })
    }
    #[cfg(not(windows))]
    {
        let _ = (localappdata_env, userprofile_env);
        home_env
            .filter(|v| !v.is_empty())
            .map(|base| PathBuf::from(base).join(".hermes"))
    }
}

pub fn resolve_hermes_home() -> Option<PathBuf> {
    let hermes_home = std::env::var_os("HERMES_HOME");
    let localappdata = std::env::var_os("LOCALAPPDATA");
    let userprofile = std::env::var_os("USERPROFILE");
    let home = std::env::var_os("HOME");
    resolve_hermes_home_from(
        hermes_home.as_deref(),
        localappdata.as_deref(),
        userprofile.as_deref(),
        home.as_deref(),
    )
}

fn apply_hermes_spawn_env(cmd: &mut Command) {
    cmd.env_remove("HERMES_DESKTOP_DEV_SERVER");
    if let Some(home) = resolve_hermes_home() {
        cmd.env("HERMES_HOME", &home);
        if home.is_dir() {
            cmd.current_dir(&home);
        } else if let Some(parent) = home.parent().filter(|p| p.is_dir()) {
            cmd.current_dir(parent);
        }
    }
}

pub fn boot_log_path() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        std::env::var_os("LOCALAPPDATA")
            .filter(|v| !v.is_empty())
            .map(|base| PathBuf::from(base).join("caduceus").join("gateway-boot.log"))
    }
    #[cfg(target_os = "macos")]
    {
        std::env::var_os("HOME")
            .filter(|v| !v.is_empty())
            .map(|base| {
                PathBuf::from(base)
                    .join("Library")
                    .join("Application Support")
                    .join("caduceus")
                    .join("gateway-boot.log")
            })
    }
    #[cfg(all(not(windows), not(target_os = "macos")))]
    {
        std::env::var_os("XDG_CONFIG_HOME")
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
            .or_else(|| {
                std::env::var_os("HOME")
                    .filter(|v| !v.is_empty())
                    .map(|base| PathBuf::from(base).join(".config"))
            })
            .map(|base| base.join("caduceus").join("gateway-boot.log"))
    }
}

fn sanitize_boot_log_line(line: &str) -> String {
    let single: String = line
        .chars()
        .map(|c| if c == '\r' || c == '\n' { ' ' } else { c })
        .collect();
    let trimmed = single.trim();
    if trimmed.chars().count() > MAX_BOOT_LOG_LINE_CHARS {
        trimmed.chars().take(MAX_BOOT_LOG_LINE_CHARS).collect()
    } else {
        trimmed.to_string()
    }
}

pub fn append_boot_log_to(path: &Path, line: &str) {
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if let Ok(meta) = std::fs::metadata(path) {
        if meta.len() > MAX_BOOT_LOG_BYTES {
            if let Ok(bytes) = std::fs::read(path) {
                let keep = (MAX_BOOT_LOG_BYTES / 2) as usize;
                let start = bytes.len().saturating_sub(keep);
                let slice = &bytes[start..];
                let aligned = slice
                    .iter()
                    .position(|&b| b == b'\n')
                    .map(|idx| &slice[idx + 1..])
                    .unwrap_or(slice);
                let _ = std::fs::write(path, aligned);
            }
        }
    }
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let entry = format!("[{}] {}\n", ts, sanitize_boot_log_line(line));
    if let Ok(mut file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
    {
        let _ = file.write_all(entry.as_bytes());
    }
}

pub fn append_boot_log(line: &str) {
    if let Some(path) = boot_log_path() {
        append_boot_log_to(&path, line);
    }
}

pub fn is_retryable_boot_error(err: &str) -> bool {
    let lower = err.to_ascii_lowercase();
    const PERMANENT_REFUSALS: &[&str] = &[
        "windows_breakaway_unavailable",
        "client_elevated",
        "profile_parked",
        "profile_mismatch",
        "authorization",
        "gateway_elevated",
        "gateway_other_session",
        "invalid_runtime_identity",
    ];
    if PERMANENT_REFUSALS.iter().any(|tok| lower.contains(tok)) {
        return false;
    }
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

fn format_restart_failure(exit_code: i32, stdout: &str, stderr: &str) -> String {
    let source = if !stderr.trim().is_empty() {
        stderr
    } else {
        stdout
    };
    let lines: Vec<&str> = source
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .take(2)
        .collect();
    if lines.is_empty() {
        return format!("Hermes backend restart exited with code {}", exit_code);
    }
    let joined = lines.join(" ");
    if joined.chars().count() > 280 {
        joined.chars().take(280).collect()
    } else {
        joined
    }
}

pub fn is_stale_gateway_code(
    client_code_sha: Option<&str>,
    endpoint_code_sha: Option<&str>,
) -> bool {
    let client = client_code_sha.map(str::trim).filter(|s| !s.is_empty());
    let endpoint = endpoint_code_sha.map(str::trim).filter(|s| !s.is_empty());
    match (client, endpoint) {
        (Some(c), Some(e)) => !c.eq_ignore_ascii_case(e),
        _ => false,
    }
}

pub fn gateway_owner_profile(endpoint: &GatewayEndpoint) -> String {
    let home = endpoint
        .control_home
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(&endpoint.profile_id);
    let segments: Vec<&str> = home
        .split(['/', '\\'])
        .filter(|s| !s.is_empty())
        .collect();
    if segments.len() >= 2 && segments[segments.len() - 2].eq_ignore_ascii_case("profiles") {
        segments[segments.len() - 1].to_string()
    } else {
        "default".to_string()
    }
}

fn parse_gateway_ensure_verdict(
    exit_code: i32,
    stdout: &str,
    stderr: &str,
) -> Result<(GatewayEndpoint, Option<String>, bool), String> {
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
    Ok((endpoint, payload.client_code_sha, is_restart_wait))
}

pub fn parse_gateway_ensure_output(
    exit_code: i32,
    stdout: &str,
    stderr: &str,
) -> Result<GatewayEndpoint, String> {
    parse_gateway_ensure_verdict(exit_code, stdout, stderr).map(|(ep, _, _)| ep)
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
            code_sha: None,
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
                    code_sha: None,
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
        assert!(!is_retryable_boot_error("gateway inaccessible (windows_breakaway_unavailable)"));
        assert!(!is_retryable_boot_error("gateway inaccessible (client_elevated)"));
        assert!(!is_retryable_boot_error("gateway inaccessible (profile_parked)"));
        assert!(!is_retryable_boot_error("gateway inaccessible (profile_mismatch)"));
        assert!(!is_retryable_boot_error("gateway inaccessible (authorization)"));
        assert!(!is_retryable_boot_error("gateway inaccessible (gateway_elevated)"));
        assert!(!is_retryable_boot_error("gateway inaccessible (gateway_other_session)"));
        assert!(!is_retryable_boot_error("gateway inaccessible (invalid_runtime_identity)"));
    }

    #[test]
    fn test_resolve_hermes_home_from() {
        let explicit = resolve_hermes_home_from(
            Some(std::ffi::OsStr::new("/custom/hermes")),
            Some(std::ffi::OsStr::new(r"C:\Users\Example\AppData\Local")),
            Some(std::ffi::OsStr::new(r"C:\Users\Example")),
            Some(std::ffi::OsStr::new("/home/example")),
        );
        assert_eq!(explicit, Some(PathBuf::from("/custom/hermes")));

        let fallback = resolve_hermes_home_from(
            Some(std::ffi::OsStr::new("")),
            Some(std::ffi::OsStr::new(r"C:\Users\Example\AppData\Local")),
            Some(std::ffi::OsStr::new(r"C:\Users\Example")),
            Some(std::ffi::OsStr::new("/home/example")),
        );
        #[cfg(windows)]
        assert_eq!(
            fallback,
            Some(PathBuf::from(r"C:\Users\Example\AppData\Local").join("hermes"))
        );
        #[cfg(not(windows))]
        assert_eq!(fallback, Some(PathBuf::from("/home/example").join(".hermes")));
    }

    #[test]
    fn test_append_boot_log_round_trip_and_truncates() {
        let dir = std::env::temp_dir().join(format!(
            "caduceus-bootlog-test-{}",
            uuid::Uuid::new_v4().simple()
        ));
        let path = dir.join("gateway-boot.log");

        append_boot_log_to(&path, "first\nline");
        let first = std::fs::read_to_string(&path).expect("read boot log");
        assert!(first.starts_with('['));
        assert!(first.contains("first line\n"));

        let oversized = format!("{}\n", "x".repeat(MAX_BOOT_LOG_BYTES as usize + 1024));
        std::fs::write(&path, oversized).expect("seed oversized log");
        append_boot_log_to(&path, "after-truncate");
        let after = std::fs::read_to_string(&path).expect("read truncated boot log");
        assert!(after.len() as u64 <= MAX_BOOT_LOG_BYTES);
        assert!(after.contains("after-truncate"));

        let _ = std::fs::remove_dir_all(&dir);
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
                    code_sha: None,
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

    #[test]
    fn test_is_stale_gateway_code() {
        assert!(!is_stale_gateway_code(Some("abc123"), Some("ABC123")));
        assert!(!is_stale_gateway_code(None, Some("abc123")));
        assert!(!is_stale_gateway_code(Some("abc123"), None));
        assert!(!is_stale_gateway_code(Some(""), Some("abc123")));
        assert!(is_stale_gateway_code(Some("a6a70598"), Some("364f6582")));
    }

    #[test]
    fn test_gateway_owner_profile() {
        let root_ep = GatewayEndpoint {
            api_origin: "http://127.0.0.1:64692".to_string(),
            instance_id: "inst-root".to_string(),
            profile_id: r"C:\Users\Example\Hermes".to_string(),
            control_home: None,
            runtime_protocol: 1,
            capabilities: vec!["session-authority-v1".to_string()],
            code_sha: None,
        };
        assert_eq!(gateway_owner_profile(&root_ep), "default");

        let secondary_ep = GatewayEndpoint {
            profile_id: r"C:\Users\Example\Hermes\profiles\scout".to_string(),
            ..root_ep.clone()
        };
        assert_eq!(gateway_owner_profile(&secondary_ep), "scout");

        let controlled_ep = GatewayEndpoint {
            profile_id: r"C:\Users\Example\Hermes\profiles\scout".to_string(),
            control_home: Some(r"C:\Users\Example\Hermes".to_string()),
            ..root_ep.clone()
        };
        assert_eq!(gateway_owner_profile(&controlled_ep), "default");

        let posix_root_ep = GatewayEndpoint {
            profile_id: "/home/example/.hermes".to_string(),
            control_home: None,
            ..root_ep.clone()
        };
        assert_eq!(gateway_owner_profile(&posix_root_ep), "default");

        let posix_secondary_ep = GatewayEndpoint {
            profile_id: "/home/example/.hermes/profiles/scout".to_string(),
            control_home: None,
            ..root_ep.clone()
        };
        assert_eq!(gateway_owner_profile(&posix_secondary_ep), "scout");

        let posix_controlled_ep = GatewayEndpoint {
            profile_id: "/home/example/.hermes/profiles/scout".to_string(),
            control_home: Some("/home/example/.hermes".to_string()),
            ..root_ep
        };
        assert_eq!(gateway_owner_profile(&posix_controlled_ep), "default");
    }

    #[tokio::test]
    async fn test_stale_code_sha_restarts_once_and_re_ensures() {
        use std::sync::atomic::{AtomicUsize, Ordering};

        let ensure_calls = Arc::new(AtomicUsize::new(0));
        let restart_profiles = Arc::new(tokio::sync::Mutex::new(Vec::<String>::new()));

        let ec = ensure_calls.clone();
        let verdict_hook: VerdictHook = Arc::new(move || {
            let counter = ec.clone();
            Box::pin(async move {
                let n = counter.fetch_add(1, Ordering::SeqCst) + 1;
                if n == 1 {
                    Ok((
                        GatewayEndpoint {
                            api_origin: "http://127.0.0.1:64692".to_string(),
                            instance_id: "stale-inst-1".to_string(),
                            profile_id: r"C:\Users\Example\Hermes".to_string(),
                            control_home: None,
                            runtime_protocol: 1,
                            capabilities: vec!["session-authority-v1".to_string()],
                            code_sha: Some("old-sha".to_string()),
                        },
                        Some("new-sha".to_string()),
                        false,
                    ))
                } else {
                    Ok((
                        GatewayEndpoint {
                            api_origin: "http://127.0.0.1:64693".to_string(),
                            instance_id: "fresh-inst-2".to_string(),
                            profile_id: r"C:\Users\Example\Hermes".to_string(),
                            control_home: None,
                            runtime_protocol: 1,
                            capabilities: vec!["session-authority-v1".to_string()],
                            code_sha: Some("new-sha".to_string()),
                        },
                        Some("new-sha".to_string()),
                        false,
                    ))
                }
            })
        });

        let rp = restart_profiles.clone();
        let restart_hook: RestartHook = Arc::new(move |owner, force| {
            assert!(!force);
            let list = rp.clone();
            Box::pin(async move {
                list.lock().await.push(owner);
                Ok(())
            })
        });

        let client = GatewayClient::with_verdict_hooks(verdict_hook, Some(restart_hook));
        let ep = client
            .ensure_with_boot_retries()
            .await
            .expect("should restart and attach fresh gateway");
        assert_eq!(ep.instance_id, "fresh-inst-2");
        assert_eq!(ep.code_sha.as_deref(), Some("new-sha"));
        assert_eq!(ensure_calls.load(Ordering::SeqCst), 2);
        assert_eq!(restart_profiles.lock().await.as_slice(), &["default"]);
        let ok_status = client.boot_status().await;
        assert!(!ok_status.stale_restart_required);
        assert!(ok_status.stale_restart_detail.is_none());

        let persist_restarts = Arc::new(AtomicUsize::new(0));
        let persist_ensures = Arc::new(AtomicUsize::new(0));
        let pe = persist_ensures.clone();
        let persist_verdict: VerdictHook = Arc::new(move || {
            let counter = pe.clone();
            Box::pin(async move {
                counter.fetch_add(1, Ordering::SeqCst);
                Ok((
                    GatewayEndpoint {
                        api_origin: "http://127.0.0.1:64692".to_string(),
                        instance_id: "stuck-stale-inst".to_string(),
                        profile_id: r"C:\Users\Example\Hermes".to_string(),
                        control_home: None,
                        runtime_protocol: 1,
                        capabilities: vec!["session-authority-v1".to_string()],
                        code_sha: Some("old-sha".to_string()),
                    },
                    Some("new-sha".to_string()),
                    false,
                ))
            })
        });
        let pr = persist_restarts.clone();
        let persist_restart: RestartHook = Arc::new(move |_, _| {
            let counter = pr.clone();
            Box::pin(async move {
                counter.fetch_add(1, Ordering::SeqCst);
                Ok(())
            })
        });

        let stuck_client =
            GatewayClient::with_verdict_hooks(persist_verdict, Some(persist_restart));
        let _ = stuck_client.refresh().await.expect("first refresh");
        let _ = stuck_client.refresh().await.expect("second refresh");
        assert_eq!(persist_restarts.load(Ordering::SeqCst), 1);
        assert_eq!(persist_ensures.load(Ordering::SeqCst), 3);
    }

    #[tokio::test]
    async fn test_refused_stale_restart_surfaces_and_force_clears() {
        use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

        let replaced = Arc::new(AtomicBool::new(false));
        let restart_forces = Arc::new(tokio::sync::Mutex::new(Vec::<bool>::new()));
        let ensure_calls = Arc::new(AtomicUsize::new(0));

        let rep = replaced.clone();
        let ec = ensure_calls.clone();
        let verdict_hook: VerdictHook = Arc::new(move || {
            let is_replaced = rep.load(Ordering::SeqCst);
            let counter = ec.clone();
            Box::pin(async move {
                counter.fetch_add(1, Ordering::SeqCst);
                if !is_replaced {
                    Ok((
                        GatewayEndpoint {
                            api_origin: "http://127.0.0.1:64692".to_string(),
                            instance_id: "stale-live-turn".to_string(),
                            profile_id: r"C:\Users\Example\Hermes".to_string(),
                            control_home: None,
                            runtime_protocol: 1,
                            capabilities: vec!["session-authority-v1".to_string()],
                            code_sha: Some("old-sha".to_string()),
                        },
                        Some("new-sha".to_string()),
                        false,
                    ))
                } else {
                    Ok((
                        GatewayEndpoint {
                            api_origin: "http://127.0.0.1:64693".to_string(),
                            instance_id: "fresh-after-force".to_string(),
                            profile_id: r"C:\Users\Example\Hermes".to_string(),
                            control_home: None,
                            runtime_protocol: 1,
                            capabilities: vec!["session-authority-v1".to_string()],
                            code_sha: Some("new-sha".to_string()),
                        },
                        Some("new-sha".to_string()),
                        false,
                    ))
                }
            })
        });

        let rep2 = replaced.clone();
        let rf = restart_forces.clone();
        let restart_hook: RestartHook = Arc::new(move |owner, force| {
            assert_eq!(owner, "default");
            let forces = rf.clone();
            let rep_flag = rep2.clone();
            Box::pin(async move {
                forces.lock().await.push(force);
                if !force {
                    return Err("Refusing to restart: 1 live session would be interrupted.".to_string());
                }
                rep_flag.store(true, Ordering::SeqCst);
                Ok(())
            })
        });

        let client = GatewayClient::with_verdict_hooks(verdict_hook, Some(restart_hook));
        let ep = client
            .ensure_with_boot_retries()
            .await
            .expect("should still attach safely to live stale gateway");
        assert_eq!(ep.instance_id, "stale-live-turn");
        let after_boot = client.boot_status().await;
        assert_eq!(after_boot.state, "ready");
        assert!(after_boot.stale_restart_required);
        assert!(after_boot
            .stale_restart_detail
            .as_deref()
            .unwrap_or("")
            .contains("1 live session"));

        let after_force = client
            .restart_owner(true)
            .await
            .expect("force restart should succeed");
        assert_eq!(after_force.state, "ready");
        assert!(!after_force.stale_restart_required);
        assert!(after_force.stale_restart_detail.is_none());
        assert_eq!(restart_forces.lock().await.as_slice(), &[false, true]);
    }

    #[tokio::test]
    async fn test_recheck_health_fast_path_and_dead_probe_recovery() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        use tokio::io::{AsyncReadExt, AsyncWriteExt};

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind mock health");
        let port = listener.local_addr().unwrap().port();
        let server = tokio::spawn(async move {
            loop {
                let Ok((mut sock, _)) = listener.accept().await else {
                    break;
                };
                let mut buf = [0u8; 512];
                let _ = sock.read(&mut buf).await;
                let _ = sock
                    .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok")
                    .await;
            }
        });

        let http_client = reqwest::Client::new();
        let discover_calls = Arc::new(AtomicUsize::new(0));
        let dc = discover_calls.clone();
        let healthy_ep = GatewayEndpoint {
            api_origin: format!("http://127.0.0.1:{}", port),
            instance_id: "inst-alive".to_string(),
            profile_id: r"C:\Users\Example\Hermes".to_string(),
            control_home: None,
            runtime_protocol: 1,
            capabilities: vec!["session-authority-v1".to_string()],
            code_sha: Some("sha-1".to_string()),
        };
        let client = GatewayClient::with_endpoint_and_discover_hook(
            healthy_ep.clone(),
            Arc::new(move || {
                let counter = dc.clone();
                Box::pin(async move {
                    let n = counter.fetch_add(1, Ordering::SeqCst) + 1;
                    Ok(GatewayEndpoint {
                        api_origin: format!("http://127.0.0.1:{}", 64000 + n),
                        instance_id: format!("inst-discovered-{}", n),
                        profile_id: r"C:\Users\Example\Hermes".to_string(),
                        control_home: None,
                        runtime_protocol: 1,
                        capabilities: vec!["session-authority-v1".to_string()],
                        code_sha: Some("sha-2".to_string()),
                    })
                })
            }),
        );

        let (fast_status, fast_reconnected) = client.recheck_health(&http_client, false).await;
        assert_eq!(fast_status.state, "ready");
        assert!(!fast_reconnected);
        assert_eq!(discover_calls.load(Ordering::SeqCst), 0);

        let (forced_status, forced_reconnected) = client.recheck_health(&http_client, true).await;
        assert_eq!(forced_status.state, "ready");
        assert!(forced_reconnected);
        assert_eq!(discover_calls.load(Ordering::SeqCst), 1);
        assert_eq!(
            client.ensure_cached().await.unwrap().endpoint.instance_id,
            "inst-discovered-1"
        );

        server.abort();

        let dead_listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind dead port");
        let dead_port = dead_listener.local_addr().unwrap().port();
        drop(dead_listener);

        let recover_calls = Arc::new(AtomicUsize::new(0));
        let rc = recover_calls.clone();
        let dead_ep = GatewayEndpoint {
            api_origin: format!("http://127.0.0.1:{}", dead_port),
            instance_id: "inst-dead".to_string(),
            profile_id: r"C:\Users\Example\Hermes".to_string(),
            control_home: None,
            runtime_protocol: 1,
            capabilities: vec!["session-authority-v1".to_string()],
            code_sha: None,
        };
        let recovering_client = GatewayClient::with_endpoint_and_discover_hook(
            dead_ep,
            Arc::new(move || {
                let counter = rc.clone();
                Box::pin(async move {
                    counter.fetch_add(1, Ordering::SeqCst);
                    Ok(GatewayEndpoint {
                        api_origin: "http://127.0.0.1:64699".to_string(),
                        instance_id: "inst-recovered".to_string(),
                        profile_id: r"C:\Users\Example\Hermes".to_string(),
                        control_home: None,
                        runtime_protocol: 1,
                        capabilities: vec!["session-authority-v1".to_string()],
                        code_sha: None,
                    })
                })
            }),
        );

        let (rec_status, reconnected) = recovering_client.recheck_health(&http_client, false).await;
        assert_eq!(rec_status.state, "ready");
        assert!(reconnected);
        assert_eq!(recover_calls.load(Ordering::SeqCst), 1);
        assert_eq!(
            recovering_client.ensure_cached().await.unwrap().endpoint.instance_id,
            "inst-recovered"
        );
    }
}
