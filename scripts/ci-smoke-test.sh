#!/usr/bin/env bash
# CI only (see .github/workflows/ci.yml): start each packaged build, check it survives startup and
# reads its bundled data, and save a screenshot to smoke/. Linux also checks that -s exits on a key.
set -euo pipefail
mkdir -p smoke

alive() { kill -0 "$1" 2>/dev/null || { echo "::error::$2 exited early"; cat "smoke/$2.log"; exit 1; }; }

if [ "$(uname)" = Darwin ]; then
  # CI points this at the hardened-runtime copy from the signing dry run.
  app="${SMOKE_MAC_APP:-src-tauri/target/universal-apple-darwin/release/bundle/macos/Earth Screensaver.app}"
  test -f "$app/Contents/Resources/data/static/countries.geojson"
  lipo -archs "$app/Contents/MacOS/Earth Screensaver"
  "$app/Contents/MacOS/Earth Screensaver" -s > smoke/macos.log 2>&1 &
  pid=$!
  sleep 25
  alive $pid macos
  # The globe is black in some runs: those VMs don't composite WebGL, though pixel readback shows it
  # is drawn. Check it on a real Mac.
  screencapture -x smoke/macos.png || echo "::warning::no screenshot"
  kill $pid
  exit 0
fi

export DISPLAY=:99
Xvfb :99 -screen 0 1280x720x24 +extension GLX > /dev/null 2>&1 &
sleep 2
openbox > /dev/null 2>&1 &
sleep 1

run() { # name, command...
  local name=$1; shift
  "$@" -s > "smoke/$name.log" 2>&1 &
  local pid=$!
  sleep 50
  alive $pid "$name"
  import -window root "smoke/$name.png"
  # The window must fill the 1280x720 screen: a non-resizable one stays at 800x600 under GTK.
  wmctrl -lG | tee /dev/stderr | grep -q ' 1280 720 .*Earth Screensaver' || { echo "::error::$name is not fullscreen"; exit 1; }
  xdotool key a
  for _ in $(seq 60); do # software rendering is slow, so input is too
    kill -0 $pid 2>/dev/null || { echo "$name: started, exited on a key"; return; }
    sleep 1
  done
  echo "::error::$name -s did not exit on a key"; cat "smoke/$name.log"
  exit 1
}

sudo apt-get install -y ./src-tauri/target/release/bundle/deb/*.deb
run deb earth-screensaver

appimage=$(ls src-tauri/target/release/bundle/appimage/*.AppImage)
chmod +x "$appimage"
APPIMAGE_EXTRACT_AND_RUN=1 run appimage "$appimage"

# linux/install.sh in a throwaway home (the generic path: no Omarchy, hypridle or swayidle here),
# then the app through its wrapper, then uninstall.sh.
export HOME
real_home=$HOME
HOME=$(mktemp -d)
bash linux/install.sh "$appimage" | tee smoke/install.log
for f in .local/share/earth-screensaver/Earth-Screensaver.AppImage .local/bin/earth-screensaver \
         .local/bin/earth-screensaver-idle .local/share/applications/earth-screensaver.desktop; do
  test -x "$HOME/$f" -o -f "$HOME/$f" || { echo "::error::install.sh did not create ~/$f"; exit 1; }
done
ls "$HOME"/.local/share/icons/hicolor/*/apps/earth-screensaver.* > /dev/null || { echo "::error::no icon installed"; exit 1; }
if command -v desktop-file-validate > /dev/null; then desktop-file-validate "$HOME/.local/share/applications/earth-screensaver.desktop"; fi
test ! -e "$HOME/.local/bin/earth-screensaver-launch" || { echo "::error::Omarchy launcher installed off Omarchy"; exit 1; }
run installed "$HOME/.local/bin/earth-screensaver"
bash linux/uninstall.sh | tee smoke/uninstall.log
echo "After uninstall:"; find "$HOME" -iname '*earth*' | tee smoke/after-uninstall.txt
left=$(find "$HOME/.local/bin" "$HOME/.local/share/applications" "$HOME/.local/share/icons" "$HOME/.local/share/earth-screensaver" \
  -name '*earth-screensaver*' 2>/dev/null || true)
[ -z "$left" ] || { echo "::error::uninstall.sh left: $left"; exit 1; }
HOME=$real_home
