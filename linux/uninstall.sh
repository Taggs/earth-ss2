#!/bin/bash
# Remove Earth Screensaver and everything install.sh set up.
#
#   ./uninstall.sh [--keep-app]
#
# Removes the commands, the app menu entry and icons, the "Start when idle" autostart entry, the copy of the AppImage in
# ~/.local/share/earth-screensaver (kept with --keep-app), and on Omarchy the adapted
# idle service (restoring Omarchy's own screensaver) and the Hyprland rule and key mode.
# Your settings (~/.local/share/com.earthscreensaver.app), idle and lock timings, and any
# hypridle/swayidle lines you added yourself are left as they are.

set -uo pipefail

PLUGIN_ID="earth-screensaver.idle"
APP_DIR="$HOME/.local/share/earth-screensaver"
BIN_DIR="$HOME/.local/bin"
DESKTOP_FILE="$HOME/.local/share/applications/earth-screensaver.desktop"
IDLE_AUTOSTART="${XDG_CONFIG_HOME:-$HOME/.config}/autostart/com.earthscreensaver.app.idle.desktop"
ICON_DIR="$HOME/.local/share/icons/hicolor"
HYPR_DIR="$HOME/.config/hypr"
HYPR_FILE="$HYPR_DIR/earth-screensaver.lua"
HYPR_MAIN="$HYPR_DIR/hyprland.lua"
HYPR_REQUIRE='require("hypr.earth-screensaver") -- Earth Screensaver (remove with its uninstall.sh)'
PLUGINS_DIR="$HOME/.config/omarchy/plugins"
PLUGIN_DIR="$PLUGINS_DIR/$PLUGIN_ID"

say() { printf '\033[1m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[33mwarning:\033[0m %s\n' "$*" >&2; }
has() { command -v "$1" >/dev/null 2>&1; }

keep_app=0
case "${1:-}" in
  --keep-app) keep_app=1 ;;
  -h | --help) sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
  "") ;;
  *) echo "Usage: $0 [--keep-app]" >&2; exit 2 ;;
esac

(( EUID != 0 )) || { echo "run this as your normal user, not root" >&2; exit 1; }

# Close Earth if the Omarchy launcher started it, and leave the "any key closes it" mode.
has systemctl && systemctl --user stop earth-screensaver.scope 2>/dev/null
if has hyprctl && [[ $(hyprctl submap 2>/dev/null) == "earth-screensaver" ]]; then
  hyprctl eval 'hl.dispatch(hl.dsp.submap("reset"))' >/dev/null 2>&1
fi

# --- Omarchy (only if install.sh set it up) -----------------------------------

omarchy_changed=0
if [[ -d $PLUGIN_DIR ]]; then
  omarchy_changed=1
  say "Removing the adapted idle service and restoring Omarchy's"
  if has omarchy; then
    omarchy plugin remove "$PLUGIN_ID" --yes >/dev/null 2>&1 || warn "omarchy plugin remove $PLUGIN_ID failed"
  fi
  rm -rf "$PLUGIN_DIR"
  # plugin remove keeps a backup copy; it is ours, so drop it.
  rm -rf "$PLUGINS_DIR"/."$PLUGIN_ID".bak.*
  if has omarchy-shell; then omarchy-shell shell rescanPlugins >/dev/null 2>&1; fi
  if has omarchy && ! omarchy plugin list --json 2>/dev/null | jq -e 'any(.[]; .id == "omarchy.idle" and .enabled == true)' >/dev/null 2>&1; then
    omarchy plugin enable omarchy.idle >/dev/null 2>&1 || warn "could not re-enable omarchy.idle; run: omarchy plugin enable omarchy.idle"
  fi
fi

if [[ -f $HYPR_MAIN ]] && grep -qxF "$HYPR_REQUIRE" "$HYPR_MAIN"; then
  omarchy_changed=1
  say "Removing the Hyprland rule and key mode"
  python3 -I - "$HYPR_MAIN" "$HYPR_REQUIRE" <<'PY_EOF'
import sys
path, line = sys.argv[1], sys.argv[2]
text = open(path).read()
text = text.replace("\n\n" + line + "\n", "\n").replace(line + "\n", "")
open(path, "w").write(text)
PY_EOF
fi
if [[ -f $HYPR_FILE ]]; then
  rm -f "$HYPR_FILE" "$HYPR_MAIN.bak.earth-screensaver"
  has hyprctl && hyprctl reload >/dev/null 2>&1
fi

# --- Files --------------------------------------------------------------------

say "Removing the commands and menu entry"
# The app's own "Start when idle" (its running watcher stops by itself once this is gone).
rm -f "$IDLE_AUTOSTART"
rm -f "$BIN_DIR/earth-screensaver" "$BIN_DIR/earth-screensaver-idle" "$BIN_DIR/earth-screensaver-launch" "$DESKTOP_FILE"
find "$ICON_DIR" -path '*/apps/earth-screensaver.*' -type f -delete 2>/dev/null
has update-desktop-database && update-desktop-database -q "$(dirname "$DESKTOP_FILE")" 2>/dev/null
if (( keep_app )); then
  say "Keeping the AppImage in $APP_DIR"
else
  rm -rf "$APP_DIR"
fi

if (( ! omarchy_changed )); then
  say "Uninstalled."
  exit 0
fi

# The shell keeps idle services loaded across reloads; a restart swaps them.
say "Restarting the Omarchy shell"
omarchy restart shell >/dev/null 2>&1
sleep 3

if omarchy plugin list --json 2>/dev/null | jq -e 'any(.[]; .id == "omarchy.idle" and .enabled == true)' >/dev/null; then
  say "Uninstalled. Omarchy's own screensaver is back."
else
  warn "Uninstalled, but omarchy.idle is not enabled; run: omarchy plugin enable omarchy.idle"
  exit 1
fi
