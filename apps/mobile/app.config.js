const { existsSync } = require('node:fs')
const { join } = require('node:path')

// If google-services.json from Firebase is present, include it in the Android app. Without it, Android gets no notifications.
const file = './google-services.json'

module.exports = ({ config }) =>
  existsSync(join(__dirname, file)) ? { ...config, android: { ...config.android, googleServicesFile: file } } : config
