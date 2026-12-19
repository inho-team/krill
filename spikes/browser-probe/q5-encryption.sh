#!/bin/sh
# Electron 사본에서 쿠키 암호화 fuse를 켜고 저장·재서명을 본다. 기본은 가짜 키체인이다.
# 사용: ELECTRON_APP=<Electron.app> FUSES=<@electron/fuses 폴더> sh q5-encryption.sh
set -e
here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d "${TMPDIR:-/tmp}/krill-browser-probe-XXXXXX")
trap 'case "$work" in */krill-browser-probe-*) echo "정리 대상 $work"; rm -r "$work";; esac' EXIT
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
  if grep -aq cookie-probe "$db"; then echo "INFO fuse $fuse: 디스크에 평문 있음"; else echo "INFO fuse $fuse: 디스크에 평문 없음"; fi
  echo "INFO fuse $fuse: 다시 켬 $(run read)"
  before=$(codesign -dvvv "$a" 2>&1 | grep ^CDHash=)
  plutil -replace CFBundleVersion -string 2 "$a/Contents/Info.plist"
  codesign --force --deep --sign - "$a" 2>/dev/null
  [ "$before" != "$(codesign -dvvv "$a" 2>&1 | grep ^CDHash=)" ] && echo "INFO fuse $fuse: 재서명으로 코드 해시 바뀜"
  echo "INFO fuse $fuse: 재서명 뒤 $(run read)"
done
