#!/bin/bash
# Signs the app to be installed on this Mac: sign-local.sh <app path>
# An adhoc signature differs for every build, so macOS sees a reinstalled app as another app and shows the keychain dialog again.
# With Developer ID it is recognized by team and app id, so "Always Allow" carries over to the next build.
# With several certificates, choose the team with PITTER_SIGN_TEAM. PITTER_SIGN_TEAM=adhoc signs adhoc.
# Signs with the same entitlements and hardened runtime as the release. Otherwise other programs could inject code into Pitter and read the keychain.
# Notarizing for release is done by dist-mac.sh.
set -euo pipefail
app=${1:?app path required}
here=$(cd "$(dirname "$0")/.." && pwd)
team=${PITTER_SIGN_TEAM:-}
if [[ "$team" == adhoc ]]; then
  found=
else
  found=$(security find-identity -v -p codesigning | awk -v team="$team" '
    /"Developer ID Application: / && !/CSSMERR/ && (team == "" || index($0, "(" team ")\"")) {print $2}' | sort -u)
fi
if [[ $(grep -c . <<<"$found") -gt 1 ]]; then
  echo 'There are several Developer ID certificates. Set PITTER_SIGN_TEAM to a team ID.' >&2
  exit 1
fi
if [[ -z "$found" ]]; then
  if [[ -n "$team" && "$team" != adhoc ]]; then
    echo "No Developer ID certificate for team ${team}." >&2
    exit 1
  fi
  echo 'Warning: signing adhoc. The keychain dialog appears after every reinstall.' >&2
  codesign --force --deep --sign - "$app"
else
  sign() { codesign --force --timestamp=none --options runtime --sign "$found" "$@"; }
  # --deep does not sign these files. They cannot load if their team differs from the app. Node keeps its publisher's signature.
  find "$app/Contents" \( -name '*.dylib' -o -name '*.node' -o -name ShipIt \) -type f -print0 |
    while IFS= read -r -d '' file; do sign "$file"; done
  sign --entitlements "$here/build/entitlements.vengine.plist" "$app/Contents/Resources/video/vengine"
  sign --deep --entitlements "$here/build/entitlements.mac.plist" "$app"
  bash "$here/scripts/sign-outer.sh" "$app" "$found" --timestamp=none
  bash "$here/scripts/check-signed.sh" "$app"
fi
codesign --verify --strict --deep "$app"
