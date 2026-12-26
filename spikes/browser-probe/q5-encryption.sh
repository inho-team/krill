#!/bin/sh
# Turns on the cookie encryption fuse in a copy of Electron and looks at storing and re-signing. The default is a fake keychain.
# Usage: ELECTRON_APP=<Electron.app> FUSES=<@electron/fuses folder> sh q5-encryption.sh
set -e
here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d "${TMPDIR:-/tmp}/krill-browser-probe-XXXXXX")
trap 'case "$work" in */krill-browser-probe-*) echo "To clean up: $work"; rm -r "$work";; esac' EXIT
for fuse in off on; do
  a="$work/$fuse.app"
  cp -Rc "$ELECTRON_APP" "$a"
  plutil -replace CFBundleIdentifier -string dev.krill.browser-probe "$a/Contents/Info.plist"
  if [ $fuse = on ]; then
    node -e 'const{flipFuses,FuseVersion,FuseV1Options:o}=require(process.argv[1]);flipFuses(process.argv[2],{version:FuseVersion.V1,[o.EnableCookieEncryption]:true})' "$FUSES" "$a"
  fi
  codesign --force --deep --sign - "$a" 2>/dev/null
  run() { DATA="$work/data-$fuse" STEP=$1 "$a/Contents/MacOS/Electron" "$here/q5-cookie.mjs" 2>/dev/null; }
  run write
  db=$(find "$work/data-$fuse/Partitions" -name Cookies | head -1)
  if grep -aq cookie-probe "$db"; then echo "INFO fuse $fuse: plain text on disk"; else echo "INFO fuse $fuse: no plain text on disk"; fi
  echo "INFO fuse $fuse: restarted $(run read)"
  before=$(codesign -dvvv "$a" 2>&1 | grep ^CDHash=)
  plutil -replace CFBundleVersion -string 2 "$a/Contents/Info.plist"
  codesign --force --deep --sign - "$a" 2>/dev/null
  [ "$before" != "$(codesign -dvvv "$a" 2>&1 | grep ^CDHash=)" ] && echo "INFO fuse $fuse: code hash changed by re-signing"
  echo "INFO fuse $fuse: after re-signing $(run read)"
done
