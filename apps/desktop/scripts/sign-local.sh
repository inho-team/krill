#!/bin/bash
# 이 맥에 설치할 앱에 서명한다: sign-local.sh <앱 경로>
# adhoc 서명은 빌드마다 달라져, macOS가 다시 설치한 앱을 다른 앱으로 보고 키체인 확인 창을 또 띄운다.
# Developer ID로 서명하면 팀과 앱 식별자로 알아보므로 "항상 허용"이 다음 빌드에도 남는다.
# 인증서가 여럿이면 PITTER_SIGN_TEAM으로 팀을 고른다. PITTER_SIGN_TEAM=adhoc이면 adhoc으로 서명한다.
# 배포본과 같은 권한과 강화 런타임으로 서명한다. 그러지 않으면 다른 프로그램이 Pitter에 코드를 넣어 키체인을 읽을 수 있다.
# 배포용 공증은 dist-mac.sh가 한다.
set -euo pipefail
app=${1:?앱 경로가 필요하다}
here=$(cd "$(dirname "$0")/.." && pwd)
team=${PITTER_SIGN_TEAM:-}
if [[ "$team" == adhoc ]]; then
  found=
else
  found=$(security find-identity -v -p codesigning | awk -v team="$team" '
    /"Developer ID Application: / && !/CSSMERR/ && (team == "" || index($0, "(" team ")\"")) {print $2}' | sort -u)
fi
if [[ $(grep -c . <<<"$found") -gt 1 ]]; then
  echo 'Developer ID 인증서가 여럿이다. PITTER_SIGN_TEAM에 팀 ID를 넣는다.' >&2
  exit 1
fi
if [[ -z "$found" ]]; then
  if [[ -n "$team" && "$team" != adhoc ]]; then
    echo "팀 ${team}의 Developer ID 인증서가 없다." >&2
    exit 1
  fi
  echo '주의: adhoc으로 서명한다. 다시 설치할 때마다 키체인 확인 창이 뜬다.' >&2
  codesign --force --deep --sign - "$app"
else
  sign() { codesign --force --timestamp=none --options runtime --sign "$found" "$@"; }
  # --deep은 이 파일들에 서명하지 않는다. 앱과 팀이 다르면 불러오지 못한다. Node는 배포처의 서명을 그대로 둔다.
  find "$app/Contents" \( -name '*.dylib' -o -name '*.node' -o -name ShipIt \) -type f -print0 |
    while IFS= read -r -d '' file; do sign "$file"; done
  sign --entitlements "$here/build/entitlements.vengine.plist" "$app/Contents/Resources/video/vengine"
  sign --deep --entitlements "$here/build/entitlements.mac.plist" "$app"
  bash "$here/scripts/sign-outer.sh" "$app" "$found" --timestamp=none
  bash "$here/scripts/check-signed.sh" "$app"
fi
codesign --verify --strict --deep "$app"
