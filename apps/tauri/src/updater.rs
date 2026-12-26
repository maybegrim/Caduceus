use crate::gateway::GatewayClient;
use serde::{Deserialize, Serialize};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri_plugin_updater::UpdaterExt;

const RELEASE_URL: &str = "https://github.com/maybegrim/Caduceus/releases";
const BACKEND_RELEASE_URL: &str = "https://github.com/NousResearch/hermes-agent/releases";
const BACKEND_LATEST_API_URL: &str =
    "https://api.github.com/repos/NousResearch/hermes-agent/releases/latest";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaduceusUpdateState {
    pub current_version: String,
    pub state: String,
    pub latest_version: Option<String>,
    pub notes: Option<String>,
    pub pub_date: Option<String>,
    pub downloaded_bytes: Option<u64>,
    pub total_bytes: Option<u64>,
    pub error: Option<String>,
    pub release_url: String,
}

impl CaduceusUpdateState {
    pub fn initial() -> Self {
        Self {
            current_version: env!("CARGO_PKG_VERSION").to_string(),
            state: "idle".to_string(),
            latest_version: None,
            notes: None,
            pub_date: None,
            downloaded_bytes: None,
            total_bytes: None,
            error: None,
            release_url: RELEASE_URL.to_string(),
        }
    }
}

pub struct CaduceusUpdater {
    state: Arc<Mutex<CaduceusUpdateState>>,
}

impl CaduceusUpdater {
    pub fn new() -> Self {
        Self {
            state: Arc::new(Mutex::new(CaduceusUpdateState::initial())),
        }
    }

    pub fn snapshot(&self) -> CaduceusUpdateState {
        self.state
            .lock()
            .map(|g| g.clone())
            .unwrap_or_else(|_| CaduceusUpdateState::initial())
    }

    pub async fn check(&self, app: &tauri::AppHandle) -> CaduceusUpdateState {
        if let Ok(mut g) = self.state.lock() {
            if matches!(g.state.as_str(), "downloading" | "installing") {
                return g.clone();
            }
            g.state = "checking".to_string();
            g.error = None;
        }

        let updater = match app.updater() {
            Ok(u) => u,
            Err(e) => {
                if let Ok(mut g) = self.state.lock() {
                    g.state = "error".to_string();
                    g.error = Some(e.to_string());
                }
                return self.snapshot();
            }
        };

        match updater.check().await {
            Ok(Some(update)) => {
                if let Ok(mut g) = self.state.lock() {
                    g.state = "available".to_string();
                    g.latest_version = Some(update.version.clone());
                    g.notes = update.body.clone();
                    g.pub_date = update.date.map(|d| d.to_string());
                    g.downloaded_bytes = None;
                    g.total_bytes = None;
                    g.error = None;
                }
            }
            Ok(None) => {
                if let Ok(mut g) = self.state.lock() {
                    g.state = "up-to-date".to_string();
                    g.latest_version = None;
                    g.notes = None;
                    g.pub_date = None;
                    g.downloaded_bytes = None;
                    g.total_bytes = None;
                    g.error = None;
                }
            }
            Err(e) => {
                if let Ok(mut g) = self.state.lock() {
                    g.state = "error".to_string();
                    g.error = Some(e.to_string());
                }
            }
        }

        self.snapshot()
    }

    pub async fn install(&self, app: tauri::AppHandle) -> CaduceusUpdateState {
        if let Ok(mut g) = self.state.lock() {
            if matches!(g.state.as_str(), "downloading" | "installing") {
                return g.clone();
            }
            g.state = "downloading".to_string();
            g.downloaded_bytes = Some(0);
            g.total_bytes = None;
            g.error = None;
        }

        let state_ref = self.state.clone();
        tokio::spawn(async move {
            let updater = match app.updater() {
                Ok(u) => u,
                Err(e) => {
                    if let Ok(mut g) = state_ref.lock() {
                        g.state = "error".to_string();
                        g.error = Some(e.to_string());
                    }
                    return;
                }
            };

            match updater.check().await {
                Ok(Some(update)) => {
                    if let Ok(mut g) = state_ref.lock() {
                        g.latest_version = Some(update.version.clone());
                        g.notes = update.body.clone();
                        g.pub_date = update.date.map(|d| d.to_string());
                    }
                    let prog_state = state_ref.clone();
                    let finish_state = state_ref.clone();
                    let res = update
                        .download_and_install(
                            move |chunk_len, content_len| {
                                if let Ok(mut g) = prog_state.lock() {
                                    let prev = g.downloaded_bytes.unwrap_or(0);
                                    g.downloaded_bytes = Some(prev + chunk_len as u64);
                                    if content_len.is_some() {
                                        g.total_bytes = content_len;
                                    }
                                    g.state = "downloading".to_string();
                                }
                            },
                            move || {
                                if let Ok(mut g) = finish_state.lock() {
                                    g.state = "installing".to_string();
                                }
                            },
                        )
                        .await;

                    match res {
                        Ok(()) => {
                            if let Ok(mut g) = state_ref.lock() {
                                g.state = "installing".to_string();
                            }
                            tokio::time::sleep(Duration::from_millis(300)).await;
                            app.restart();
                        }
                        Err(e) => {
                            if let Ok(mut g) = state_ref.lock() {
                                g.state = "error".to_string();
                                g.error = Some(e.to_string());
                            }
                        }
                    }
                }
                Ok(None) => {
                    if let Ok(mut g) = state_ref.lock() {
                        g.state = "up-to-date".to_string();
                        g.downloaded_bytes = None;
                        g.total_bytes = None;
                        g.error = None;
                    }
                }
                Err(e) => {
                    if let Ok(mut g) = state_ref.lock() {
                        g.state = "error".to_string();
                        g.error = Some(e.to_string());
                    }
                }
            }
        });

        self.snapshot()
    }
}

impl Default for CaduceusUpdater {
    fn default() -> Self {
        Self::new()
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HermesBackendUpdateState {
    pub current_version: Option<String>,
    pub latest_version: Option<String>,
    pub state: String,
    pub notes: Option<String>,
    pub pub_date: Option<String>,
    pub release_url: String,
    pub error: Option<String>,
}

impl HermesBackendUpdateState {
    pub fn initial() -> Self {
        Self {
            current_version: None,
            latest_version: None,
            state: "idle".to_string(),
            notes: None,
            pub_date: None,
            release_url: BACKEND_RELEASE_URL.to_string(),
            error: None,
        }
    }
}

#[derive(Debug, Deserialize)]
struct HealthVersionPayload {
    version: Option<String>,
    #[serde(rename = "displayVersion")]
    display_version: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GithubReleasePayload {
    tag_name: Option<String>,
    html_url: Option<String>,
    body: Option<String>,
    published_at: Option<String>,
}

pub fn parse_semver(raw: &str) -> Option<(u64, u64, u64)> {
    let trimmed = raw
        .trim()
        .strip_prefix('v')
        .or_else(|| raw.trim().strip_prefix('V'))
        .unwrap_or_else(|| raw.trim());
    let core = trimmed.split(['-', '+']).next()?.trim();
    if core.is_empty() {
        return None;
    }
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next()?.parse::<u64>().ok()?;
    let patch = parts.next()?.parse::<u64>().ok()?;
    if parts.next().is_some() {
        return None;
    }
    Some((major, minor, patch))
}

pub fn is_newer_semver(current: &str, latest: &str) -> bool {
    match (parse_semver(current), parse_semver(latest)) {
        (Some(cur), Some(lat)) => lat > cur,
        _ => false,
    }
}

fn strip_v_prefix(raw: &str) -> String {
    let trimmed = raw.trim();
    trimmed
        .strip_prefix('v')
        .or_else(|| trimmed.strip_prefix('V'))
        .unwrap_or(trimmed)
        .to_string()
}

pub struct HermesBackendUpdater {
    state: Arc<Mutex<HermesBackendUpdateState>>,
}

impl HermesBackendUpdater {
    pub fn new() -> Self {
        Self {
            state: Arc::new(Mutex::new(HermesBackendUpdateState::initial())),
        }
    }

    pub fn snapshot(&self) -> HermesBackendUpdateState {
        self.state
            .lock()
            .map(|g| g.clone())
            .unwrap_or_else(|_| HermesBackendUpdateState::initial())
    }

    fn set_error(&self, message: String) {
        if let Ok(mut g) = self.state.lock() {
            g.state = "error".to_string();
            g.error = Some(message);
        }
    }

    pub async fn check(
        &self,
        gateway: &GatewayClient,
        http_client: &reqwest::Client,
    ) -> HermesBackendUpdateState {
        if let Ok(mut g) = self.state.lock() {
            g.state = "checking".to_string();
            g.error = None;
        }

        let cached = match gateway.ensure_cached().await {
            Ok(c) => c,
            Err(e) => {
                self.set_error(e);
                return self.snapshot();
            }
        };

        let ticket = match gateway.mint_ticket("native-http", None, None).await {
            Ok(t) => t,
            Err(e) => {
                self.set_error(e);
                return self.snapshot();
            }
        };

        let health_url = format!("{}/api/health", cached.endpoint.api_origin);
        let health_resp = match http_client
            .get(&health_url)
            .header("host", cached.gw_host.as_str())
            .header("x-hermes-gateway-ticket", ticket.as_str())
            .timeout(Duration::from_secs(12))
            .send()
            .await
        {
            Ok(r) => r,
            Err(e) => {
                self.set_error(format!("failed to reach local backend health: {}", e));
                return self.snapshot();
            }
        };

        if !health_resp.status().is_success() {
            self.set_error(format!(
                "local backend health returned HTTP {}",
                health_resp.status().as_u16()
            ));
            return self.snapshot();
        }

        let health_text = match health_resp.text().await {
            Ok(t) => t,
            Err(e) => {
                self.set_error(format!("failed to read local backend health: {}", e));
                return self.snapshot();
            }
        };

        let health_payload: HealthVersionPayload = match serde_json::from_str(&health_text) {
            Ok(p) => p,
            Err(e) => {
                self.set_error(format!("invalid local backend health JSON: {}", e));
                return self.snapshot();
            }
        };

        let current_raw = health_payload
            .version
            .filter(|s| !s.trim().is_empty())
            .or_else(|| health_payload.display_version.filter(|s| !s.trim().is_empty()));
        let Some(current_raw) = current_raw else {
            self.set_error("local backend health missing version".to_string());
            return self.snapshot();
        };
        let current = strip_v_prefix(&current_raw);

        if let Ok(mut g) = self.state.lock() {
            g.current_version = Some(current.clone());
        }

        let ua = format!("Caduceus/{}", env!("CARGO_PKG_VERSION"));
        let gh_resp = match http_client
            .get(BACKEND_LATEST_API_URL)
            .header("user-agent", ua)
            .header("accept", "application/vnd.github+json")
            .timeout(Duration::from_secs(12))
            .send()
            .await
        {
            Ok(r) => r,
            Err(e) => {
                self.set_error(format!("failed to check Hermes releases: {}", e));
                return self.snapshot();
            }
        };

        if !gh_resp.status().is_success() {
            self.set_error(format!(
                "Hermes release check returned HTTP {}",
                gh_resp.status().as_u16()
            ));
            return self.snapshot();
        }

        let gh_text = match gh_resp.text().await {
            Ok(t) => t,
            Err(e) => {
                self.set_error(format!("failed to read Hermes release response: {}", e));
                return self.snapshot();
            }
        };

        let gh_payload: GithubReleasePayload = match serde_json::from_str(&gh_text) {
            Ok(p) => p,
            Err(e) => {
                self.set_error(format!("invalid Hermes release JSON: {}", e));
                return self.snapshot();
            }
        };

        let Some(tag_name) = gh_payload.tag_name.filter(|s| !s.trim().is_empty()) else {
            self.set_error("Hermes release response missing tag_name".to_string());
            return self.snapshot();
        };
        let latest_clean = strip_v_prefix(&tag_name);
        let release_url = gh_payload
            .html_url
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| BACKEND_RELEASE_URL.to_string());

        if let Ok(mut g) = self.state.lock() {
            g.current_version = Some(current.clone());
            g.latest_version = Some(latest_clean.clone());
            g.release_url = release_url;
            g.error = None;
            if is_newer_semver(&current, &latest_clean) {
                g.state = "available".to_string();
                g.notes = gh_payload.body;
                g.pub_date = gh_payload.published_at;
            } else {
                g.state = "up-to-date".to_string();
                g.notes = None;
                g.pub_date = None;
            }
        }

        self.snapshot()
    }
}

impl Default for HermesBackendUpdater {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_updater_initial_state_serialization() {
        let updater = CaduceusUpdater::new();
        let snap = updater.snapshot();
        let json = serde_json::to_value(&snap).expect("serialize update state");
        assert_eq!(json["currentVersion"], "0.1.11");
        assert_eq!(json["state"], "idle");
        assert!(json["latestVersion"].is_null());
        assert!(json["notes"].is_null());
        assert!(json["pubDate"].is_null());
        assert!(json["downloadedBytes"].is_null());
        assert!(json["totalBytes"].is_null());
        assert!(json["error"].is_null());
        assert_eq!(
            json["releaseUrl"],
            "https://github.com/maybegrim/Caduceus/releases"
        );
    }

    #[test]
    fn test_parse_semver_and_is_newer_semver() {
        assert_eq!(parse_semver("1.0.7"), Some((1, 0, 7)));
        assert_eq!(parse_semver("v1.0.8"), Some((1, 0, 8)));
        assert_eq!(parse_semver("V2.3.4-beta.1+build.5"), Some((2, 3, 4)));
        assert_eq!(parse_semver("1.2"), None);
        assert_eq!(parse_semver("1.2.3.4"), None);
        assert_eq!(parse_semver("not-a-version"), None);
        assert!(is_newer_semver("1.0.7", "1.0.8"));
        assert!(!is_newer_semver("v1.0.8", "1.0.8"));
        assert!(is_newer_semver("1.0.9", "1.0.10"));
        assert!(!is_newer_semver("1.0.10", "1.0.9"));
        assert!(!is_newer_semver("invalid", "1.0.8"));
        assert!(!is_newer_semver("1.0.7", "invalid"));
    }

    #[test]
    fn test_backend_updater_initial_state_serialization() {
        let updater = HermesBackendUpdater::new();
        let snap = updater.snapshot();
        let json = serde_json::to_value(&snap).expect("serialize backend update state");
        assert!(json["currentVersion"].is_null());
        assert!(json["latestVersion"].is_null());
        assert_eq!(json["state"], "idle");
        assert!(json["notes"].is_null());
        assert!(json["pubDate"].is_null());
        assert!(json["error"].is_null());
        assert_eq!(
            json["releaseUrl"],
            "https://github.com/NousResearch/hermes-agent/releases"
        );
    }
}
