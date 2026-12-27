//! macOS: a per-user LaunchAgent, and idle time polled from CoreGraphics. None of these calls needs
//! the Accessibility or Input Monitoring permission.

use super::unix::{Watch, RECHECK};
use core_foundation::base::{CFType, TCFType};
use core_foundation::boolean::CFBoolean;
use core_foundation::dictionary::{CFDictionary, CFDictionaryRef};
use core_foundation::number::CFNumber;
use core_foundation::string::CFString;
use std::path::PathBuf;
use std::time::{Duration, Instant};

pub fn entry_path() -> Option<PathBuf> {
    Some(dirs::home_dir()?.join("Library/LaunchAgents/com.earthscreensaver.app.idle.plist"))
}

/// Only an installed .app: one opened from the .dmg or translocated by Gatekeeper moves or
/// disappears. The same rule decides whether it can update itself.
pub fn launcher() -> Option<PathBuf> {
    std::env::current_exe().ok().filter(|exe| crate::self_update::mac_app_can_update(exe))
}

pub fn blocked_reason() -> Option<&'static str> {
    launcher().is_none().then_some("move-app")
}

/// ProcessType Interactive: the default throttles the agent, and the globe it starts with it.
pub fn entry_text(launcher: &str) -> String {
    let path = launcher.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;");
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.earthscreensaver.app.idle</string>
  <key>AssociatedBundleIdentifiers</key><string>com.earthscreensaver.app</string>
  <key>ProgramArguments</key>
  <array><string>{path}</string><string>{}</string></array>
  <key>RunAtLoad</key><true/>
  <key>LimitLoadToSessionType</key><string>Aqua</string>
  <key>ProcessType</key><string>Interactive</string>
</dict>
</plist>
"#,
        super::WATCH_FLAG
    )
}

#[link(name = "ApplicationServices", kind = "framework")]
extern "C" {
    fn CGEventSourceSecondsSinceLastEventType(state: i32, event_type: u32) -> f64;
    fn CGMainDisplayID() -> u32;
    fn CGDisplayIsAsleep(display: u32) -> u32;
    fn CGSessionCopyCurrentDictionary() -> CFDictionaryRef;
}

#[link(name = "IOKit", kind = "framework")]
extern "C" {
    fn IOPMCopyAssertionsStatus(status: *mut CFDictionaryRef) -> i32;
}

const COMBINED_SESSION_STATE: i32 = 0; // kCGEventSourceStateCombinedSessionState
const ANY_INPUT_EVENT: u32 = !0; // kCGAnyInputEventType

fn input_idle() -> Duration {
    let secs = unsafe { CGEventSourceSecondsSinceLastEventType(COMBINED_SESSION_STATE, ANY_INPUT_EVENT) };
    Duration::try_from_secs_f64(secs).unwrap_or_default()
}

type Dict = CFDictionary<CFString, CFType>;

fn flag(dict: &Dict, key: &str) -> Option<bool> {
    let value = dict.find(CFString::new(key))?;
    value.downcast::<CFBoolean>().map(bool::from)
        .or_else(|| value.downcast::<CFNumber>()?.to_i64().map(|n| n != 0))
}

/// An app is keeping the display awake: video, a call, a presentation.
fn display_held_awake() -> bool {
    let mut raw: CFDictionaryRef = std::ptr::null();
    if unsafe { IOPMCopyAssertionsStatus(&mut raw) } != 0 || raw.is_null() {
        return false;
    }
    let status: Dict = unsafe { TCFType::wrap_under_create_rule(raw) };
    ["PreventUserIdleDisplaySleep", "NoDisplaySleepAssertion"].iter().any(|k| flag(&status, k) == Some(true))
}

/// Nobody would see it: display off, screen locked, or another user switched in.
fn screen_unavailable() -> bool {
    if unsafe { CGDisplayIsAsleep(CGMainDisplayID()) } != 0 {
        return true;
    }
    let raw = unsafe { CGSessionCopyCurrentDictionary() };
    if raw.is_null() {
        return true; // no window server session
    }
    let session: Dict = unsafe { TCFType::wrap_under_create_rule(raw) };
    flag(&session, "kCGSSessionOnConsoleKey") == Some(false) || flag(&session, "CGSSessionScreenIsLocked") == Some(true)
}

/// Decides when to start, once per idle period. Being held off restarts the count, so the globe
/// doesn't appear the moment a film ends.
#[derive(Default)]
struct IdleTimer {
    held_at: Duration,
    handled: bool,
}

impl IdleTimer {
    fn should_start(&mut self, now: Duration, input_idle: Duration, delay: Duration, held: bool) -> bool {
        if held {
            self.held_at = now;
        }
        if input_idle.min(now.saturating_sub(self.held_at)) < delay {
            self.handled = false;
            return false;
        }
        !std::mem::replace(&mut self.handled, true)
    }
}

pub fn run(watch: &Watch) -> Result<(), String> {
    let started = Instant::now();
    let mut timer = IdleTimer::default();
    while watch.wanted() {
        let held = watch.globe_open() || display_held_awake() || screen_unavailable();
        if timer.should_start(started.elapsed(), input_idle(), watch.delay(), held) {
            watch.run_globe();
        }
        std::thread::sleep(RECHECK);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const fn s(secs: u64) -> Duration {
        Duration::from_secs(secs)
    }

    #[test]
    fn starts_once_per_idle_period() {
        let mut t = IdleTimer::default();
        assert!(!t.should_start(s(300), s(179), s(180), false));
        assert!(t.should_start(s(302), s(181), s(180), false));
        assert!(!t.should_start(s(304), s(183), s(180), false), "closed without input: not again");
        assert!(!t.should_start(s(306), s(1), s(180), false));
        assert!(t.should_start(s(500), s(180), s(180), false));
    }

    #[test]
    fn waits_the_full_delay_after_login_and_after_a_video() {
        let mut t = IdleTimer::default();
        assert!(!t.should_start(s(10), s(5000), s(180), false), "just started");
        assert!(!t.should_start(s(1000), s(5000), s(180), true), "video playing");
        assert!(!t.should_start(s(1100), s(5100), s(180), false), "video just ended");
        assert!(t.should_start(s(1180), s(5180), s(180), false));
    }

    #[test]
    fn plist_escapes_the_path() {
        let text = entry_text("/Applications/A & <B>.app/Contents/MacOS/E");
        assert!(text.contains("<string>/Applications/A &amp; &lt;B&gt;.app/Contents/MacOS/E</string><string>--idle-watch</string>"));
    }

    /// The real calls link and return something sane, without a permission prompt.
    #[test]
    fn system_queries_work() {
        assert!(input_idle() < s(60 * 60 * 24 * 365));
        display_held_awake();
        screen_unavailable();
    }
}
