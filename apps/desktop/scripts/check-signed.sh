#!/bin/bash
# 서명한 앱이 다른 프로그램의 코드를 Pitter로 돌리지 않는 설정인지 본다: check-signed.sh <앱 경로>
set -euo pipefail
app=$(cd "${1:?앱 경로가 필요하다}" && pwd)
here=$(cd "$(dirname "$0")/.." && pwd)
fail() {
  echo "서명 확인 실패: $1" >&2
  exit 1
}
info() { codesign -dv --verbose=2 "$1" 2>&1; }
team=$(info "$app" | sed -n 's/^TeamIdentifier=//p')
while IFS= read -r file; do
  [[ "$(file -b "$file")" == Mach-O* ]] || continue
  [[ "$(info "$file")" == *'(runtime)'* ]] || fail "강화 런타임이 없다: $file"
  case $file in
    */Resources/node/node)
      # 배포처의 서명 그대로여야 이 파일로 돌린 코드가 Pitter로 보이지 않는다.
      codesign --verify --strict -R='certificate leaf[subject.OU] = "HX7739G8FX"' "$file" || fail 'Node의 서명이 바뀌었다'
      ;;
    *)
      [[ "$(info "$file")" == *"TeamIdentifier=$team"* ]] || fail "앱과 팀이 다르다: $file"
      [[ "$file" == */Resources/video/vengine ]] && continue
      rights=$(codesign -d --entitlements - --xml "$file" 2>/dev/null)
      [[ "$rights" != *disable-library-validation* && "$rights" != *allow-dyld-environment-variables* ]] ||
        fail "다른 코드를 불러올 수 있는 권한이 있다: $file"
      ;;
  esac
done < <(find "$app/Contents" -path '*/Resources/web' -prune -o -type f \( -perm +111 -o -name '*.dylib' -o -name '*.node' \) -print)
# Without this requirement, older releases could open the keychain items of this app. The number must match keyName in the app.
want=$(sed -n "s/.*: 'Pitter \([0-9]*\)').*/\1/p" "$here/src/old-key.ts")
[[ "$want" =~ ^[0-9]+$ ]] || fail 'could not read the number in keyName'
[[ "$(/usr/libexec/PlistBuddy -c 'Print :PitterKeyGeneration' "$app/Contents/Info.plist")" == "$want" ]] ||
  fail 'PitterKeyGeneration differs from the number in keyName'
[[ "$(codesign -d -r- "$app" 2>/dev/null)" == *"info[PitterKeyGeneration] >= \"$want\""* ]] ||
  fail 'the signing requirement does not check PitterKeyGeneration'
codesign --verify --strict "$app" || fail 'the app does not satisfy its own signing requirement'
fuses=$(pnpm --dir "$here" exec electron-fuses read --app "$app")
for want in 'RunAsNode is Disabled' 'EnableNodeOptionsEnvironmentVariable is Disabled' \
  'EnableNodeCliInspectArguments is Disabled' 'EnableEmbeddedAsarIntegrityValidation is Enabled' \
  'OnlyLoadAppFromAsar is Enabled'; do
  [[ "$fuses" == *"$want"* ]] || fail "$want 이어야 한다"
done
echo '서명 확인 통과'
