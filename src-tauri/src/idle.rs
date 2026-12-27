//! "Start when idle" on macOS and Linux (issues #51, #52). Windows has real screensaver support instead.
//!
//! A per-user login item runs this same binary with `--idle-watch`: no window, it only waits for the
//! chosen idle time and then runs the app with `-s`. That login item file is the on/off switch:
//! deleting it (Settings, uninstall.sh or by hand) also stops a running watcher within seconds. The
//! delay is `idle_start_minutes` in globe-preferences.json, re-read while the watcher runs.

use serde::Serialize;

pub const DEFAULT_MINUTES: u32 = 3;
const MAX_MINUTES: u32 = 120;

pub fn clamp_minutes(minutes: u32) -> u32 {
    minutes.clamp(1, MAX_MINUTES)
}

#[derive(Serialize)]
pub struct IdleStartStatus {
    /// "windows", "linux" or "macos"
    platform: &'static str,
    enabled: bool,
    /// Why it can't be turned on here (worded in src/idleStartLogic.ts); None if it can.
    blocked: Option<&'static str>,
}

#[tauri::command]
pub async fn get_idle_start_status() -> IdleStartStatus {
    #[cfg(unix)]
    let (enabled, blocked) = (unix::is_enabled(), unix::blocked_reason());
    #[cfg(not(unix))]
    let (enabled, blocked) = (false, Some("unsupported"));
    IdleStartStatus { platform: std::env::consts::OS, enabled, blocked }
}

#[tauri::command]
pub async fn set_idle_start(enabled: bool) -> Result<(), String> {
    #[cfg(unix)]
    return if enabled { unix::enable() } else { unix::disable() };
    #[cfg(not(unix))]
    Err(format!("Start when idle is not available here (requested: {enabled})"))
}

#[cfg(unix)]
pub use unix::{mark_open, watch, WATCH_FLAG};

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "macos")]
mod macos;

#[cfg(unix)]
mod unix {
    #[cfg(target_os = "linux")]
    use super::linux as platform;
    #[cfg(target_os = "macos")]
    use super::macos as platform;
    use super::{clamp_minutes, DEFAULT_MINUTES};
    use std::fs::{self, File, OpenOptions, TryLockError};
    use std::io;
    use std::path::{Path, PathBuf};
    use std::process::{Command, Stdio};
    use std::time::Duration;

    pub const WATCH_FLAG: &str = "--idle-watch";
    /// How often a running watcher checks that it is still wanted, and with what delay.
    pub(super) const RECHECK: Duration = Duration::from_secs(2);

    /// The release build's config folder (`get_config_dir` in main.rs), without needing an AppHandle.
    fn config_dir() -> Option<PathBuf> {
        Some(dirs::data_dir()?.join("com.earthscreensaver.app").join("config"))
    }

    fn lock_file(name: &str) -> io::Result<File> {
        let dir = config_dir().ok_or(io::ErrorKind::NotFound)?;
        fs::create_dir_all(&dir)?;
        OpenOptions::new().create(true).truncate(false).write(true).open(dir.join(name))
    }

    /// Every globe holds a shared lock on this file while it runs, however it was started, so the
    /// watcher can tell that one is open. The kernel drops the lock when the process ends.
    const OPEN_LOCK: &str = "globe-open.lock";

    /// Keep the returned file for as long as the globe runs.
    pub fn mark_open() -> Option<File> {
        let file = lock_file(OPEN_LOCK).ok()?;
        file.lock_shared().ok()?;
        Some(file)
    }

    fn globe_open() -> bool {
        lock_file(OPEN_LOCK).is_ok_and(|f| matches!(f.try_lock(), Err(TryLockError::WouldBlock)))
    }

    pub fn is_enabled() -> bool {
        platform::entry_path().is_some_and(|p| entry_enabled(&p))
    }

    /// Present, and not switched off by a desktop's own autostart settings.
    fn entry_enabled(path: &Path) -> bool {
        fs::read_to_string(path).is_ok_and(|text| {
            !text.lines().any(|l| matches!(l.trim(), "Hidden=true" | "X-GNOME-Autostart-enabled=false"))
        })
    }

    pub fn blocked_reason() -> Option<&'static str> {
        if cfg!(debug_assertions) {
            return Some("dev-build"); // needs the Vite server and keeps its settings elsewhere
        }
        platform::blocked_reason()
    }

    pub fn enable() -> Result<(), String> {
        if let Some(reason) = blocked_reason() {
            return Err(format!("Start when idle is not available here ({reason})"));
        }
        let launcher = platform::launcher().ok_or("Can't tell where the app is installed")?;
        let path = platform::entry_path().ok_or("No home folder")?;
        let text = launcher.to_str()
            .filter(|p| !p.chars().any(char::is_control))
            .map(platform::entry_text)
            .ok_or("The app's path can't be used in a login item")?;
        write_entry(&path, &text).map_err(|e| format!("Failed to write {}: {}", path.display(), e))?;

        // Start now rather than at the next login. If one is already running, the new one gives up.
        use std::os::unix::process::CommandExt;
        let mut child = Command::new(&launcher)
            .arg(WATCH_FLAG)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .process_group(0) // outlives this app, even one started from a terminal
            .spawn()
            .map_err(|e| format!("Failed to start {}: {}", launcher.display(), e))?;
        std::thread::spawn(move || child.wait());
        Ok(())
    }

    pub fn disable() -> Result<(), String> {
        let path = platform::entry_path().ok_or("No home folder")?;
        match fs::remove_file(&path) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => {
                Err(format!("Failed to remove {}: {}", path.display(), e))
            }
            _ => Ok(()),
        }
    }

    fn write_entry(path: &Path, text: &str) -> io::Result<()> {
        if let Some(dir) = path.parent() {
            fs::create_dir_all(dir)?;
        }
        let temp = path.with_extension("tmp");
        let _ = fs::remove_file(&temp);
        crate::write_private(&temp, text.as_bytes())?;
        fs::rename(&temp, path)
    }

    /// What the platform loops need to know. Paths are worked out once, at the start: an update
    /// can replace the running file.
    pub(super) struct Watch {
        entry: PathBuf,
        launcher: PathBuf,
        prefs: PathBuf,
    }

    impl Watch {
        pub fn wanted(&self) -> bool {
            // An AppImage run unpacked deletes its unpacked files when it exits, and an open globe
            // may be using the same ones, so then wait for that globe to close.
            entry_enabled(&self.entry)
                || (std::env::var_os("APPIMAGE_EXTRACT_AND_RUN").is_some() && globe_open())
        }

        pub fn delay(&self) -> Duration {
            Duration::from_secs(60 * u64::from(delay_minutes(fs::read_to_string(&self.prefs).ok().as_deref())))
        }

        pub fn globe_open(&self) -> bool {
            globe_open()
        }

        /// Run the globe as a screensaver and wait for it to close.
        pub fn run_globe(&self) {
            if let Err(e) = Command::new(&self.launcher).arg("-s").stdin(Stdio::null()).status() {
                eprintln!("[idle-watch] failed to start {}: {}", self.launcher.display(), e);
            }
        }
    }

    fn delay_minutes(prefs: Option<&str>) -> u32 {
        prefs
            .and_then(|text| serde_json::from_str::<serde_json::Value>(text).ok())
            .and_then(|v| v.get("idle_start_minutes")?.as_u64())
            .map_or(DEFAULT_MINUTES, |m| clamp_minutes(u32::try_from(m).unwrap_or(u32::MAX)))
    }

    /// `--idle-watch`: returns the exit code once it is no longer wanted.
    pub fn watch() -> i32 {
        match try_watch() {
            Ok(()) => 0,
            Err(e) => {
                eprintln!("[idle-watch] {e}");
                1
            }
        }
    }

    fn try_watch() -> Result<(), String> {
        let watch = Watch {
            entry: platform::entry_path().ok_or("no home folder")?,
            launcher: platform::launcher().ok_or("can't tell where the app is installed")?,
            prefs: config_dir().ok_or("no home folder")?.join("globe-preferences.json"),
        };
        // One watcher at a time. Wait a little: one that was just turned off may still be stopping.
        let lock = lock_file("idle-watch.lock").map_err(|e| format!("lock file: {e}"))?;
        let mut tries = 0;
        while lock.try_lock().is_err() {
            tries += 1;
            if tries > 20 {
                return Ok(()); // already running
            }
            std::thread::sleep(RECHECK / 8);
        }
        platform::run(&watch)
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn delay_comes_from_the_preferences_within_limits() {
            assert_eq!(delay_minutes(None), DEFAULT_MINUTES);
            assert_eq!(delay_minutes(Some("not json")), DEFAULT_MINUTES);
            assert_eq!(delay_minutes(Some("{}")), DEFAULT_MINUTES);
            assert_eq!(delay_minutes(Some(r#"{"idle_start_minutes":10}"#)), 10);
            assert_eq!(delay_minutes(Some(r#"{"idle_start_minutes":0}"#)), 1);
            assert_eq!(delay_minutes(Some(r#"{"idle_start_minutes":99999999999}"#)), 120);
        }

        #[test]
        fn login_item_is_the_switch() {
            let dir = std::env::temp_dir().join(format!("ess-idle-{}", std::process::id()));
            let path = dir.join("sub").join("entry.desktop");
            assert!(!entry_enabled(&path));
            write_entry(&path, "[Desktop Entry]\nExec=x\n").unwrap();
            assert!(entry_enabled(&path));
            write_entry(&path, "[Desktop Entry]\nExec=x\nHidden=true\n").unwrap();
            assert!(!entry_enabled(&path));
            assert_eq!(fs::read_dir(dir.join("sub")).unwrap().count(), 1, "no temp file left");
            fs::remove_dir_all(&dir).unwrap();
        }
    }
}
