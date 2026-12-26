import { expect, test } from 'vitest'
import { isPin, lockView, Unlock } from '../src/state/admin'

test('a PIN is only 6–12 digits', () => {
  expect(['123456', '123456789012'].map(isPin)).toEqual([true, true])
  expect(['12345', '1234567890123', '12345a', ' 123456', ''].map(isPin)).toEqual([false, false, false, false, false])
})

test('does not ask when there is no PIN or it is locked', () => {
  const s = { pinSet: true, pinLocked: false, triesLeft: 5, passkey: false }
  expect(lockView(s)).toBe('ask')
  expect(lockView({ ...s, pinSet: false })).toBe('noPin')
  expect(lockView({ ...s, pinLocked: true, triesLeft: 0 })).toBe('pinLocked')
})

test('drops an unlock without using it from just before it ends', () => {
  let now = 1000
  const u = new Unlock(() => now)
  expect(u.token()).toBeUndefined()
  u.put({ token: 't', expiresAt: 61_000 })
  expect(u.token()).toBe('t')
  now = 56_000
  expect(u.token()).toBeUndefined()
  // Even if the clock goes back, a dropped one does not return.
  now = 1000
  expect(u.token()).toBeUndefined()
  u.put({ token: 'n', expiresAt: 61_000 })
  u.clear()
  expect(u.token()).toBeUndefined()
})
