import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, expect, test } from 'vitest'
import { AdminLock } from '../src/remote/admin-lock.js'
import { RemoteAccess } from '../src/remote/remote.js'
import { openStore, type Store } from '../src/storage/store.js'

const PIN = '482913'
let dir: string
let store: Store
let remote: RemoteAccess
let lock: AdminLock
let now = 1_000_000
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'krill-lock-'))
  store = openStore(dir)
  remote = new RemoteAccess(store)
  lock = new AdminLock(store, remote, () => now)
  for (const id of ['d1', 'd2']) store.saveDevice({ id, name: id, createdAt: 1, tokenHash: id })
})
const wrong = (id: string) => lock.unlockWithPin(id, '000000').catch((e: { code: string }) => e.code)

test('PIN이 맞으면 그 기기에서만 10분 동안 풀린다', async () => {
  await lock.setPin(PIN)
  const { token, expiresAt } = await lock.unlockWithPin('d1', PIN)
  expect(expiresAt).toBe(now + 600_000)
  expect(lock.isUnlocked('d1', token)).toBe(true)
  expect(lock.isUnlocked('d2', token)).toBe(false)
  expect(lock.isUnlocked('d1', undefined)).toBe(false)
  now += 600_001
  expect(lock.isUnlocked('d1', token)).toBe(false)
})

test('동시에 보내도 5번 틀리면 잠기고, 다시 켜도 잠겨 있다', async () => {
  await lock.setPin(PIN)
  const codes = await Promise.all(Array.from({ length: 20 }, () => wrong('d1')))
  expect(codes.filter((c) => c === 'pin_wrong')).toHaveLength(5)
  expect(codes.filter((c) => c === 'pin_locked')).toHaveLength(15)
  const again = new AdminLock(store, remote)
  await expect(again.unlockWithPin('d1', PIN)).rejects.toMatchObject({ code: 'pin_locked' })
  await expect(again.unlockWithPin('d2', PIN)).resolves.toBeDefined()
  again.resetDevice('d1')
  await expect(again.unlockWithPin('d1', PIN)).resolves.toBeDefined()
})

test('남은 횟수를 알려 주고, 맞으면 다시 다섯 번이 된다', async () => {
  await lock.setPin(PIN)
  await wrong('d1')
  await wrong('d1')
  expect(lock.unlockStatus('d1')).toEqual({ pinSet: true, pinLocked: false, triesLeft: 3, passkey: false })
  await lock.unlockWithPin('d1', PIN)
  expect(lock.unlockStatus('d1').triesLeft).toBe(5)
})

test('PIN이 없으면 풀 수 없다', async () => {
  await expect(lock.unlockWithPin('d1', PIN)).rejects.toMatchObject({ code: 'pin_not_set' })
  expect(lock.status()).toMatchObject({ pinSet: false })
})

test.each<[string, () => unknown]>([
  ['PIN을 바꾸면', () => lock.setPin('999999')],
  ['PIN을 없애면', () => lock.clearPin()],
  ['기기를 해제하면', () => remote.revoke('d1')],
  ['직접 잠그면', () => lock.lock('d1')],
])('%s 풀린 것이 바로 끝난다', async (_name, act) => {
  await lock.setPin(PIN)
  const { token } = await lock.unlockWithPin('d1', PIN)
  await act()
  expect(lock.isUnlocked('d1', token)).toBe(false)
})

test('확인하는 사이 PIN이 바뀌거나 기기가 해제되면 풀리지 않는다', async () => {
  await lock.setPin(PIN)
  const a = lock.unlockWithPin('d1', PIN)
  lock.clearPin()
  await expect(a).rejects.toMatchObject({ code: 'pin_wrong' })
  await lock.setPin(PIN)
  const b = lock.unlockWithPin('d1', PIN)
  remote.revoke('d1')
  await expect(b).rejects.toMatchObject({ code: 'pin_wrong' })
  expect(store.deviceLocks.list()).toEqual([])
})

test('맥 창은 기기마다 잠겼는지 보고, PIN을 새로 정하면 모두 풀린다', async () => {
  await lock.setPin(PIN)
  for (let i = 0; i < 5; i++) await wrong('d1')
  expect(lock.status()).toEqual({
    pinSet: true,
    devices: [
      { id: 'd1', pinLocked: true, passkeys: 0 },
      { id: 'd2', pinLocked: false, passkeys: 0 },
    ],
  })
  await lock.setPin('999999')
  expect(lock.status().devices[0]!.pinLocked).toBe(false)
})

test('PIN과 해제 토큰은 파일에 남지 않는다', async () => {
  await lock.setPin(PIN)
  const { token } = await lock.unlockWithPin('d1', PIN)
  const saved = readdirSync(dir)
    .map((f) => readFileSync(join(dir, f), 'latin1'))
    .join('')
  expect(saved).toContain('adminPin')
  expect(saved).not.toContain(PIN)
  expect(saved).not.toContain(token)
})
