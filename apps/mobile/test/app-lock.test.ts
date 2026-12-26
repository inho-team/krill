import { expect, test } from 'vitest'
import { AppLock, AWAY_MS } from '../src/state/app-lock'

test('an app lock that is on is locked when the app opens, and one that is off never locks', () => {
  expect(new AppLock(true).locked()).toBe(true)
  const off = new AppLock(false, () => 0)
  off.left()
  off.back()
  expect(off.locked()).toBe(false)
})

test('locks again after a long absence and stays open after a short one', () => {
  let now = 0
  const lock = new AppLock(true, () => now)
  let heard = 0
  lock.subscribe(() => heard++)
  lock.open()
  expect([lock.locked(), heard]).toEqual([false, 1])

  lock.left()
  now += AWAY_MS - 1
  lock.back()
  expect(lock.locked()).toBe(false)

  lock.left()
  now += 10
  // Even if the background notice comes repeatedly, count from the first time it left.
  lock.left()
  now += AWAY_MS - 10
  lock.back()
  expect([lock.locked(), heard]).toEqual([true, 2])
})

test('is open right after turning it on or off', () => {
  const lock = new AppLock(false, () => 0)
  lock.enable(true)
  expect([lock.enabled(), lock.locked()]).toEqual([true, false])
  lock.enable(false)
  expect([lock.enabled(), lock.locked()]).toEqual([false, false])
})
