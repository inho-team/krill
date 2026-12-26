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

test('the right PIN unlocks only that device for 10 minutes', async () => {
  await lock.setPin(PIN)
  const { token, expiresAt } = await lock.unlockWithPin('d1', PIN)
  expect(expiresAt).toBe(now + 600_000)
  expect(lock.isUnlocked('d1', token)).toBe(true)
  expect(lock.isUnlocked('d2', token)).toBe(false)
  expect(lock.isUnlocked('d1', undefined)).toBe(false)
  now += 600_001
  expect(lock.isUnlocked('d1', token)).toBe(false)
})

test('five wrong tries lock it even when sent at once, and it stays locked after a restart', async () => {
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

test('tells how many tries are left, and a right PIN brings back all five', async () => {
  await lock.setPin(PIN)
  await wrong('d1')
  await wrong('d1')
  expect(lock.unlockStatus('d1')).toEqual({ pinSet: true, pinLocked: false, triesLeft: 3, passkey: false })
  await lock.unlockWithPin('d1', PIN)
  expect(lock.unlockStatus('d1').triesLeft).toBe(5)
})

test('cannot be unlocked without a PIN', async () => {
  await expect(lock.unlockWithPin('d1', PIN)).rejects.toMatchObject({ code: 'pin_not_set' })
  expect(lock.status()).toMatchObject({ pinSet: false })
})

test.each<[string, () => unknown]>([
  ['changing the PIN', () => lock.setPin('999999')],
  ['clearing the PIN', () => lock.clearPin()],
  ['revoking the device', () => remote.revoke('d1')],
  ['locking it directly', () => lock.lock('d1')],
])('%s ends the unlock at once', async (_name, act) => {
  await lock.setPin(PIN)
  const { token } = await lock.unlockWithPin('d1', PIN)
  await act()
  expect(lock.isUnlocked('d1', token)).toBe(false)
})

test('does not unlock if the PIN changes or the device is revoked during the check', async () => {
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

test('the Mac window sees whether each device is locked, and setting a new PIN locks them all', async () => {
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

test('the PIN and the unlock token are not left in files', async () => {
  await lock.setPin(PIN)
  const { token } = await lock.unlockWithPin('d1', PIN)
  const saved = readdirSync(dir)
    .map((f) => readFileSync(join(dir, f), 'latin1'))
    .join('')
  expect(saved).toContain('adminPin')
  expect(saved).not.toContain(PIN)
  expect(saved).not.toContain(token)
})
