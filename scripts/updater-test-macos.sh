#!/bin/bash
# Try the macOS self-update with a throwaway folder, signing key and local server (issue #50).
#
#   bash updater-test-macos.sh good       the update must install and Earth must reopen as v0.0.2
#   bash updater-test-macos.sh tampered   the update must be refused: no banner, v0.0.1 keeps running
#
# Your own install and settings aren't touched. Close Earth (Esc) to finish.
# Built by .github/workflows/updater-test.yml, which also runs it with --auto (needs cliclick and
# ImageMagick): there the script clicks the button and checks the result itself.
# macOS ships bash 3.2, so nothing newer here.
set -euo pipefail

kit="$(cd "$(dirname "$0")" && pwd)"
mode=${1:-}; auto=${2:-}
case "$mode" in good | tampered) ;; *) sed -n '2,8p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;; esac

mkdir -p "$HOME/Library/Caches"
work=$(mktemp -d "$HOME/Library/Caches/earth-updater-test.XXXXXX")
mkdir -p "${UPDATER_TEST_OUT:-$work/out}" "$work/serve" "$work/home" "$work/Applications"
out="$(cd "${UPDATER_TEST_OUT:-$work/out}" && pwd)"
app="$work/Applications/Earth Screensaver.app"
server=
app_pids() { pgrep -f "$app/Contents/MacOS/" || true; }
cleanup() {
  local pids; pids=$(app_pids)
  [ -z "$pids" ] || kill $pids 2>/dev/null || true
  [ -z "$server" ] || kill "$server" 2>/dev/null || true
  sleep 1
  rm -rf "$work"
}
trap cleanup EXIT
trap 'exit 1' INT TERM
fail() {
  echo "FAIL ($mode): $*" >&2
  [ -z "$auto" ] || { screencapture -x "$out/fail.png" || true; cat "$out/server.log" "$out/app.log" >&2 || true; }
  exit 1
}
wait_for() { # seconds, command...
  local end=$((SECONDS + $1)); shift
  until "$@"; do [ $SECONDS -lt $end ] || return 1; sleep 1; done
}
version() { /usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$app/Contents/Info.plist" 2>/dev/null || true; }

cp "$kit/v0.0.2.app.tar.gz" "$work/serve/update.app.tar.gz"
# Same signature, one extra byte.
[ "$mode" = good ] || printf 'x' >>"$work/serve/update.app.tar.gz"
entry="{\"signature\": \"$(tr -d '[:space:]' <"$kit/v0.0.2.app.tar.gz.sig")\", \"url\": \"http://127.0.0.1:8123/update.app.tar.gz\"}"
printf '{"version": "0.0.2", "notes": "test", "platforms": {"darwin-aarch64": %s, "darwin-x86_64": %s}}' \
  "$entry" "$entry" >"$work/serve/latest.json"
# The system Ruby: python3 isn't on a Mac without the developer tools.
/usr/bin/ruby -run -e httpd -- "$work/serve" --port=8123 --bind-address=127.0.0.1 >"$out/server.log" 2>&1 &
server=$!
sleep 3
kill -0 "$server" 2>/dev/null || { cat "$out/server.log" >&2; fail "could not start the local server; is port 8123 in use?"; }

ditto -x -k "$kit/v0.0.1.zip" "$work/Applications"
# Test builds aren't notarised, so a downloaded kit would be blocked. This only touches the copy.
xattr -dr com.apple.quarantine "$app" 2>/dev/null || true
[ "$(version)" = 0.0.1 ] || fail "the kit's old version is not v0.0.1"
app_mode=$(stat -f %Lp "$app")

echo "Starting v0.0.1. It checks for the update about 15 seconds after the globe appears."
HOME="$work/home" "$app/Contents/MacOS/Earth Screensaver" >"$out/app.log" 2>&1 &

if [ -z "$auto" ]; then
  if [ "$mode" = good ]; then
    echo "Expected: a banner saying v0.0.2 is ready. Click 'Restart to update'; Earth should reopen."
  else
    echo "Expected: no banner. Settings > Globe > Check now should say it couldn't check for updates."
  fi
  echo "Then close Earth with Esc."
  has_app() { [ -n "$(app_pids)" ]; }
  no_app() { ! has_app && sleep 5 && ! has_app; } # the gap while it restarts isn't the end
  wait_for 60 has_app || fail "Earth did not start"
  wait_for 3600 no_app || fail "still running after an hour"
  grep -q 'GET /update.app.tar.gz' "$out/server.log" || fail "the update was never downloaded, so nothing was tested"
  if [ "$mode" = good ]; then
    [ "$(version)" = 0.0.2 ] || fail "the installed app is not v0.0.2"
    echo "PASS (good): the installed app is now v0.0.2."
  else
    [ "$(version)" = 0.0.1 ] || fail "the tampered update was installed"
    echo "PASS (tampered): the installed app is still v0.0.1."
  fi
  exit 0
fi

# Centre of the banner's blue button (.btn-primary, #2196F3) in screen points, as "x,y"; fails if
# absent. The display's colour profile shifts the blue a little.
button() {
  local width
  width=$(osascript -l JavaScript -e 'ObjC.import("AppKit"); $.NSScreen.mainScreen.frame.size.width')
  screencapture -x "$out/screen.png"
  magick "$out/screen.png" -alpha off -depth 8 txt:- | awk -F'[,:() ]+' -v points="$width" '
    NR == 1 { split($0, h, /[:, ]+/); pixels = h[5]; next }
    $3 < 75 && $4 > 120 && $4 < 180 && $5 > 215 { n++; x += $1; y += $2 }
    END { if (n < 200) exit 1; s = points / pixels; printf "%d,%d\n", x / n * s, y / n * s }'
}
wait_for 120 grep -q 'GET /update.app.tar.gz' "$out/server.log" || fail "the app never downloaded the update"
first=$(app_pids)
[ -n "$first" ] || fail "the app is not running"

if [ "$mode" = tampered ]; then
  sleep 25
  ! button >/dev/null || fail "a tampered update was offered"
  [ "$(version)" = 0.0.1 ] || fail "a tampered update was installed"
  [ "$(app_pids)" = "$first" ] || fail "the app restarted or died"
  echo "PASS (tampered)"
  exit 0
fi

wait_for 60 button >/dev/null || fail "no update banner"
cp "$out/screen.png" "$out/banner.png"
at=$(button)
echo "Clicking the button at $at"
cliclick "m:$at" w:500 "c:$at"
updated() { [ "$(version)" = 0.0.2 ]; }
wait_for 60 updated || fail "the app was not replaced"
restarted() { local now; now=$(app_pids); [ -n "$now" ] && [ "$now" != "$first" ] && ! kill -0 $first 2>/dev/null; }
wait_for 60 restarted || fail "the app did not restart"
second=$(app_pids)
codesign --verify --deep --strict "$app" || fail "the updated app's signature is broken"
[ "$(stat -f %Lp "$app")" = "$app_mode" ] || fail "the app folder's permissions changed to $(stat -f %Lp "$app")"
# Earth must be back in front, full screen: look for its green logo (#42A346), which hops between
# three corners: top left, bottom left and bottom right.
# The logo shows even on CI machines that can't display WebGL. Any other window or the desktop fails.
drawn() {
  screencapture -x "$out/after.png"
  magick "$out/after.png" -alpha off \
    \( -clone 0 -gravity NorthWest -crop 20%x25%+0+0 +repage \) \
    \( -clone 0 -gravity SouthWest -crop 20%x25%+0+0 +repage \) \
    \( -clone 0 -gravity SouthEast -crop 20%x25%+0+0 +repage \) \
    -delete 0 -append -depth 8 txt:- | awk -F'[,:() ]+' '
    NR > 1 && $3 < 105 && $4 > 135 && $4 < 190 && $5 < 105 { n++ } END { exit n < 500 }'
}
wait_for 90 drawn || fail "the new version is running but is not showing on screen"
[ "$(app_pids)" = "$second" ] || fail "the new version did not stay up"
echo "PASS (good)"
