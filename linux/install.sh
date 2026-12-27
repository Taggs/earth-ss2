#!/bin/bash
# Install the Earth Screensaver AppImage for your user, and on Omarchy make it the screensaver.
#
#   ./install.sh [--no-idle] [path/to/Earth-Screensaver-linux-x86_64.AppImage]
#
# Everywhere (no sudo; undo with ./uninstall.sh):
#   ~/.local/share/earth-screensaver/Earth-Screensaver.AppImage   a copy of the app
#   ~/.local/bin/earth-screensaver                                starts it (add -s for screensaver mode)
#   ~/.local/bin/earth-screensaver-idle                           for idle daemons: no second copy, honours Stay awake
#   ~/.local/share/applications/earth-screensaver.desktop         app menu entry (+ icons)
# On Omarchy 4, unless --no-idle, it also becomes the screensaver:
#   ~/.local/bin/earth-screensaver-launch                         started by the idle service below
#   ~/.config/hypr/earth-screensaver.lua                          fullscreen rule + "any key closes it"
#   ~/.config/omarchy/plugins/earth-screensaver.idle/             Omarchy's idle service, adapted
# Elsewhere, turn on "Start when idle" in the app's Settings, or add the line it prints to hypridle or swayidle.
#
# Running it again updates an existing install.

set -euo pipefail

PLUGIN_ID="earth-screensaver.idle"
APP_DIR="$HOME/.local/share/earth-screensaver"
APP="$APP_DIR/Earth-Screensaver.AppImage"
BIN_DIR="$HOME/.local/bin"
WRAPPER="$BIN_DIR/earth-screensaver"
IDLE_HELPER="$BIN_DIR/earth-screensaver-idle"
LAUNCHER="$BIN_DIR/earth-screensaver-launch"
DESKTOP_FILE="$HOME/.local/share/applications/earth-screensaver.desktop"
IDLE_AUTOSTART="${XDG_CONFIG_HOME:-$HOME/.config}/autostart/com.earthscreensaver.app.idle.desktop"
ICON_DIR="$HOME/.local/share/icons/hicolor"
HYPR_DIR="$HOME/.config/hypr"
HYPR_FILE="$HYPR_DIR/earth-screensaver.lua"
HYPR_MAIN="$HYPR_DIR/hyprland.lua"
HYPR_REQUIRE='require("hypr.earth-screensaver") -- Earth Screensaver (remove with its uninstall.sh)'
PLUGINS_DIR="$HOME/.config/omarchy/plugins"
PLUGIN_DIR="$PLUGINS_DIR/$PLUGIN_ID"
OMARCHY_PATH="${OMARCHY_PATH:-/usr/share/omarchy}"
IDLE_SRC="$OMARCHY_PATH/shell/plugins/services/idle"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

say() { printf '\033[1m==>\033[0m %s\n' "$*"; }
note() { printf '    %s\n' "$*"; }
fail() { printf '\033[31merror:\033[0m %s\n' "$*" >&2; exit 1; }

idle=1
src=""
for arg in "$@"; do
  case "$arg" in
    -h | --help) sed -n '2,19p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    --no-idle) idle=0 ;;
    -*) fail "unknown option $arg (see --help)" ;;
    *) [[ -z $src ]] || fail "only one AppImage path, please"; src=$arg ;;
  esac
done

(( EUID != 0 )) || fail "run this as your normal user, not root"
[[ $(uname -m) == x86_64 ]] || fail "the AppImage is x86_64 only; this machine is $(uname -m)"

# --- The AppImage -------------------------------------------------------------

if [[ -z $src ]]; then
  for candidate in "$SCRIPT_DIR"/Earth-Screensaver*.AppImage "$HOME"/Downloads/Earth-Screensaver*.AppImage; do
    [[ -f $candidate ]] && { src=$candidate; break; }
  done
  [[ -n $src || -f $APP ]] || fail "no AppImage given and none found next to this script or in ~/Downloads.
Usage: $0 path/to/Earth-Screensaver-linux-x86_64.AppImage"
fi

mkdir -p "$APP_DIR" "$BIN_DIR"
if [[ -n $src ]]; then
  [[ -f $src ]] || fail "$src does not exist"
  head -c 4 "$src" | grep -q $'\x7fELF' || fail "$src is not an AppImage"
  if [[ "$(readlink -f "$src")" != "$(readlink -f "$APP")" ]]; then
    say "Copying the AppImage to $APP"
    cp -f "$src" "$APP.tmp" && mv -f "$APP.tmp" "$APP"
  fi
fi
chmod +x "$APP"

# --- Commands -----------------------------------------------------------------

say "Writing $WRAPPER"
cat >"$WRAPPER.tmp" <<'WRAPPER_EOF'
#!/bin/bash
# Starts Earth Screensaver (installed by its install.sh). -s = screensaver mode: any key exits.
APP="$HOME/.local/share/earth-screensaver/Earth-Screensaver.AppImage"

# The AppImage bundles an old libwayland that a current Mesa EGL rejects
# ("Could not create default EGL display: EGL_BAD_PARAMETER"), aborting
# WebKitWebProcess. Preloading the system's own copies avoids it.
PRELOAD=
for lib in libwayland-client.so.0 libwayland-egl.so.1 libwayland-cursor.so.0; do
  path=$(/sbin/ldconfig -p 2>/dev/null | awk -v l="$lib" '$1 == l && /x86-64/ {print $NF; exit}')
  [[ -z $path ]] && for d in /usr/lib /usr/lib64 /usr/lib/x86_64-linux-gnu; do
    [[ -e $d/$lib ]] && { path=$d/$lib; break; }
  done
  [[ -n $path ]] && PRELOAD="${PRELOAD:+$PRELOAD:}$path"
done

# No FUSE 2 (common on new distros): run the AppImage without mounting it.
if ! command -v fusermount >/dev/null 2>&1 && [[ ! -e /usr/lib/libfuse.so.2 && ! -e /usr/lib/x86_64-linux-gnu/libfuse.so.2 ]]; then
  export APPIMAGE_EXTRACT_AND_RUN=1
fi

# The file the app replaces when it updates itself. An AppImage sets this when mounted, but not
# always when run unpacked.
export APPIMAGE="$APP"

exec env ${PRELOAD:+LD_PRELOAD="$PRELOAD"} "$APP" "$@"
WRAPPER_EOF
chmod +x "$WRAPPER.tmp" && mv -f "$WRAPPER.tmp" "$WRAPPER"

say "Writing $IDLE_HELPER"
cat >"$IDLE_HELPER.tmp" <<'IDLE_EOF'
#!/bin/bash
# For idle daemons (hypridle, swayidle): starts Earth Screensaver in screensaver mode,
# never a second copy, and not while Omarchy's "Stay awake" is on.
[[ -e $HOME/.local/state/omarchy/indicators/stay-awake ]] && exit 0
exec flock -n "${XDG_RUNTIME_DIR:-/tmp}/earth-screensaver.lock" "$HOME/.local/bin/earth-screensaver" -s
IDLE_EOF
chmod +x "$IDLE_HELPER.tmp" && mv -f "$IDLE_HELPER.tmp" "$IDLE_HELPER"

# --- Menu entry and icons -----------------------------------------------------

say "Adding the app menu entry"
extract=$(mktemp -d)
if (cd "$extract" && "$APP" --appimage-extract >/dev/null 2>&1); then
  while IFS= read -r -d '' icon; do
    rel=${icon#"$extract"/squashfs-root/usr/share/icons/hicolor/}
    mkdir -p "$ICON_DIR/$(dirname "$rel")"
    cp -f "$icon" "$ICON_DIR/$(dirname "$rel")/earth-screensaver.${icon##*.}"
  done < <(find "$extract/squashfs-root/usr/share/icons/hicolor" -path '*/apps/*' -type f -print0 2>/dev/null)
else
  note "(could not unpack the AppImage for its icon; the menu entry will have a generic one)"
fi
rm -rf "$extract"
mkdir -p "$(dirname "$DESKTOP_FILE")"
cat >"$DESKTOP_FILE" <<DESKTOP_EOF
[Desktop Entry]
Type=Application
Name=Earth Screensaver
Comment=3D globe with country facts, weather and news
Exec=$WRAPPER
Icon=earth-screensaver
Categories=Utility;
Terminal=false
DESKTOP_EOF
command -v update-desktop-database >/dev/null && update-desktop-database -q "$(dirname "$DESKTOP_FILE")" 2>/dev/null || true
command -v gtk-update-icon-cache >/dev/null && gtk-update-icon-cache -q -t "$ICON_DIR" 2>/dev/null || true

case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *) note "Note: $BIN_DIR is not on your PATH; add it to run 'earth-screensaver' by name." ;;
esac

# --- Start when idle ----------------------------------------------------------

is_omarchy() {
  command -v omarchy >/dev/null && command -v omarchy-shell >/dev/null &&
    [[ -f $IDLE_SRC/Service.qml && -f $IDLE_SRC/manifest.json && -f $HYPR_MAIN ]]
}

if (( ! idle )); then
  say "Installed. Run it with: earth-screensaver   (-s for screensaver mode: any key exits)"
  exit 0
fi

if ! is_omarchy; then
  say "Installed. Run it with: earth-screensaver   (-s for screensaver mode: any key exits)"
  echo
  echo "To start it when idle, turn on Settings > Globe > Start when idle (Hyprland, Sway, KDE)."
  echo "Or, instead of that, add a step to your idle daemon BEFORE its lock step."
  echo "Earth Screensaver doesn't lock the screen, so keep your lock enabled."
  if command -v hypridle >/dev/null || [[ -f $HOME/.config/hypr/hypridle.conf ]]; then
    echo
    echo "  hypridle (~/.config/hypr/hypridle.conf):"
    echo "    listener {"
    echo "        timeout = 150"
    echo "        on-timeout = $IDLE_HELPER"
    echo "    }"
  fi
  if command -v swayidle >/dev/null; then
    echo
    echo "  swayidle:  swayidle timeout 150 $IDLE_HELPER"
  fi
  if ! command -v hypridle >/dev/null && ! command -v swayidle >/dev/null; then
    echo
    echo "  No hypridle or swayidle found. GNOME and X11 desktops can't start it when idle;"
    echo "  start it from the app menu instead."
  fi
  exit 0
fi

# --- Omarchy: checks ----------------------------------------------------------

for cmd in hyprctl jq python3 systemd-run systemctl; do
  command -v "$cmd" >/dev/null || fail "'$cmd' not found (needed for the Omarchy screensaver; or use --no-idle)"
done

plugins_json=$(omarchy plugin list --json 2>/dev/null) || fail "could not list Omarchy shell plugins"
other_clone=$(jq -r --arg id "$PLUGIN_ID" '
  .[] | select(.enabled == true and .id != $id and .id != "omarchy.idle")
      | select((.clonedFrom // .omarchy.clonedFrom // "") == "omarchy.idle") | .id' <<<"$plugins_json" 2>/dev/null || true)
if [[ -z $other_clone ]]; then
  # The list may not carry clonedFrom; check manifests on disk too.
  for m in "$PLUGINS_DIR"/*/manifest.json; do
    [[ -f $m ]] || continue
    id=$(jq -r '.id // empty' "$m"); from=$(jq -r '.omarchy.clonedFrom // empty' "$m")
    [[ $from == "omarchy.idle" && $id != "$PLUGIN_ID" ]] || continue
    if jq -e --arg id "$id" 'any(.[]; .id == $id and .enabled == true)' <<<"$plugins_json" >/dev/null; then
      other_clone=$id
    fi
  done
fi
[[ -z $other_clone ]] || fail "your idle service is already replaced by '$other_clone'.
Remove or disable it first (omarchy plugin remove $other_clone), then run this again."

# --- Omarchy: launcher --------------------------------------------------------

say "Writing $LAUNCHER"
cat >"$LAUNCHER.tmp" <<'LAUNCHER_EOF'
#!/bin/bash
# Runs Earth Screensaver as the Omarchy screensaver (installed by Earth
# Screensaver's install.sh). Started by the earth-screensaver.idle shell service
# in place of omarchy-launch-screensaver. Any key closes Earth; the mouse stays
# with it. Also closes it when the idle cycle ends (lock screen).

WRAPPER="$HOME/.local/bin/earth-screensaver"
UNIT="earth-screensaver"

idle_cycle() { omarchy-shell idle status 2>/dev/null | jq -r '.inIdleCycle' 2>/dev/null; }
locked() { [[ $(omarchy-shell lock isLocked 2>/dev/null) == "true" ]]; }
running() { systemctl --user is-active --quiet "$UNIT.scope"; }
stop_earth() { systemctl --user stop "$UNIT.scope" 2>/dev/null; }
# Hyprland submap (~/.config/hypr/earth-screensaver.lua) whose catch-all key closes Earth.
key_dismiss_on() { hyprctl eval 'hl.dispatch(hl.dsp.submap("earth-screensaver"))' >/dev/null 2>&1; }
key_dismiss_off() {
  [[ $(hyprctl submap 2>/dev/null) == "earth-screensaver" ]] &&
    hyprctl eval 'hl.dispatch(hl.dsp.submap("reset"))' >/dev/null 2>&1
}
cleanup() { stop_earth; key_dismiss_off; return 0; }

[[ -x $WRAPPER ]] || exit 1
locked && exit 0

# Launched by the idle service (not by hand) when an idle cycle is in progress.
managed=0
[[ $(idle_cycle) == "true" ]] && managed=1

trap 'cleanup; exit 0' TERM INT HUP
stop_earth

# A scope holds Earth and its WebKit helpers, so stopping it ends all of them.
# -s: screensaver mode (exit hint says "any key", no update check).
systemd-run --user --scope --unit="$UNIT" --collect --quiet -- "$WRAPPER" -s >/dev/null 2>&1 &

for _ in $(seq 20); do running && break; sleep 0.25; done
running && key_dismiss_on

while running; do
  if (( managed )) && [[ $(idle_cycle) != "true" ]]; then break; fi
  locked && break
  sleep 1
done

cleanup
LAUNCHER_EOF
chmod +x "$LAUNCHER.tmp" && mv -f "$LAUNCHER.tmp" "$LAUNCHER"

# --- Omarchy: Hyprland --------------------------------------------------------

say "Writing $HYPR_FILE"
cat >"$HYPR_FILE" <<'HYPR_EOF'
-- Earth Screensaver (installed by its install.sh; removed by uninstall.sh).

-- Earth fills the screen.
o.window("^Earth-screensaver$", { fullscreen = true })

-- While Earth is the screensaver, any key closes it; the mouse still drives it.
-- earth-screensaver-launch enters this submap. The catch-all also catches mouse
-- buttons, so those are bound explicitly as pass-throughs (explicit binds win).
-- No automatic "reset" (a click would trigger it); the catch-all resets itself,
-- so a key always frees the keyboard even if the launcher is gone.
local earth_close = "systemctl --user stop earth-screensaver.scope; "
  .. "hyprctl eval 'hl.dispatch(hl.dsp.submap(\"reset\"))'"

hl.define_submap("earth-screensaver", function()
  for _, button in ipairs({ "mouse:272", "mouse:273", "mouse:274", "mouse:275", "mouse:276",
                            "mouse_up", "mouse_down", "mouse_left", "mouse_right" }) do
    hl.bind(button, hl.dsp.no_op(), { non_consuming = true })
  end
  hl.bind("catchall", hl.dsp.exec_cmd(earth_close))
end)
HYPR_EOF

errors_before=$(hyprctl configerrors 2>/dev/null | grep -v '^\s*$' || true)
hypr_added=0
if ! grep -qxF "$HYPR_REQUIRE" "$HYPR_MAIN"; then
  cp "$HYPR_MAIN" "$HYPR_MAIN.bak.earth-screensaver"
  printf '\n%s\n' "$HYPR_REQUIRE" >>"$HYPR_MAIN"
  hypr_added=1
fi
hyprctl reload >/dev/null 2>&1 || true
sleep 0.5
errors=$(hyprctl configerrors 2>/dev/null | grep -v '^\s*$' || true)
if [[ -n $errors && $errors != "$errors_before" ]]; then
  if (( hypr_added )); then cp "$HYPR_MAIN.bak.earth-screensaver" "$HYPR_MAIN"; fi
  rm -f "$HYPR_FILE"
  hyprctl reload >/dev/null 2>&1 || true
  fail "Hyprland rejected the config, so it was rolled back:
$errors"
fi

# --- Omarchy: idle service ----------------------------------------------------

say "Adapting Omarchy's idle service into $PLUGIN_DIR"
mkdir -p "$PLUGINS_DIR"
stage=$(mktemp -d "$PLUGINS_DIR/.earth-screensaver.XXXXXX")
trap 'rm -rf "$stage"' EXIT
cp -aL "$IDLE_SRC/." "$stage/"
jq --arg id "$PLUGIN_ID" '
  .id = $id
  | .name = "Idle (Earth Screensaver)"
  | .description = "Omarchy idle service, adapted to run Earth Screensaver as an interactive screensaver."
  | .omarchy = ((if (.omarchy | type) == "object" then .omarchy else {} end) + { clonedFrom: "omarchy.idle" })
  | del(.omarchy.clonePaths)
' "$IDLE_SRC/manifest.json" >"$stage/manifest.json"

python3 -I - "$stage/Service.qml" "$LAUNCHER" <<'PY_EOF'
import sys

path, launcher = sys.argv[1], sys.argv[2]
src = open(path).read()

def patch(label, old, new):
    global src
    if src.count(old) != 1:
        sys.exit(f"Omarchy's idle service has changed ({label}); this installer needs an update for it.")
    src = src.replace(old, new)

patch("launch command",
      '|| omarchy-launch-screensaver")',
      '|| ' + launcher + '")')

patch("stop command",
      'command: ["pkill", "-f", "[/]usr/lib/omarchy-screensaver/omarchy-screensaver"]',
      'command: ["pkill", "-f", "[e]arth-screensaver-launch"]')

patch("activity while the screensaver runs",
      '''      logEvent("idle-monitor-active", "screensaver cycle remains armed")
      return
    }

    userReturned()''',
      '''      logEvent("idle-monitor-active", "screensaver cycle remains armed")
      return
    }

    // Earth is interactive: the mouse is meant to drive it, and only a key
    // (a Hyprland submap) closes it. While it runs, activity is not a return.
    if (root.screensaverStartedThisCycle && screensaverProcess.running) {
      logEvent("idle-monitor-active", "interacting with screensaver")
      return
    }

    userReturned()''')

patch("launch grace",
      '''  Timer {
    id: screensaverLaunchGraceTimer
    interval: 3000
    repeat: false
    onTriggered: {
      if (root.idleEnabled && root.idledThisCycle && root.screensaverStartedThisCycle && !idleMonitor.isIdle) root.userReturned()
    }
  }''',
      '''  // While the interactive screensaver runs, input does not end it (a key does,
  // through the Hyprland submap), but it does mean someone is there: each
  // burst of input pushes the lock back to the usual screensaver-to-lock gap
  // after the last input. The 1 s timeout catches every burst.
  IdleMonitor {
    id: presenceMonitor
    enabled: root.idledThisCycle && root.screensaverStartedThisCycle
    respectInhibitors: false
    timeout: 1
    onIsIdleChanged: {
      if (!enabled || !root.idledThisCycle || !root.screensaverStartedThisCycle) return
      if (!root.lockEnabled || !screensaverProcess.running) return
      lockTimer.interval = Math.max(1, root.lockDelaySeconds) * 1000
      lockTimer.restart()
      if (!isIdle) root.logEvent("presence-monitor", "active, lock postponed " + root.lockDelaySeconds + "s")
    }
  }

  Timer {
    id: screensaverLaunchGraceTimer
    interval: 5000
    repeat: false
    // No return check here: the interactive screensaver ends on a key or on its own exit.
  }''')

open(path, "w").write(src)
PY_EOF

rm -rf "$PLUGIN_DIR"
mv "$stage" "$PLUGIN_DIR"
trap - EXIT

omarchy-shell shell rescanPlugins >/dev/null 2>&1 || true
for _ in $(seq 40); do
  omarchy plugin list --json 2>/dev/null | jq -e --arg id "$PLUGIN_ID" 'any(.[]; .id == $id)' >/dev/null && break
  sleep 0.1
done
omarchy plugin enable "$PLUGIN_ID" >/dev/null
omarchy plugin list --json | jq -e --arg id "$PLUGIN_ID" 'any(.[]; .id == $id and .enabled == true)' >/dev/null ||
  fail "the shell did not enable $PLUGIN_ID; check: omarchy plugin list"

# The shell keeps idle services loaded across plugin reloads, so a restart is
# what makes it run the new code.
if [[ -e $IDLE_AUTOSTART ]]; then
  note "Turning off the app's own \"Start when idle\": Omarchy starts it from now on."
  rm -f "$IDLE_AUTOSTART"
fi
say "Restarting the Omarchy shell"
omarchy restart shell >/dev/null 2>&1 || true
sleep 3

status=$(omarchy-shell idle status 2>/dev/null || echo '{}')
say "Installed. Earth Screensaver starts after $(jq -r '.screensaver // "?"' <<<"$status") s idle; any key closes it."
if [[ $(jq -r '.stayAwake // false' <<<"$status") == "true" ]]; then
  note "Note: stay-awake is on, so no screensaver will start. Turn idle back on with: omarchy toggle idle allow-idle"
fi
note "Try it now with: earth-screensaver-launch   (any key closes it)"
note "Undo with: $SCRIPT_DIR/uninstall.sh"
