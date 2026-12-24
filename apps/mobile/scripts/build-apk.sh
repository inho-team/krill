#!/bin/sh
# 배포용 APK를 정식 키로 만든다. 키와 비밀번호 파일의 위치는 환경 변수로 받고 저장소에 두지 않는다.
#   PITTER_ANDROID_KEYSTORE=<키 파일> PITTER_ANDROID_KEYSTORE_PASSWORD_FILE=<비밀번호 파일> \
#   PITTER_ANDROID_KEY_ALIAS=<별칭> ANDROID_HOME=<SDK> pnpm --filter @pitter/mobile build:apk
# 화면과 로직만 바뀌었으면 APK 대신 `pnpm --filter @pitter/mobile release:update`로 내보낸다.
# 네이티브 의존성·권한·app.json이 바뀌면 실행 버전(fingerprint)이 달라져 새 APK가 있어야 업데이트를 받는다.
set -eu
: "${PITTER_ANDROID_KEYSTORE:?}" "${PITTER_ANDROID_KEYSTORE_PASSWORD_FILE:?}" "${PITTER_ANDROID_KEY_ALIAS:?}" "${ANDROID_HOME:?}"
cd "$(dirname "$0")/.."
if ! grep -q '"url"' app.json; then
  echo 'app.json에 업데이트 주소(updates.url)가 없다. 이대로 만들면 코드푸시를 받지 못한다.' >&2
  exit 1
fi
npx expo prebuild --platform android --no-install --clean
cd android
./gradlew :app:assembleRelease -PreactNativeArchitectures=arm64-v8a -x lintVitalAnalyzeRelease --console=plain
echo "apps/mobile/android/app/build/outputs/apk/release/app-release.apk"
