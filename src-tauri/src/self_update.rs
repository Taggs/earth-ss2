//! Whether this copy of the app can replace itself, and the restart after it has
//! (issues #31, #50). The update itself is tauri-plugin-updater, driven by src/updater.ts.

use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::utils::{config::BundleType, platform::bundle_type};
use tauri::{AppHandle, State, WebviewWindow};

/// True from "Restart to update" until the update is installed or has failed.
#[derive(Default)]
pub struct Installing(AtomicBool);

impl Installing {
    pub fn is_active(&self) -> bool {
        self.0.load(Ordering::SeqCst)
    }
}

/// Linux: only an AppImage in a folder we can write to. A .deb or a distro package belongs to
/// the package manager. `appimage` is $APPIMAGE, the file the updater overwrites: without it
/// (an AppImage run unpacked) the plugin would overwrite the unpacked temporary binary instead.
/// The bundle type is checked too, because $APPIMAGE is inherited by anything an AppImage starts.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn appimage_can_update(bundle: Option<BundleType>, appimage: Option<&Path>) -> bool {
    matches!(bundle, Some(BundleType::AppImage))
        && appimage.is_some_and(|file| file.is_file() && file.parent().is_some_and(is_writable_dir))
}

/// macOS: only an installed .app. Opened from the .dmg, or straight from Downloads (Gatekeeper then
/// runs it from a read-only "translocated" copy), it can't be replaced. In a folder that needs an
/// administrator, the plugin asks for the password.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn mac_app_can_update(exe: &Path) -> bool {
    let path = exe.to_string_lossy();
    path.contains(".app/Contents/MacOS/")
        && !path.starts_with("/Volumes/")
        && !path.contains("/AppTranslocation/")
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
    } else if cfg!(target_os = "macos") {
        std::env::current_exe().is_ok_and(|exe| mac_app_can_update(&exe))
    } else {
        true // Windows: the installer
    }
}

/// Call before installing. On Windows the plugin waits in ShellExecuteW until the UAC prompt is
/// answered, and the app has to live until then (issue #75), so `main` refuses to close the window
/// meanwhile. It also leaves full screen, so the prompt or its taskbar button can't be hidden behind it.
/// Stays the active window: Windows only flashes the taskbar for a prompt from an inactive app.
#[tauri::command]
pub fn begin_update_install(window: WebviewWindow, installing: State<Installing>) {
    installing.0.store(true, Ordering::SeqCst);
    if cfg!(windows) {
        let _ = window.set_fullscreen(false);
        let _ = window.set_size(tauri::LogicalSize::new(560.0, 300.0));
        let _ = window.center();
        let _ = window.set_focus();
    }
}

/// The install failed, or the UAC prompt was refused or timed out: back to normal.
#[tauri::command]
pub fn end_update_install(window: WebviewWindow, installing: State<Installing>) {
    installing.0.store(false, Ordering::SeqCst);
    if cfg!(windows) {
        let _ = window.set_fullscreen(true);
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
    fn only_an_installed_mac_app_can_update() {
        let can = |p: &str| mac_app_can_update(Path::new(p));
        assert!(can("/Applications/Earth Screensaver.app/Contents/MacOS/Earth Screensaver"));
        assert!(can("/Users/x/Applications/Earth Screensaver.app/Contents/MacOS/Earth Screensaver"));
        assert!(!can("/Volumes/Earth Screensaver/Earth Screensaver.app/Contents/MacOS/Earth Screensaver"));
        assert!(!can("/private/var/folders/a/T/AppTranslocation/B/d/Earth Screensaver.app/Contents/MacOS/Earth Screensaver"));
        assert!(!can("/usr/local/bin/earth-screensaver"));
    }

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
