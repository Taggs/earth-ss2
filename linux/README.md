# Earth Screensaver for Linux

`install.sh` installs the Earth Screensaver AppImage for your user on any x86-64 Linux. On
[Omarchy](https://omarchy.org/) 4 it also makes it the screensaver.

## Install

Run these to install the latest release, or to reinstall over an older copy. Your settings are kept.

```bash
curl -fLO https://github.com/Taggs/earth-ss2/releases/latest/download/Earth-Screensaver-linux-x86_64.AppImage
curl -fLO https://raw.githubusercontent.com/Taggs/earth-ss2/main/linux/install.sh
bash install.sh Earth-Screensaver-linux-x86_64.AppImage
```

If you don't give a path, it looks for `Earth-Screensaver*.AppImage` next to the script, then in `~/Downloads`. `--no-idle` installs the app without touching any idle settings.

Then run `earth-screensaver`, or `earth-screensaver -s` for screensaver mode, where any key exits. It's also in your
app menu.

> **Earth Screensaver doesn't lock your screen.** Keep your desktop's own lock enabled.

### Updates

The AppImage updates itself: once a day, on a normal launch, it downloads a new version, checks its signature and offers
**Restart to update**. Turn this off in Settings → Globe → Updates. A copy installed from the `.deb` doesn't check;
install the newer `.deb` instead. New versions of `install.sh` aren't fetched this way.

### Start when idle

Use one of these, not two:

- **Settings → Globe → Start when idle** (Hyprland, Sway, KDE and other Wayland desktops with `ext-idle-notify-v1`):
  tick it, choose the minutes and save. A small background helper then starts at login and opens Earth in screensaver
  mode when you've been idle that long. A playing video holds it off. Choose a shorter time than your lock's. The
  helper is an autostart entry; if your compositor doesn't run those (plain Sway or Hyprland, without `uwsm`), add
  `exec earth-screensaver --idle-watch` (Sway) or `exec-once = earth-screensaver --idle-watch` (Hyprland) to its
  config. It still needs the toggle on. If you move the app, open Settings and save again. On Omarchy it's for installs made with
  `--no-idle`; Omarchy's own screensaver still runs at its own time unless you turn that off.
- **Omarchy 4:** done by the installer. After the normal idle delay Earth opens full screen. The mouse drives the
  globe, and **any key closes it**. While you're using the mouse the lock is held off; once nothing is touched,
  Omarchy locks the screen at the usual time. Try it with `earth-screensaver-launch`. If nothing appears when
  you're idle, check that idle isn't switched off: `omarchy toggle idle allow-idle`.
- **hypridle** (other Hyprland setups, older Omarchy): add a listener with a shorter timeout than your lock's to
  `~/.config/hypr/hypridle.conf`:
  ```
  listener {
      timeout = 150
      on-timeout = ~/.local/bin/earth-screensaver-idle
  }
  ```
- **swayidle** (Sway, niri, other wlroots compositors): `swayidle timeout 150 ~/.local/bin/earth-screensaver-idle`,
  alongside your existing lock timeout.
- **GNOME and X11 desktops** don't tell apps when you're idle in a way Earth can use, so the setting is greyed out.
  Start it from the app menu.

`earth-screensaver-idle` never starts a second copy and respects Omarchy's **Stay awake** toggle.

## Uninstall

```bash
bash uninstall.sh            # remove everything
bash uninstall.sh --keep-app # remove everything except the AppImage copy
```

On Omarchy this brings back its own screensaver. Your settings, your idle and lock timings in
`~/.config/omarchy/shell.json`, and any hypridle or swayidle lines you added are never changed.

## What it changes

Everything is in your home directory. Nothing under `/usr` is touched, and you don't need `sudo`.

| Path | What it's for |
|------|---------------|
| `~/.local/share/earth-screensaver/Earth-Screensaver.AppImage` | A copy of the app |
| `~/.local/bin/earth-screensaver` | Starts it, with the `libwayland` fix below |
| `~/.local/bin/earth-screensaver-idle` | For hypridle / swayidle: screensaver mode, one copy only |
| `~/.local/share/applications/earth-screensaver.desktop`, `~/.local/share/icons/hicolor/*/apps/earth-screensaver.*` | App menu entry and icon |
| `~/.config/autostart/com.earthscreensaver.app.idle.desktop` | Only while **Start when idle** is on in Settings |
| **Omarchy only:** | |
| `~/.local/bin/earth-screensaver-launch` | Starts Earth and closes it when the idle cycle ends or the lock screen comes up |
| `~/.config/hypr/earth-screensaver.lua` | Fullscreen rule, plus the key mode that lets any key close Earth |
| One `require(...)` line at the end of `~/.config/hypr/hyprland.lua` | Loads the file above |
| `~/.config/omarchy/plugins/earth-screensaver.idle/` | Omarchy's idle service, adapted; enabled in place of the built-in `omarchy.idle` |

## How it works

- **Crash fix.** The AppImage bundles an old `libwayland` that current Mesa rejects. Its web view then aborts with
  `Could not create default EGL display: EGL_BAD_PARAMETER`. `earth-screensaver` loads the system's `libwayland`
  instead with `LD_PRELOAD`. Without FUSE 2 it runs the AppImage unpacked (`APPIMAGE_EXTRACT_AND_RUN`).
- **Omarchy: swapping the screensaver.** Omarchy has no setting for the screensaver command. The installer copies
  Omarchy's current idle service and changes it to start Earth. It also keeps any activity while Earth is running from
  counting as "the user is back"; mouse activity only postpones the lock. If a future Omarchy update changes that
  code, the installer stops with a message instead of installing a stale copy. Re-run `install.sh` after Omarchy
  updates to pick up their idle-service fixes.
- **Omarchy: key-only dismissal.** While Earth is up, a Hyprland submap (key mode) is active. Its catch-all bind closes
  Earth and leaves the mode. Mouse buttons and the scroll wheel are bound as pass-throughs so they reach the globe.
  Pressing a key always leaves the mode, even if the launcher has died.
- **Omarchy: shell restart.** Omarchy keeps the idle service loaded across plugin reloads, so both scripts restart the
  shell (`omarchy restart shell`). The bar blinks once.

## Requirements

Any x86-64 Linux with WebKitGTK-capable graphics. For the Omarchy screensaver: Omarchy 4 with its Lua Hyprland config
(Hyprland 0.57 or later), `omarchy`, `omarchy-shell`, `hyprctl`, `jq`, `python3` and `systemd-run`. The installer
checks for these. It won't replace an idle service that another plugin has already replaced.

## Troubleshooting

- **Omarchy idle and screensaver state:** `omarchy debug idle`
- **Omarchy idle log:** `journalctl -t omarchy-shell | grep "omarchy idle"`
- **Keyboard stuck after Earth closed** (it shouldn't happen): `hyprctl eval 'hl.dispatch(hl.dsp.submap("reset"))'`
- **Editing the scripts on Windows:** save them with Unix (LF) line endings, or bash will fail with
  `$'\r': command not found`.
