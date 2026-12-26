import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath, URL } from 'node:url'
import { DEFAULT_SKIN } from '@pitter/protocol'
import { expect, test } from 'vitest'
import ko from '../locales/ko.json'
import { SKIN_PALETTES } from '../src/ui/tokens'

const root = fileURLToPath(new URL('../', import.meta.url))
const cli = createRequire(import.meta.url).resolve('expo/bin/cli')
// 플러그인이 다른 플러그인의 권한을 지울 수 있어 모두 적용한 뒤의 결과를 검사한다.
const config = JSON.parse(
  execFileSync(process.execPath, [cli, 'config', '--type', 'introspect', '--json'], {
    cwd: root,
    encoding: 'utf8',
  }),
)
const { android, ios } = config._internal.modResults

test('QR 스캔에는 카메라만 허용하고 녹음 권한은 제거한다', () => {
  const permissions = android.manifest.manifest['uses-permission'].map((entry: { $: object }) => entry.$)
  expect(permissions).toContainEqual({ 'android:name': 'android.permission.CAMERA' })
  expect(permissions).not.toContainEqual(
    expect.objectContaining({ 'android:name': 'android.permission.CAMERA', 'tools:node': 'remove' }),
  )
  expect(permissions).toContainEqual({ 'android:name': 'android.permission.RECORD_AUDIO', 'tools:node': 'remove' })
  expect(ios.infoPlist.NSMicrophoneUsageDescription).toBeUndefined()
})

test('iOS의 기본 권한 안내에 QR 스캔과 Face ID 앱 잠금 용도가 남는다', () => {
  expect(ios.infoPlist).toMatchObject(ko.ios)
})

test('시작 화면은 Pitter 로고와 기본 스킨의 주야간 배경을 사용한다', () => {
  const [, splash] = config.plugins.find(([name]: [string]) => name === 'expo-splash-screen')
  expect(splash.image).toBe(config.android.adaptiveIcon.foregroundImage)
  expect(existsSync(join(root, splash.image))).toBe(true)
  expect(ios.infoPlist.UILaunchStoryboardName).toBe('SplashScreen')
  const { light, dark } = SKIN_PALETTES[DEFAULT_SKIN]
  expect(splash.backgroundColor).toBe(light.canvas)
  expect(splash.dark.backgroundColor).toBe(dark.canvas)
  expect(android.colors.resources.color).toContainEqual({ $: { name: 'splashscreen_background' }, _: light.canvas })
  expect(android.colorsNight.resources.color).toContainEqual({ $: { name: 'splashscreen_background' }, _: dark.canvas })
  expect(android.colors.resources.color).toContainEqual({ $: { name: 'activityBackground' }, _: light.canvas })
  expect(android.colorsNight.resources.color).toContainEqual({
    $: { name: 'activityBackground' },
    _: '@color/splashscreen_background',
  })
  expect(android.styles.resources.style).toContainEqual(
    expect.objectContaining({
      $: { name: 'Theme.App.SplashScreen', parent: 'Theme.SplashScreen' },
      item: expect.arrayContaining([
        { $: { name: 'windowSplashScreenAnimatedIcon' }, _: '@drawable/splashscreen_logo' },
      ]),
    }),
  )
})
