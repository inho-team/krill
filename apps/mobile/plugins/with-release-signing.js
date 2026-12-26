const { withAppBuildGradle } = require('expo/config-plugins')

/**
 * The android folder is regenerated on every build, so release signing is added here.
 * The locations of the key and password come only from environment variables. Without them the APK is unsigned (it is not signed with the template's debug key).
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
      'The signing section of build.gradle has changed, so release signing could not be added. Fix plugins/with-release-signing.js.',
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
