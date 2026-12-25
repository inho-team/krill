const { AndroidConfig, withAndroidColorsNight, withAndroidStyles } = require('expo/config-plugins')

/**
 * 어두운 테마의 Android가 흰 시작 화면을 거치지 않게 한다. 밝은 테마의 흰색은 app.json과 템플릿에 있다.
 * 시작 화면은 고른 스킨을 읽기 전에 뜨므로 iOS처럼 흰색과 검정만 쓴다.
 */
const NAMES = ['splashscreen_background', 'activityBackground']

/** Android 12부터는 폰이 시작 화면을 그린다. 색을 따로 적지 않으면 늘 흰색이다. */
const withStartColor = (config) =>
  withAndroidStyles(config, (c) => {
    c.modResults = AndroidConfig.Styles.assignStylesValue(c.modResults, {
      add: true,
      parent: { name: 'Theme.App.SplashScreen', parent: 'AppTheme' },
      name: 'android:windowSplashScreenBackground',
      value: '@color/splashscreen_background',
      targetApi: '31',
    })
    return c
  })

module.exports = (config) =>
  withAndroidColorsNight(withStartColor(config), (c) => {
    for (const name of NAMES)
      c.modResults = AndroidConfig.Colors.assignColorValue(c.modResults, { name, value: '#000000' })
    return c
  })
