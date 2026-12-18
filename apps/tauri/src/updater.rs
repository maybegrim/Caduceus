use serde::Serialize;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri_plugin_updater::UpdaterExt;

const RELEASE_URL: &str = "https://github.com/maybegrim/Caduceus/releases";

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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_updater_initial_state_serialization() {
        let updater = CaduceusUpdater::new();
        let snap = updater.snapshot();
        let json = serde_json::to_value(&snap).expect("serialize update state");
        assert_eq!(json["currentVersion"], "0.1.2");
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
}
