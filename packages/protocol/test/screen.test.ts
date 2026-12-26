import { expect, test } from 'vitest'
import { ScreenInput, ScreenStatus, SCREEN_CLOSE } from '../src/index.js'

test('respects the ranges of screen input', () => {
  const ok = (v: unknown) => ScreenInput.safeParse(v).success
  expect(ok({ type: 'pointer', x: 0.5, y: 1, buttons: 1, clicks: 2 })).toBe(true)
  expect(ok({ type: 'pointer', x: 1.01, y: 0, buttons: 0, clicks: 1 })).toBe(false)
  expect(ok({ type: 'pointer', x: 0, y: 0, buttons: 4, clicks: 1 })).toBe(false)
  expect(ok({ type: 'pointer', x: 0, y: 0, buttons: 0, clicks: 4 })).toBe(false)
  expect(ok({ type: 'wheel', dx: -2000, dy: 2000 })).toBe(true)
  expect(ok({ type: 'wheel', dx: 0, dy: 2001 })).toBe(false)
  expect(ok({ type: 'key', code: 'KeyA', down: true, mods: 15 })).toBe(true)
  expect(ok({ type: 'key', code: 'KeyA', down: true, mods: 16 })).toBe(false)
  expect(ok({ type: 'key', code: 'K'.repeat(33), down: true, mods: 0 })).toBe(false)
  expect(ok({ type: 'text', text: 'ㅎ'.repeat(300) })).toBe(true)
  expect(ok({ type: 'text', text: 'ㅎ'.repeat(301) })).toBe(false)
  expect(ok({ type: 'release' })).toBe(true)
  expect(ok({ type: 'ack', frames: 0 })).toBe(true)
  expect(ok({ type: 'ack', frames: -1 })).toBe(false)
  expect(ok({ type: 'ack', frames: 1.5 })).toBe(false)
})

test('screen status and close codes', () => {
  const ok = (v: unknown) => ScreenStatus.safeParse(v).success
  expect(ok({ type: 'status', state: 'starting' })).toBe(true)
  expect(ok({ type: 'status', state: 'live', width: 1920, height: 1080, canControl: false })).toBe(true)
  expect(ok({ type: 'status', state: 'error', code: 'no_screen_permission' })).toBe(true)
  expect(ok({ type: 'status', state: 'error', code: 'helper_failed' })).toBe(true)
  expect(ok({ type: 'status', state: 'error', code: 'other' })).toBe(false)
  expect(ok({ type: 'status', state: 'busy' })).toBe(false)
  expect(SCREEN_CLOSE).toEqual({ disabled: 4403, unavailable: 4404, retry: 1012 })
})
