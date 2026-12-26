import { expect, test } from 'vitest'
import {
  DEFAULT_SETTINGS,
  mergeSettings,
  SettingsPatch,
  type EmulatorDeviceSummary,
  type EmulatorPreferences,
} from '@pitter/protocol'
import { eligible, findTarget, identity, preferred, remember } from '../src/device/opening.js'

const pixel: EmulatorDeviceSummary = {
  hostId: 'mac',
  id: 'android:emulator-5554',
  name: 'Pixel_8',
  state: 'booted',
  platform: 'android',
}
const list = { ios: { available: true }, android: { available: true }, devices: [pixel] }
test('finds an Android by AVD name when its run number changes, and does not auto-open other computers, duplicate names or devices with only a temporary number', () => {
  const old = identity({ ...pixel, id: 'android:Pixel_8', avd: true })
  expect(findTarget(list, 'mac', old)).toEqual(pixel)
  expect(findTarget(list, 'mini', old)).toBeUndefined()
  expect(
    findTarget({ ...list, devices: [pixel, { ...pixel, id: 'android:emulator-5556' }] }, 'mac', old),
  ).toBeUndefined()
  expect(remember({}, { ...pixel, name: 'emulator-5554' })).toBeUndefined()
  expect(eligible(list, { ...pixel, unavailable: '' })).toBe(false)
  expect(eligible({ ...list, android: { available: false } }, pixel)).toBe(false)
  expect(preferred({ mode: 'ask', fixed: old })).toBeUndefined()
  expect(preferred({ mode: 'specific', fixed: old })).toEqual(old)
  expect(preferred({ enabled: false, mode: 'specific', fixed: old })).toBeUndefined()
})
test('remembers up to 20 recent devices without duplicates, and a per-computer change does not overwrite other choices', () => {
  let p: EmulatorPreferences = {}
  for (let i = 0; i < 24; i++) p = { recent: remember(p, { ...pixel, name: 'Pixel_' + i })! }
  const recent = remember(p, pixel)!
  expect(recent).toHaveLength(20)
  expect(recent.filter((r) => r.name === pixel.name)).toHaveLength(1)
  expect(preferred({ recent })?.name).toBe('Pixel_8')
  const first = mergeSettings(DEFAULT_SETTINGS, {
    emulatorByHost: { mac: { mode: 'specific', fixed: identity(pixel) }, mini: { enabled: false } },
  })
  const next = mergeSettings(first, { emulatorByHost: { mac: { recent } } })
  expect(next.emulatorByHost.mac?.mode).toBe('specific')
  expect(next.emulatorByHost.mini?.enabled).toBe(false)
  expect(SettingsPatch.safeParse({ emulatorByHost: { mac: { recent: [...recent, recent[0]] } } }).success).toBe(false)
  expect(SettingsPatch.safeParse({ emulatorByHost: { mac: { mode: 'unknown' } } }).success).toBe(false)
})
