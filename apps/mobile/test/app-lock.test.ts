import { expect, test } from 'vitest'
import { AppLock, AWAY_MS } from '../src/state/app-lock'

test('켜 둔 앱 잠금은 앱을 열 때 잠겨 있고, 꺼 두면 잠기지 않는다', () => {
  expect(new AppLock(true).locked()).toBe(true)
  const off = new AppLock(false, () => 0)
  off.left()
  off.back()
  expect(off.locked()).toBe(false)
})

test('오래 떠났다 돌아오면 다시 잠기고, 잠깐이면 그대로 열려 있다', () => {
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
  // 뒤로 갔다는 알림이 거듭 와도 처음 떠난 때부터 센다.
  lock.left()
  now += AWAY_MS - 10
  lock.back()
  expect([lock.locked(), heard]).toEqual([true, 2])
})

test('켜거나 끈 직후에는 열려 있다', () => {
  const lock = new AppLock(false, () => 0)
  lock.enable(true)
  expect([lock.enabled(), lock.locked()]).toEqual([true, false])
  lock.enable(false)
  expect([lock.enabled(), lock.locked()]).toEqual([false, false])
})
