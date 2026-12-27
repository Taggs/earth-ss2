//! Linux: an XDG autostart entry, and idle time from the Wayland compositor (`ext-idle-notify-v1`:
//! Hyprland, Sway, KDE). `get_idle_notification` is the variant that respects idle inhibitors, so a
//! playing video holds the globe off.

use super::unix::{Watch, RECHECK};
use rustix::event::{poll, PollFd, PollFlags, Timespec};
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::utils::{config::BundleType, platform::bundle_type};
use wayland_client::globals::{registry_queue_init, GlobalListContents};
use wayland_client::protocol::{wl_registry::WlRegistry, wl_seat::WlSeat};
use wayland_client::{delegate_noop, Connection, Dispatch, EventQueue, QueueHandle};
use wayland_protocols::ext::idle_notify::v1::client::{
    ext_idle_notification_v1::{Event, ExtIdleNotificationV1},
    ext_idle_notifier_v1::ExtIdleNotifierV1,
};

/// uninstall.sh and install.sh remove this file by name.
pub fn entry_path() -> Option<PathBuf> {
    Some(dirs::config_dir()?.join("autostart").join("com.earthscreensaver.app.idle.desktop"))
}

/// What to start: never the AppImage's temporary mount, which is where the running binary is.
pub fn launcher() -> Option<PathBuf> {
    if !matches!(bundle_type(), Some(BundleType::AppImage)) {
        return std::env::current_exe().ok(); // .deb or distro package
    }
    let appimage = std::env::var_os("APPIMAGE").map(PathBuf::from).filter(|p| p.is_absolute() && p.is_file())?;
    Some(installed_wrapper(&appimage, &dirs::home_dir()?).unwrap_or(appimage))
}

/// install.sh's `earth-screensaver` command, if `appimage` is the copy it installed. The AppImage
/// alone doesn't start on current Mesa; the wrapper works around that (see linux/README.md).
fn installed_wrapper(appimage: &Path, home: &Path) -> Option<PathBuf> {
    let installed = home.join(".local/share/earth-screensaver/Earth-Screensaver.AppImage");
    let wrapper = home.join(".local/bin/earth-screensaver");
    let same = appimage.canonicalize().ok()? == installed.canonicalize().ok()?;
    (same && wrapper.is_file()).then_some(wrapper)
}

pub fn entry_text(launcher: &str) -> String {
    // Desktop Entry spec: every value escapes `\`. Exec also quotes the argument, with its own
    // escapes underneath, and doubles `%`.
    let value = |s: &str| s.replace('\\', r"\\");
    let mut quoted = String::new();
    for c in launcher.chars() {
        match c {
            '"' | '`' | '$' | '\\' => quoted.extend(['\\', c]),
            '%' => quoted.push_str("%%"),
            _ => quoted.push(c),
        }
    }
    format!(
        "[Desktop Entry]\n\
         Type=Application\n\
         Name=Earth Screensaver (start when idle)\n\
         Comment=Waits for the computer to be idle, then starts Earth Screensaver. Turn off in its Settings.\n\
         TryExec={}\n\
         Exec=\"{}\" {}\n\
         Terminal=false\n\
         NoDisplay=true\n",
        value(launcher), value(&quoted), super::WATCH_FLAG,
    )
}

pub fn blocked_reason() -> Option<&'static str> {
    // install.sh made it Omarchy's screensaver: a second trigger would only compete with it.
    if dirs::config_dir().is_some_and(|c| c.join("omarchy/plugins/earth-screensaver.idle").is_dir()) {
        return Some("omarchy");
    }
    if !has_idle_protocol() {
        return Some("no-idle-protocol");
    }
    launcher().is_none().then_some("unknown-path")
}

fn has_idle_protocol() -> bool {
    let Ok(conn) = Connection::connect_to_env() else { return false };
    let Ok((globals, _queue)) = registry_queue_init::<State>(&conn) else { return false };
    globals.contents().with_list(|list| list.iter().any(|g| g.interface == "ext_idle_notifier_v1"))
}

/// Omarchy's "Stay awake" toggle isn't an idle inhibitor.
fn stay_awake() -> bool {
    dirs::home_dir().is_some_and(|h| h.join(".local/state/omarchy/indicators/stay-awake").exists())
}

#[derive(Default)]
struct State {
    idle: bool,
}

impl Dispatch<ExtIdleNotificationV1, ()> for State {
    fn event(state: &mut Self, _: &ExtIdleNotificationV1, event: Event, _: &(), _: &Connection, _: &QueueHandle<Self>) {
        match event {
            Event::Idled => state.idle = true,
            Event::Resumed => state.idle = false,
            _ => {}
        }
    }
}

impl Dispatch<WlRegistry, GlobalListContents> for State {
    fn event(
        _: &mut Self, _: &WlRegistry, _: <WlRegistry as wayland_client::Proxy>::Event,
        _: &GlobalListContents, _: &Connection, _: &QueueHandle<Self>,
    ) {}
}

delegate_noop!(State: ignore WlSeat);
delegate_noop!(State: ExtIdleNotifierV1);

pub fn run(watch: &Watch) -> Result<(), String> {
    let conn = Connection::connect_to_env().map_err(|e| format!("no Wayland session: {e}"))?;
    let (globals, mut queue) = registry_queue_init::<State>(&conn).map_err(|e| e.to_string())?;
    let qh = queue.handle();
    let notifier: ExtIdleNotifierV1 = globals.bind(&qh, 1..=1, ()).map_err(|e| format!("ext-idle-notify-v1: {e}"))?;
    let seat: WlSeat = globals.bind(&qh, 1..=1, ()).map_err(|e| format!("wl_seat: {e}"))?;
    let subscribe = |delay: Duration| notifier.get_idle_notification(delay.as_millis() as u32, &seat, &qh, ());

    let mut state = State::default();
    let mut delay = watch.delay();
    let mut notification = subscribe(delay);
    // One start per idle period: a globe that closes without any input isn't started again.
    let mut handled = false;
    while watch.wanted() {
        let wanted_delay = watch.delay();
        if wanted_delay != delay {
            delay = wanted_delay;
            notification.destroy();
            notification = subscribe(delay);
            state.idle = false;
        }
        wait_for_events(&mut queue, &mut state)?;
        if !state.idle {
            handled = false;
        } else if !handled {
            handled = true;
            if !watch.globe_open() && !stay_awake() {
                watch.run_globe();
                // Catch up on what happened meanwhile, so an old "idled" can't start it again.
                queue.roundtrip(&mut state).map_err(|e| e.to_string())?;
            }
        }
    }
    Ok(())
}

/// Handle events, waiting at most RECHECK for one. An error means the session has ended.
fn wait_for_events(queue: &mut EventQueue<State>, state: &mut State) -> Result<(), String> {
    queue.flush().map_err(|e| e.to_string())?;
    if let Some(guard) = queue.prepare_read() {
        let timeout = Timespec { tv_sec: RECHECK.as_secs() as _, tv_nsec: 0 };
        let ready = {
            let fd = guard.connection_fd();
            poll(&mut [PollFd::new(&fd, PollFlags::IN)], Some(&timeout)).unwrap_or(0) > 0
        };
        if ready {
            match guard.read() {
                Err(wayland_client::backend::WaylandError::Io(e)) if e.kind() == std::io::ErrorKind::WouldBlock => {}
                Err(e) => return Err(e.to_string()),
                Ok(_) => {}
            }
        }
    }
    queue.dispatch_pending(state).map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn entry_runs_the_launcher_with_fixed_arguments() {
        let text = entry_text("/home/x/.local/bin/earth-screensaver");
        assert!(text.contains("\nTryExec=/home/x/.local/bin/earth-screensaver\n"));
        assert!(text.contains("\nExec=\"/home/x/.local/bin/earth-screensaver\" --idle-watch\n"));
    }

    #[test]
    fn odd_paths_are_escaped() {
        let text = entry_text(r#"/a b/50%/$x`"\y"#);
        assert!(text.contains("\nTryExec=/a b/50%/$x`\"\\\\y\n"), "{text}");
        assert!(text.contains(r#"Exec="/a b/50%%/\\$x\\`\\"\\\\y" --idle-watch"#), "{text}");
    }

    #[test]
    fn wrapper_is_used_only_for_the_copy_install_sh_made() {
        let home = std::env::temp_dir().join(format!("ess-idle-home-{}", std::process::id()));
        let installed = home.join(".local/share/earth-screensaver/Earth-Screensaver.AppImage");
        let wrapper = home.join(".local/bin/earth-screensaver");
        let other = home.join("Other.AppImage");
        std::fs::create_dir_all(installed.parent().unwrap()).unwrap();
        std::fs::create_dir_all(wrapper.parent().unwrap()).unwrap();
        std::fs::write(&installed, "x").unwrap();
        std::fs::write(&other, "x").unwrap();
        assert_eq!(installed_wrapper(&installed, &home), None);
        std::fs::write(&wrapper, "x").unwrap();
        assert_eq!(installed_wrapper(&installed, &home), Some(wrapper));
        assert_eq!(installed_wrapper(&other, &home), None);
        std::fs::remove_dir_all(&home).unwrap();
    }
}
