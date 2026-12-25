const { existsSync } = require('node:fs')
const { join } = require('node:path')

// Firebase가 준 google-services.json이 있으면 Android 앱에 넣는다. 없으면 Android는 알림을 받지 못한다.
const file = './google-services.json'

module.exports = ({ config }) =>
  existsSync(join(__dirname, file)) ? { ...config, android: { ...config.android, googleServicesFile: file } } : config
