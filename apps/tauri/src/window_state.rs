use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

pub const MIN_WINDOW_WIDTH: f64 = 900.0;
pub const MAX_WINDOW_WIDTH: f64 = 7680.0;
pub const MIN_WINDOW_HEIGHT: f64 = 620.0;
pub const MAX_WINDOW_HEIGHT: f64 = 4320.0;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SavedWindowState {
    pub width: f64,
    pub height: f64,
    pub x: i32,
    pub y: i32,
    pub maximized: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ValidatedWindowBounds {
    pub width: f64,
    pub height: f64,
    pub position: Option<(i32, i32)>,
    pub maximized: bool,
}

pub fn window_state_path() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        std::env::var_os("LOCALAPPDATA")
            .filter(|v| !v.is_empty())
            .map(|base| PathBuf::from(base).join("caduceus").join("window-state.json"))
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
                    .join("window-state.json")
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
            .map(|base| base.join("caduceus").join("window-state.json"))
    }
}

pub fn load_window_state_from(path: &Path) -> Option<SavedWindowState> {
    let raw = std::fs::read_to_string(path).ok()?;
    serde_json::from_str::<SavedWindowState>(&raw).ok()
}

pub fn load_window_state() -> Option<SavedWindowState> {
    let path = window_state_path()?;
    load_window_state_from(&path)
}

pub fn save_window_state_to(path: &Path, state: &SavedWindowState) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let payload = serde_json::to_vec(state)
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

pub fn save_window_state(state: &SavedWindowState) -> std::io::Result<()> {
    let Some(path) = window_state_path() else {
        return Ok(());
    };
    save_window_state_to(&path, state)
}

pub fn validate_window_dimensions(state: &SavedWindowState) -> Option<(f64, f64)> {
    if !state.width.is_finite() || !state.height.is_finite() {
        return None;
    }
    if !(MIN_WINDOW_WIDTH..=MAX_WINDOW_WIDTH).contains(&state.width) {
        return None;
    }
    if !(MIN_WINDOW_HEIGHT..=MAX_WINDOW_HEIGHT).contains(&state.height) {
        return None;
    }
    Some((state.width, state.height))
}

pub fn is_position_visible(x: i32, y: i32, monitors: &[(i32, i32, u32, u32)]) -> bool {
    let anchor_x = x.saturating_add(80);
    let anchor_y = y.saturating_add(32);
    monitors.iter().any(|&(mx, my, mw, mh)| {
        let right = mx.saturating_add(mw.min(i32::MAX as u32) as i32);
        let bottom = my.saturating_add(mh.min(i32::MAX as u32) as i32);
        anchor_x >= mx && anchor_x < right && anchor_y >= my && anchor_y < bottom
    })
}

pub fn validate_window_bounds(
    state: &SavedWindowState,
    monitors: &[(i32, i32, u32, u32)],
) -> Option<ValidatedWindowBounds> {
    let (width, height) = validate_window_dimensions(state)?;
    let position = if is_position_visible(state.x, state.y, monitors) {
        Some((state.x, state.y))
    } else {
        None
    };
    Some(ValidatedWindowBounds {
        width,
        height,
        position,
        maximized: state.maximized,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_window_state_save_load_round_trip() {
        let dir = std::env::temp_dir().join(format!(
            "caduceus-winstate-test-{}",
            uuid::Uuid::new_v4().simple()
        ));
        let path = dir.join("window-state.json");
        let saved = SavedWindowState {
            width: 1440.0,
            height: 920.0,
            x: 120,
            y: 80,
            maximized: true,
        };
        save_window_state_to(&path, &saved).expect("save should succeed");
        let loaded = load_window_state_from(&path).expect("load should succeed");
        assert_eq!(loaded, saved);

        std::fs::write(&path, b"{not valid json").expect("write corrupt");
        assert!(load_window_state_from(&path).is_none());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_validate_window_bounds_rejects_invalid_dimensions() {
        let monitors = [(0, 0, 1920, 1080)];
        let tiny = SavedWindowState {
            width: 400.0,
            height: 300.0,
            x: 10,
            y: 10,
            maximized: false,
        };
        assert!(validate_window_bounds(&tiny, &monitors).is_none());

        let huge = SavedWindowState {
            width: 9000.0,
            height: 1000.0,
            x: 10,
            y: 10,
            maximized: false,
        };
        assert!(validate_window_bounds(&huge, &monitors).is_none());

        let nan = SavedWindowState {
            width: f64::NAN,
            height: 800.0,
            x: 10,
            y: 10,
            maximized: false,
        };
        assert!(validate_window_bounds(&nan, &monitors).is_none());
    }

    #[test]
    fn test_validate_window_bounds_recenters_offscreen_position() {
        let monitors = [(0, 0, 1920, 1080)];
        let unplugged = SavedWindowState {
            width: 1280.0,
            height: 760.0,
            x: 2400,
            y: 100,
            maximized: true,
        };
        let validated = validate_window_bounds(&unplugged, &monitors).expect("dims valid");
        assert_eq!(validated.width, 1280.0);
        assert_eq!(validated.height, 760.0);
        assert_eq!(validated.position, None);
        assert!(validated.maximized);

        let dual_monitors = [(-1920, 0, 1920, 1080), (0, 0, 1920, 1080)];
        let left_screen = SavedWindowState {
            width: 1280.0,
            height: 760.0,
            x: -1600,
            y: 120,
            maximized: false,
        };
        let validated_left =
            validate_window_bounds(&left_screen, &dual_monitors).expect("left monitor valid");
        assert_eq!(validated_left.position, Some((-1600, 120)));
    }
}
