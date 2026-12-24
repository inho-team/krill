import { expect, test } from 'vitest'
import { isPin, lockView, Unlock } from '../src/state/admin'

test('PIN은 숫자 6~12자리만 받는다', () => {
  expect(['123456', '123456789012'].map(isPin)).toEqual([true, true])
  expect(['12345', '1234567890123', '12345a', ' 123456', ''].map(isPin)).toEqual([false, false, false, false, false])
})

test('PIN이 없거나 잠겼으면 묻지 않는다', () => {
  const s = { pinSet: true, pinLocked: false, triesLeft: 5, passkey: false }
  expect(lockView(s)).toBe('ask')
  expect(lockView({ ...s, pinSet: false })).toBe('noPin')
  expect(lockView({ ...s, pinLocked: true, triesLeft: 0 })).toBe('pinLocked')
})

test('푼 잠금은 끝나기 직전부터 쓰지 않고 버린다', () => {
  let now = 1000
  const u = new Unlock(() => now)
  expect(u.token()).toBeUndefined()
  u.put({ token: 't', expiresAt: 61_000 })
  expect(u.token()).toBe('t')
  now = 56_000
  expect(u.token()).toBeUndefined()
  // 시계가 되돌아가도 버린 것은 돌아오지 않는다.
  now = 1000
  expect(u.token()).toBeUndefined()
  u.put({ token: 'n', expiresAt: 61_000 })
  u.clear()
  expect(u.token()).toBeUndefined()
})
