//! Whether this copy of the app can replace itself, and the restart after it has
//! (issues #31, #50). The update itself is tauri-plugin-updater, driven by src/updater.ts.

use std::path::Path;
use tauri::utils::{config::BundleType, platform::bundle_type};
use tauri::AppHandle;

/// Linux: only an AppImage in a folder we can write to. A .deb or a distro package belongs to
/// the package manager. `appimage` is $APPIMAGE, the file the updater overwrites: without it
/// (an AppImage run unpacked) the plugin would overwrite the unpacked temporary binary instead.
/// The bundle type is checked too, because $APPIMAGE is inherited by anything an AppImage starts.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn appimage_can_update(bundle: Option<BundleType>, appimage: Option<&Path>) -> bool {
    matches!(bundle, Some(BundleType::AppImage))
        && appimage.is_some_and(|file| file.is_file() && file.parent().is_some_and(is_writable_dir))
}

/// The updater renames the old file away and writes a new one, so the folder must be writable.
fn is_writable_dir(dir: &Path) -> bool {
    let probe = dir.join(format!(".earth-screensaver-update-{}", std::process::id()));
    let created = std::fs::OpenOptions::new().write(true).create_new(true).open(&probe).is_ok();
    created && std::fs::remove_file(&probe).is_ok()
}

#[tauri::command]
pub fn can_self_update() -> bool {
    if cfg!(target_os = "linux") {
        let appimage = std::env::var_os("APPIMAGE");
        appimage_can_update(bundle_type(), appimage.as_deref().map(Path::new))
    } else {
        // macOS joins once releases carry its update archive (issue #50).
        cfg!(windows)
    }
}

/// Start the new version. Windows never gets here: its installer closes and reopens the app.
#[tauri::command]
pub fn restart_after_update(app: AppHandle) {
    app.restart();
}

#[cfg(test)]
mod self_update_tests {
    use super::*;

    #[test]
    fn only_a_writable_appimage_can_update() {
        let dir = std::env::temp_dir().join(format!("ess-self-update-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("Earth.AppImage");
        std::fs::write(&file, b"x").unwrap();

        assert!(appimage_can_update(Some(BundleType::AppImage), Some(&file)));
        // A .deb started from inside another AppImage inherits its $APPIMAGE.
        assert!(!appimage_can_update(Some(BundleType::Deb), Some(&file)));
        assert!(!appimage_can_update(None, Some(&file)));
        assert!(!appimage_can_update(Some(BundleType::AppImage), None));
        assert!(!appimage_can_update(Some(BundleType::AppImage), Some(&dir.join("gone.AppImage"))));
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1, "the write probe is cleaned up");

        std::fs::remove_dir_all(&dir).unwrap();
        assert!(!is_writable_dir(&dir));
    }
}
