const { AndroidConfig, withAndroidColorsNight } = require('expo/config-plugins')

// 시작 화면이 사라지고 첫 화면이 그려지는 사이에도 같은 밤 배경색을 유지한다.
module.exports = (config) =>
  withAndroidColorsNight(config, (c) => {
    c.modResults = AndroidConfig.Colors.assignColorValue(c.modResults, {
      name: 'activityBackground',
      value: '@color/splashscreen_background',
    })
    return c
  })
