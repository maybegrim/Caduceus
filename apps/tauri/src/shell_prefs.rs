use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SavedShellPrefs {
    #[serde(default)]
    pub close_to_tray: bool,
}

pub fn shell_prefs_path() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        std::env::var_os("LOCALAPPDATA")
            .filter(|v| !v.is_empty())
            .map(|base| PathBuf::from(base).join("caduceus").join("shell-prefs.json"))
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
                    .join("shell-prefs.json")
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
            .map(|base| base.join("caduceus").join("shell-prefs.json"))
    }
}

pub fn load_shell_prefs_from(path: &Path) -> SavedShellPrefs {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str::<SavedShellPrefs>(&raw).ok())
        .unwrap_or_default()
}

pub fn load_shell_prefs() -> SavedShellPrefs {
    shell_prefs_path()
        .map(|p| load_shell_prefs_from(&p))
        .unwrap_or_default()
}

pub fn save_shell_prefs_to(path: &Path, prefs: &SavedShellPrefs) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let payload = serde_json::to_vec(prefs)
        .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?;
    let tmp_path = path.with_extension(format!("json.{}.tmp", uuid::Uuid::new_v4().simple()));
    std::fs::write(&tmp_path, payload)?;
    if let Err(err) = std::fs::rename(&tmp_path, path) {
        if path.exists() {
            let _ = std::fs::remove_file(path);
            if let Err(err2) = std::fs::rename(&tmp_path, path) {
                let _ = std::fs::remove_file(&tmp_path);
                return Err(err2);
            }
            return Ok(());
        }
        let _ = std::fs::remove_file(&tmp_path);
        return Err(err);
    }
    Ok(())
}

pub fn save_shell_prefs(prefs: &SavedShellPrefs) -> std::io::Result<()> {
    let Some(path) = shell_prefs_path() else {
        return Ok(());
    };
    save_shell_prefs_to(&path, prefs)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_shell_prefs_save_load_round_trip_and_fallback() {
        let dir = std::env::temp_dir().join(format!(
            "caduceus-shell-prefs-test-{}",
            uuid::Uuid::new_v4().simple()
        ));
        let path = dir.join("shell-prefs.json");

        assert_eq!(load_shell_prefs_from(&path), SavedShellPrefs::default());

        let saved = SavedShellPrefs {
            close_to_tray: true,
        };
        save_shell_prefs_to(&path, &saved).expect("save should succeed");
        assert_eq!(load_shell_prefs_from(&path), saved);

        std::fs::write(&path, b"{not valid json").expect("write corrupt");
        assert_eq!(load_shell_prefs_from(&path), SavedShellPrefs::default());

        let _ = std::fs::remove_dir_all(&dir);
    }
}
