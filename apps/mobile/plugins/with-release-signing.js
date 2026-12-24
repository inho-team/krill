const { withAppBuildGradle } = require('expo/config-plugins')

/**
 * android 폴더는 만들 때마다 새로 생기므로 배포 서명을 여기서 넣는다.
 * 키와 비밀번호의 위치는 환경 변수로만 받는다. 없으면 서명하지 않은 APK가 나온다(템플릿의 debug 키로 서명하지 않는다).
 */
const CONFIG = `
        release {
            def keystore = System.getenv('PITTER_ANDROID_KEYSTORE')
            if (keystore) {
                def secret = new File(System.getenv('PITTER_ANDROID_KEYSTORE_PASSWORD_FILE')).text.trim()
                storeFile new File(keystore)
                storePassword secret
                keyAlias System.getenv('PITTER_ANDROID_KEY_ALIAS')
                keyPassword secret
            }
        }`

const DEBUG_BLOCK = /(signingConfigs \{\s*debug \{[^}]*\})/
const RELEASE_USE = /(buildTypes \{[\s\S]*?release \{[\s\S]*?)signingConfig signingConfigs\.debug/

function signRelease(gradle) {
  if (!DEBUG_BLOCK.test(gradle) || !RELEASE_USE.test(gradle))
    throw new Error(
      'build.gradle의 서명 부분이 달라져 배포 서명을 넣지 못했다. plugins/with-release-signing.js를 고친다.',
    )
  return gradle
    .replace(DEBUG_BLOCK, (m) => m + CONFIG)
    .replace(RELEASE_USE, "$1signingConfig System.getenv('PITTER_ANDROID_KEYSTORE') ? signingConfigs.release : null")
}

module.exports = (config) =>
  withAppBuildGradle(config, (c) => {
    if (!c.modResults.contents.includes('PITTER_ANDROID_KEYSTORE'))
      c.modResults.contents = signRelease(c.modResults.contents)
    return c
  })
