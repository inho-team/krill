import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'
import { parseAttach, parseAvailability, parseDevices, parseLogcat, quoteServeSimArg } from '../src/emulator.js'
import { UnexpectedOrcaResponse } from '../src/expect-shape.js'

const fx = (name: string): unknown =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`./fixtures/${name}.json`, import.meta.url)), 'utf8'))

describe('parsing emulator RPCs', () => {
  test('parses availability', () => {
    const a = parseAvailability(fx('emulator-availability-macbook'))
    expect(a).toMatchObject({ platform: 'darwin', iosReady: true, android: { sdkFound: false }, message: 'Ready' })
    expect(a.android.message).toContain('Android SDK')
  })
  test('parses windows availability', () => {
    const a = parseAvailability(fx('emulator-availability-windows'))
    expect(a).toMatchObject({ platform: 'win32', iosReady: false, android: { sdkFound: false } })
  })
  test('parses device list', () => {
    const d = parseDevices(fx('emulator-list-devices'))
    expect(d).toHaveLength(2)
    expect(d[0]).toMatchObject({ backend: 'ios', state: 'shutdown' })
    expect(d[1]).toMatchObject({ backend: 'android', state: 'booted', avd: true })
  })
  test('reads the OS, real phones and why a device cannot be opened from the device list', () => {
    expect(
      parseDevices([
        { backend: 'ios', id: 'a', name: 'A', state: 'booted', detail: 'com.apple.CoreSimulator.SimRuntime.iOS-27-2' },
        { backend: 'ios', id: 'b', name: 'B', state: 'shutdown', isAvailable: false, availabilityError: 'no runtime' },
        { backend: 'android', id: 'c', name: 'C', state: 'booted', detail: 'device', osVersion: '16', apiLevel: '36' },
      ]),
    ).toEqual([
      { backend: 'ios', id: 'a', name: 'A', state: 'booted', os: 'iOS 27.2' },
      { backend: 'ios', id: 'b', name: 'B', state: 'shutdown', unavailable: 'no runtime' },
      { backend: 'android', id: 'c', name: 'C', state: 'booted', os: 'Android 16 · API 36', physical: true },
    ])
  })
  test('a serve-sim argument is read as one even with mixed quotes and spaces', () => {
    // Rule of orca parseServeSimCommandArgs: a quote ends at its match, and there is no escape.
    const parse = (input: string) => {
      const args: string[] = []
      let cur = ''
      let quote = ''
      for (const c of input) {
        if (quote ? c === quote : c === '"' || c === "'") quote = quote ? '' : c
        else if (c === ' ' && !quote) {
          args.push(cur)
          cur = ''
        } else cur += c
      }
      return [...args, cur]
    }
    for (const text of ['안녕 세상', `it's "ok" now`, '""', `' '`, ' padded ', 'line\nbreak'])
      expect(parse(`paste ${quoteServeSimArg(text)}`)).toEqual(['paste', text])
  })
  test('attach maps urls to port and paths', () => {
    const r = parseAttach(fx('emulator-attach-ios'), 'ios')
    const id = '00000000-0000-0000-0000-000000000001'
    expect(r).toEqual({
      backend: 'ios',
      deviceId: id,
      serial: null,
      streamPort: 3100,
      streamPath: `/helper/${id}/stream.mjpeg`,
      inputPath: `/helper/${id}/ws`,
      codec: 'mjpeg',
    })
  })
  test('attach rejects non-loopback url', () => {
    const v = fx('emulator-attach-ios') as { info: { streamUrl: string } }
    v.info.streamUrl = 'http://10.0.0.5:3100/helper/x/stream.mjpeg'
    expect(() => parseAttach(v, 'ios')).toThrow(UnexpectedOrcaResponse)
  })
  test('unknown attach shape throws with method name', () => {
    expect(() => parseAttach({ nope: 1 }, 'ios')).toThrow(/emulator\.attach/)
    try {
      parseAttach({ nope: 1 }, 'ios')
    } catch (e) {
      expect((e as UnexpectedOrcaResponse).method).toBe('emulator.attach')
      expect((e as UnexpectedOrcaResponse).received).toEqual({ nope: 1 })
    }
  })
  test('android scrcpy url parses', () => {
    const r = parseAttach(fx('emulator-attach-android'), 'android')
    expect(r).toEqual({
      backend: 'android',
      deviceId: 'krill-avd',
      serial: 'emulator-0000',
      streamPort: null,
      streamPath: null,
      inputPath: null,
      codec: 'h264',
    })
  })
  test('android with http or unknown scheme throws', () => {
    for (const url of ['http://127.0.0.1:3100/x/stream.mjpeg', 'foo://emulator-0000', '']) {
      const v = fx('emulator-attach-android') as { info: { streamUrl: string } }
      v.info.streamUrl = url
      expect(() => parseAttach(v, 'android')).toThrow(/emulator\.attach/)
    }
  })
  test('attached false throws', () => {
    const v = fx('emulator-attach-ios') as { attached: boolean }
    v.attached = false
    expect(() => parseAttach(v, 'ios')).toThrow(UnexpectedOrcaResponse)
  })
})

test('reads only the logcat values in use, and throws with the method name for an unknown shape', () => {
  const line = { timestamp: '12-25 01:02:03.004', pid: 1, tid: 2, level: 'E', tag: 'App', message: 'failed' }
  expect(parseLogcat([line, { message: '--------- beginning of main' }])).toEqual([
    { timestamp: '12-25 01:02:03.004', level: 'E', tag: 'App', message: 'failed' },
    { message: '--------- beginning of main' },
  ])
  expect(() => parseLogcat({ entries: [] })).toThrow('emulator.logcat')
})
