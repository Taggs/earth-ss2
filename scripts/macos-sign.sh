#!/usr/bin/env bash
# Signs, notarises and staples the macOS app, then builds, signs, notarises and staples the .dmg
# (issue #49), and packs the stapled .app as the self-update archive (issue #50). Used by release.yml (macos-sign job) and, as a dry run, by ci.yml.
#
#   scripts/macos-sign.sh <app.zip> <out-dir>
#
# Release mode needs APPLE_CERTIFICATE (base64 .p12), APPLE_CERTIFICATE_PASSWORD, APPLE_API_KEY_ID,
# APPLE_API_ISSUER and APPLE_API_KEY_P8. MACOS_SIGN_DRY_RUN=1 signs ad hoc and skips the keychain,
# notarisation, stapling and Gatekeeper checks, so CI can test the rest without any secrets.
# Hardened runtime, no entitlements: nothing has needed one.
set -euo pipefail

ZIP="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
mkdir -p "$2"
OUT_ABS="$(cd "$2" && pwd)"
DRY_RUN="${MACOS_SIGN_DRY_RUN:-0}"
WORK="$(mktemp -d)"
KEYCHAIN="$WORK/signing.keychain-db"
KEY_FILE="$WORK/AuthKey.p8"
APP_NAME="Earth Screensaver.app"
DMG_NAME="Earth-Screensaver-macos-universal.dmg"
UPDATE_NAME="Earth-Screensaver-macos-universal.app.tar.gz"

cleanup() {
  if [ -f "$KEYCHAIN" ]; then security delete-keychain "$KEYCHAIN" 2>/dev/null || true; fi
  rm -rf "$WORK"
}
trap cleanup EXIT
umask 077

if [ "$DRY_RUN" = 1 ]; then
  IDENTITY="-"
  echo "Dry run: ad-hoc signature, no notarisation."
else
  for v in APPLE_CERTIFICATE APPLE_CERTIFICATE_PASSWORD APPLE_API_KEY_ID APPLE_API_ISSUER APPLE_API_KEY_P8; do
    if [ -z "${!v:-}" ]; then echo "::error::Secret $v is not set in the release environment."; exit 1; fi
  done
  # Throwaway keychain holding only the Developer ID identity; deleted on exit.
  KC_PASS="$(openssl rand -base64 24)"
  security create-keychain -p "$KC_PASS" "$KEYCHAIN"
  # Must outlast the wait for Apple: the .dmg is signed after the .app is notarised.
  security set-keychain-settings -lut 21600 "$KEYCHAIN"
  security unlock-keychain -p "$KC_PASS" "$KEYCHAIN"
  printf '%s' "$APPLE_CERTIFICATE" | base64 --decode > "$WORK/cert.p12"
  security import "$WORK/cert.p12" -k "$KEYCHAIN" -P "$APPLE_CERTIFICATE_PASSWORD" -f pkcs12 -T /usr/bin/codesign
  rm -f "$WORK/cert.p12"
  security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$KC_PASS" "$KEYCHAIN" > /dev/null
  # shellcheck disable=SC2046 # keychain paths have no spaces
  security list-keychains -d user -s "$KEYCHAIN" $(security list-keychains -d user | tr -d '"')
  IDENTITY="$(security find-identity -v -p codesigning "$KEYCHAIN" \
    | awk -F'"' '/Developer ID Application/ {print $2; exit}')"
  if [ -z "$IDENTITY" ]; then echo "::error::No Developer ID Application identity in APPLE_CERTIFICATE."; exit 1; fi
  echo "Signing as: $IDENTITY"
  printf '%s' "$APPLE_API_KEY_P8" > "$KEY_FILE"
fi

# Usually minutes, but a team's first submissions can take far longer (over 40 minutes on
# 2026-12-27). Two of these waits must fit in the job's timeout-minutes in release.yml.
notarise() {
  [ "$DRY_RUN" = 1 ] && return 0
  local out id status
  out="$(xcrun notarytool submit "$1" --key "$KEY_FILE" --key-id "$APPLE_API_KEY_ID" \
    --issuer "$APPLE_API_ISSUER" --wait --timeout 150m --output-format json || true)"
  echo "$out"
  id="$(jq -r '.id // empty' <<< "$out" 2>/dev/null || true)"
  status="$(jq -r '.status // empty' <<< "$out" 2>/dev/null || true)"
  if [ "$status" != "Accepted" ]; then
    if [ -n "$id" ]; then
      xcrun notarytool log "$id" --key "$KEY_FILE" --key-id "$APPLE_API_KEY_ID" --issuer "$APPLE_API_ISSUER" || true
    fi
    if [ -n "$id" ] && [ -z "$status" ]; then
      echo "::error::Apple has not finished checking $1 (submission $id). This is not a refusal; check its status later."
    else
      echo "::error::Notarisation of $1 failed (status: ${status:-none})."
    fi
    exit 1
  fi
}

staple() {
  [ "$DRY_RUN" = 1 ] && return 0
  xcrun stapler staple "$1"
}

cd "$WORK"
ditto -x -k "$ZIP" .
APP="$APP_NAME"
[ -d "$APP" ] || { echo "::error::$APP_NAME not found in $ZIP."; exit 1; }

# The umask above must not reach users: an update keeps the modes in its archive.
chmod -R u=rwX,go=rX "$APP"

# Nested code first (none today), then the bundle. Hardened runtime, secure timestamp.
MAIN="$APP/Contents/MacOS/$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$APP/Contents/Info.plist")"
# macOS bash is 3.2: no empty arrays under set -u, so a plain flag.
TIMESTAMP=--timestamp
if [ "$DRY_RUN" = 1 ]; then TIMESTAMP=--timestamp=none; fi
while IFS= read -r -d '' f; do
  if file -b "$f" | grep -q 'Mach-O'; then
    codesign --force --options runtime "$TIMESTAMP" --sign "$IDENTITY" "$f"
  fi
done < <(find "$APP/Contents" -type f ! -path "$MAIN" -print0)
codesign --force --options runtime "$TIMESTAMP" --sign "$IDENTITY" "$APP"
codesign --verify --deep --strict --verbose=2 "$APP"

# Notarise and staple the .app itself, so it passes Gatekeeper offline once copied out of the .dmg.
ditto -c -k --keepParent "$APP" app-signed.zip
notarise app-signed.zip
staple "$APP"

# The self-update archive: the stapled .app, before anything else touches it. The updater drops the
# first path component of every entry, so the "._" files macOS tar adds by default would break it.
COPYFILE_DISABLE=1 tar --no-xattrs -czf "$UPDATE_NAME" "$APP"
if tar -tzf "$UPDATE_NAME" | grep -v "^$APP_NAME/" | grep -q .; then
  echo "::error::$UPDATE_NAME holds more than the app."; exit 1
fi
mkdir unpacked
tar -xzf "$UPDATE_NAME" -C unpacked
codesign --verify --deep --strict "unpacked/$APP"

mkdir dmgroot
ditto "$APP" "dmgroot/$APP"
ln -s /Applications dmgroot/Applications
for i in 1 2 3; do
  if hdiutil create -volname "Earth Screensaver" -srcfolder dmgroot -fs HFS+ -format UDZO -ov "$DMG_NAME"; then break; fi
  if [ "$i" = 3 ]; then echo "::error::hdiutil create failed."; exit 1; fi
  sleep 10
done
codesign --force "$TIMESTAMP" --sign "$IDENTITY" "$DMG_NAME"
notarise "$DMG_NAME"
staple "$DMG_NAME"

# Any failure here fails the release.
codesign --verify --deep --strict --verbose=2 "$APP"
codesign --verify --strict --verbose=2 "$DMG_NAME"
SIG_INFO="$(codesign -dv "$APP" 2>&1)"
echo "$SIG_INFO"
[[ "$SIG_INFO" == *flags=*runtime* ]] || { echo "::error::Hardened runtime is not on."; exit 1; }
if [ "$DRY_RUN" != 1 ]; then
  spctl -a -vv -t exec "$APP"
  spctl -a -vv -t open --context context:primary-signature "$DMG_NAME"
  xcrun stapler validate "$APP"
  xcrun stapler validate "unpacked/$APP"
  xcrun stapler validate "$DMG_NAME"
fi

mv "$DMG_NAME" "$UPDATE_NAME" "$OUT_ABS/"
echo "Wrote $DMG_NAME and $UPDATE_NAME to $OUT_ABS"
