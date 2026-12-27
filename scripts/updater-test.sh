#!/bin/bash
# Try the Linux self-update with a throwaway home, signing key and local server (issue #50).
#
#   ./updater-test.sh good       the update must install and Earth must restart as v0.0.2
#   ./updater-test.sh tampered   the update must be refused: no banner, v0.0.1 keeps running
#
# Your own install and settings aren't touched. Needs python3. Close Earth (Esc) to finish.
# Built by .github/workflows/updater-test.yml, which also runs it with --auto (needs X11,
# xdotool and ImageMagick): there the script clicks the button and checks the result itself.
set -euo pipefail

kit="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
mode=${1:-}; auto=${2:-}
case "$mode" in good | tampered) ;; *) sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;; esac

cache="${XDG_CACHE_HOME:-$HOME/.cache}"
mkdir -p "$cache"
work=$(mktemp -d "$cache/earth-updater-test.XXXXXX")
out=${UPDATER_TEST_OUT:-$work}
mkdir -p "$out" "$work/serve" "$work/home"
server=
app_pids() { # the app's own processes, not the AppImage runtime or WebKit's helpers
  local p
  for p in /proc/[0-9]*; do
    [[ $(readlink "$p/exe" 2>/dev/null) == */earth-screensaver ]] || continue
    tr '\0' '\n' <"$p/environ" 2>/dev/null | grep -qxF "HOME=$work/home" && echo "${p#/proc/}"
  done
  return 0
}
cleanup() {
  local pids; pids=$(app_pids)
  [[ -z $pids ]] || kill $pids 2>/dev/null || true
  [[ -z $server ]] || kill "$server" 2>/dev/null || true
  sleep 1
  rm -rf "$work"
}
trap cleanup EXIT
trap 'exit 1' INT TERM
fail() {
  echo "FAIL ($mode): $*" >&2
  [[ -z $auto ]] || { import -window root "$out/fail.png" || true; cat "$out/server.log" "$out/app.log" >&2 || true; }
  exit 1
}
wait_for() { # seconds, command...
  local end=$((SECONDS + $1)); shift
  until "$@"; do (( SECONDS < end )) || return 1; sleep 1; done
}
sha() { sha256sum "$1" | cut -d' ' -f1; }

cp "$kit/v0.0.2.AppImage" "$work/serve/update.AppImage"
# Same signature, one extra byte.
[[ $mode == good ]] || printf 'x' >>"$work/serve/update.AppImage"
python3 -I - "$kit/v0.0.2.AppImage.sig" "$work/serve/latest.json" <<'PY'
import json, sys
sig = open(sys.argv[1]).read().strip()
json.dump({"version": "0.0.2", "notes": "test", "platforms": {"linux-x86_64": {
    "signature": sig, "url": "http://127.0.0.1:8123/update.AppImage"}}}, open(sys.argv[2], "w"))
PY
python3 -I -m http.server 8123 --bind 127.0.0.1 --directory "$work/serve" >"$out/server.log" 2>&1 &
server=$!
sleep 1
kill -0 "$server" 2>/dev/null || fail "could not start the local server; is port 8123 in use?"

export HOME="$work/home"
unset XDG_CONFIG_HOME XDG_DATA_HOME XDG_CACHE_HOME
bash "$kit/install.sh" --no-idle "$kit/v0.0.1.AppImage" >"$out/install.log"
installed="$HOME/.local/share/earth-screensaver/Earth-Screensaver.AppImage"
old=$(sha "$kit/v0.0.1.AppImage")
new=$(sha "$kit/v0.0.2.AppImage")

echo "Starting v0.0.1. It checks for the update about 15 seconds after the globe appears."
"$HOME/.local/bin/earth-screensaver" >"$out/app.log" 2>&1 &

if [[ -z $auto ]]; then
  if [[ $mode == good ]]; then
    echo "Expected: a banner saying v0.0.2 is ready. Click 'Restart to update'; Earth should reopen."
  else
    echo "Expected: no banner. Settings > Globe > Check now should say it couldn't check for updates."
  fi
  echo "Then close Earth with Esc."
  has_app() { [[ -n $(app_pids) ]]; }
  no_app() { ! has_app && sleep 5 && ! has_app; } # the gap while it restarts isn't the end
  wait_for 60 has_app || fail "Earth did not start; see the output above"
  wait_for 3600 no_app || fail "still running after an hour"
  if [[ $mode == good ]]; then
    [[ $(sha "$installed") == "$new" ]] || fail "the installed file is not v0.0.2"
    echo "PASS (good): the installed file is now v0.0.2."
  else
    grep -q 'GET /update.AppImage' "$out/server.log" || fail "the update was never downloaded, so nothing was tested"
    [[ $(sha "$installed") == "$old" ]] || fail "the tampered update was installed"
    echo "PASS (tampered): the installed file is still v0.0.1."
  fi
  exit 0
fi

button() { # centre of the banner's blue button (.btn-primary, #2196F3) as "x y"; fails if absent
  import -window root -depth 8 txt:- | awk -F'[,:]' '/#2196F3/ { n++; x += $1; y += $2 }
    END { if (n < 200) exit 1; printf "%d %d\n", x / n, y / n }'
}
wait_for 120 grep -q 'GET /update.AppImage' "$out/server.log" || fail "the app never downloaded the update"
first=$(app_pids)
[[ -n $first ]] || fail "the app is not running"

if [[ $mode == tampered ]]; then
  sleep 25
  import -window root "$out/after.png"
  ! button >/dev/null || fail "a tampered update was offered"
  [[ $(sha "$installed") == "$old" ]] || fail "a tampered update was installed"
  [[ $(app_pids) == "$first" ]] || fail "the app restarted or died"
  echo "PASS (tampered)"
  exit 0
fi

wait_for 60 button >/dev/null || fail "no update banner"
import -window root "$out/banner.png"
read -r x y < <(button)
xdotool mousemove "$x" "$y"
sleep 1
xdotool click 1
updated() { [[ -f $installed && $(sha "$installed") == "$new" ]]; }
wait_for 60 updated || fail "the AppImage was not replaced"
[[ -x $installed ]] || fail "the new AppImage is not executable"
restarted() { local now; now=$(app_pids); [[ -n $now && $now != *"$first"* ]]; }
wait_for 60 restarted || fail "the app did not restart"
second=$(app_pids)
# Running isn't enough: it must draw the globe. A blank window has a handful of colours; software
# rendering in CI takes about half a minute to get there.
drawn() { import -window root "$out/after.png" && (( $(identify -format %k "$out/after.png") > 5000 )); }
wait_for 120 drawn || fail "the new version started but its screen stayed blank"
echo "The new version drew the globe."
[[ $(app_pids) == "$second" ]] || fail "the new version did not stay up"
echo "PASS (good)"
