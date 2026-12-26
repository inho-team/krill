#!/bin/bash
# 맨 바깥 앱에 서명 조건을 넣어 다시 서명한다: sign-outer.sh <앱 경로> <인증서 해시> <타임스탬프 인자>
# 키체인은 항목을 만든 앱의 조건을 기억한다. PitterKeyGeneration이 없는 이전 판은 이 앱이 만든 항목을 조용히 열지 못한다.
# 안에 든 것까지 모두 서명한 뒤, 공증하기 전에 부른다.
set -euo pipefail
app=${1:?앱 경로가 필요하다}
identity=${2:?인증서 해시가 필요하다}
stamp=${3:?타임스탬프 인자가 필요하다}
here=$(cd "$(dirname "$0")/.." && pwd)
need=$(/usr/libexec/PlistBuddy -c 'Print :PitterKeyGeneration' "$app/Contents/Info.plist")
[[ "$need" =~ ^[0-9]+$ ]] || { echo 'PitterKeyGeneration은 숫자여야 한다' >&2; exit 1; }
# codesign이 정한 조건(식별자와 팀)에 더한다. 다시 불러도 두 번 넣지 않는다.
now=$(codesign -d -r- "$app" 2>/dev/null | sed -n 's/^\(# \)\{0,1\}designated => //p')
[[ "$now" == *'certificate leaf[subject.OU]'* ]] || { echo '팀을 확인하는 서명 조건이 없다' >&2; exit 1; }
[[ "$now" == *PitterKeyGeneration* ]] || now="$now and info[PitterKeyGeneration] >= \"$need\""
codesign --force "$stamp" --options runtime --entitlements "$here/build/entitlements.mac.plist" \
  --sign "$identity" -r="designated => $now" "$app"
