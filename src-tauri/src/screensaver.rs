//! Windows screensaver registration.
//!
//! The Screen Saver Settings dialog only lists `.scr` files in `%WINDIR%\System32`
//! (plus whichever one is currently selected). The NSIS installer
//! (`windows/installer-hooks.nsh`) therefore copies the app exe to
//! `System32\Earth Screensaver.scr` and records the install dir in
//! `HKLM\Software\Earth Screensaver\InstallDir`.
//!
//! That System32 copy cannot run on its own: its bundled resources (`data/...`)
//! live next to the real exe. So when started as a `.scr`, `relaunch_from_install_dir`
//! runs the installed exe with the same arguments and waits for it — waiting matters,
//! because Windows treats the screensaver as finished (and locks, if set to) when the
//! process it launched exits.

use serde::Serialize;

/// File name of the screensaver copy the installer puts in System32.
pub const SCR_FILE_NAME: &str = "Earth Screensaver.scr";
/// Registry key (HKLM) written by the installer.
#[cfg_attr(not(windows), allow(dead_code))]
const INSTALL_KEY: &str = r"Software\Earth Screensaver";
/// Marker file (in the config dir) recording that the first-run prompt was answered.
pub const PROMPTED_MARKER: &str = "screensaver-prompted";

#[derive(Serialize)]
pub struct ScreensaverStatus {
    /// The installer has put the `.scr` in System32, so it can be selected.
    pub installed: bool,
    /// It is the user's current screensaver.
    pub is_current: bool,
    /// The first-run prompt has already been answered.
    pub prompted: bool,
    /// This process was started by Windows as a screensaver (/s, /c or /p).
    pub launched_as_screensaver: bool,
}

/// True when `path`'s extension is `.scr` (case-insensitive).
pub fn is_scr_path(path: &std::path::Path) -> bool {
    path.extension()
        .map(|e| e.eq_ignore_ascii_case("scr"))
        .unwrap_or(false)
}

#[cfg(windows)]
pub fn system_scr_path() -> Option<std::path::PathBuf> {
    let root = std::env::var_os("SystemRoot").or_else(|| std::env::var_os("windir"))?;
    Some(std::path::PathBuf::from(root).join("System32").join(SCR_FILE_NAME))
}

#[cfg(windows)]
fn install_dir() -> Option<std::path::PathBuf> {
    use winreg::enums::{HKEY_LOCAL_MACHINE, KEY_READ, KEY_WOW64_32KEY, KEY_WOW64_64KEY};
    let hklm = winreg::RegKey::predef(HKEY_LOCAL_MACHINE);
    // NSIS is a 32-bit installer, so look in both registry views.
    [KEY_WOW64_64KEY, KEY_WOW64_32KEY].iter().find_map(|view| {
        let key = hklm.open_subkey_with_flags(INSTALL_KEY, KEY_READ | view).ok()?;
        let dir: String = key.get_value("InstallDir").ok()?;
        Some(std::path::PathBuf::from(dir))
    })
}

/// If this process is a `.scr` copy (e.g. in System32), run the installed exe with the
/// same arguments, wait for it, and exit with its code. Returns normally otherwise,
/// or if the installed exe can't be found (best effort: run as-is).
pub fn relaunch_from_install_dir(is_preview: bool) {
    let Ok(current) = std::env::current_exe() else { return };
    if !is_scr_path(&current) {
        return;
    }
    // Preview mode is a no-op in the app too; skip starting a second process.
    if is_preview {
        std::process::exit(0);
    }
    #[cfg(windows)]
    {
        let exe_name = format!("{}.exe", env!("CARGO_PKG_NAME"));
        let Some(dir) = install_dir() else { return };
        // The installed binary is named after productName ("Earth Screensaver.exe");
        // fall back to the cargo name in case mainBinaryName ever changes.
        let target = ["Earth Screensaver.exe", exe_name.as_str()]
            .iter()
            .map(|n| dir.join(n))
            .find(|p| p.is_file());
        let Some(target) = target else { return };
        let args: Vec<String> = std::env::args().skip(1).collect();
        match std::process::Command::new(&target).args(&args).current_dir(&dir).status() {
            Ok(status) => std::process::exit(status.code().unwrap_or(0)),
            Err(e) => eprintln!("Failed to launch {}: {}", target.display(), e),
        }
    }
}

/// Whether the user's current screensaver (HKCU\Control Panel\Desktop\SCRNSAVE.EXE) is ours.
#[cfg(windows)]
fn is_current_screensaver(scr: &std::path::Path) -> bool {
    use winreg::enums::HKEY_CURRENT_USER;
    let Ok(desktop) = winreg::RegKey::predef(HKEY_CURRENT_USER).open_subkey(r"Control Panel\Desktop") else {
        return false;
    };
    let Ok(current) = desktop.get_value::<String, _>("SCRNSAVE.EXE") else { return false };
    if current.trim().is_empty() {
        return false;
    }
    // Windows may store a short (8.3) path; canonicalize expands both to the long form.
    match (std::fs::canonicalize(current.trim()), std::fs::canonicalize(scr)) {
        (Ok(a), Ok(b)) => a == b,
        _ => current.trim().eq_ignore_ascii_case(&scr.to_string_lossy()),
    }
}

pub fn status(prompted: bool, launched_as_screensaver: bool) -> ScreensaverStatus {
    #[cfg(windows)]
    {
        if let Some(scr) = system_scr_path().filter(|p| p.is_file()) {
            return ScreensaverStatus {
                installed: true,
                is_current: is_current_screensaver(&scr),
                prompted,
                launched_as_screensaver,
            };
        }
    }
    ScreensaverStatus { installed: false, is_current: false, prompted, launched_as_screensaver }
}

/// Make ours the current screensaver and open Screen Saver Settings so the user can
/// see it selected and choose the wait time. This is the same call Explorer makes for
/// a `.scr` file's "Install" verb.
pub fn install_as_current() -> Result<(), String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let scr = system_scr_path()
            .filter(|p| p.is_file())
            .ok_or("Earth Screensaver is not installed in System32 — reinstall it with the setup program")?;
        // rundll32 hands everything after the comma-entry to the function verbatim, and
        // Explorer passes the path unquoted, so a path with spaces is fine here.
        std::process::Command::new("rundll32.exe")
            .raw_arg(format!("desk.cpl,InstallScreenSaver {}", scr.display()))
            .spawn()
            .map_err(|e| format!("Failed to open Screen Saver Settings: {}", e))?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        Err("Setting the screensaver is only supported on Windows".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    #[test]
    fn scr_extension_detection_is_case_insensitive() {
        assert!(is_scr_path(Path::new(r"C:\Windows\System32\Earth Screensaver.scr")));
        assert!(is_scr_path(Path::new(r"C:\Windows\System32\EARTHS~1.SCR")));
        assert!(!is_scr_path(Path::new(r"C:\Program Files\Earth Screensaver\Earth Screensaver.exe")));
        assert!(!is_scr_path(Path::new("scr")));
    }
}
