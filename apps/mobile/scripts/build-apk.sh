#!/bin/sh
# Builds the release APK with the official key. The locations of the key and password file come from environment variables and are not kept in the repository.
#   PITTER_ANDROID_KEYSTORE=<key file> PITTER_ANDROID_KEYSTORE_PASSWORD_FILE=<password file> \
#   PITTER_ANDROID_KEY_ALIAS=<alias> ANDROID_HOME=<SDK> pnpm --filter @pitter/mobile build:apk
# If only screens and logic changed, ship with `pnpm --filter @pitter/mobile release:update` instead of an APK.
# When native dependencies, permissions or app.json change, the runtime version (fingerprint) differs, and a new APK is needed to receive updates.
set -eu
: "${PITTER_ANDROID_KEYSTORE:?}" "${PITTER_ANDROID_KEYSTORE_PASSWORD_FILE:?}" "${PITTER_ANDROID_KEY_ALIAS:?}" "${ANDROID_HOME:?}"
cd "$(dirname "$0")/.."
if ! grep -q '"url"' app.json; then
  echo 'app.json has no update address (updates.url). An app built this way cannot receive over-the-air updates.' >&2
  exit 1
fi
npx expo prebuild --platform android --no-install --clean
cd android
./gradlew :app:assembleRelease -PreactNativeArchitectures=arm64-v8a -x lintVitalAnalyzeRelease --console=plain
echo "apps/mobile/android/app/build/outputs/apk/release/app-release.apk"
