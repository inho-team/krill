import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { RemoteAccess } from '../src/remote/remote.js'
import { openStore } from '../src/storage/store.js'

const make = () => {
  const store = openStore(mkdtempSync(join(tmpdir(), 'krill-remote-')))
  return { store, remote: new RemoteAccess(store) }
}

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }))
afterEach(() => vi.useRealTimers())

test('code is single use', () => {
  const { remote } = make()
  const { code } = remote.createCode()
  expect(code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/)
  const first = remote.claim(code, 'iPhone')
  expect(first.token).toHaveLength(43)
  expect(() => remote.claim(code, 'iPad')).toThrow(/code/i)
})

test('code expires after 5 minutes', () => {
  const { remote } = make()
  const { code, expiresAt } = remote.createCode()
  expect(expiresAt).toBe(Date.now() + 5 * 60_000)
  vi.advanceTimersByTime(5 * 60_000 + 1)
  expect(() => remote.claim(code, 'iPhone')).toThrow(/code/i)
})

test('code dies after 5 wrong tries', () => {
  const { remote } = make()
  const { code } = remote.createCode()
  for (let i = 0; i < 5; i++) expect(() => remote.claim('ZZZZZZZZ', 'x')).toThrow()
  expect(() => remote.claim(code, 'iPhone')).toThrow(/code/i)
})

test('claim stores only hash and verify finds device', () => {
  const { remote, store } = make()
  const { token, device } = remote.claim(remote.createCode().code, 'iPhone')
  expect(JSON.stringify(store.listDevices())).not.toContain(token)
  expect(remote.verify(token)?.id).toBe(device.id)
  expect(remote.verify('nope')).toBeUndefined()
  expect(remote.list().map((d) => d.name)).toEqual(['iPhone'])
})

test('revoked device is rejected and announced', () => {
  const { remote } = make()
  const revoked: string[] = []
  remote.on('revoked', (id: string) => revoked.push(id))
  const { token, device } = remote.claim(remote.createCode().code, 'iPhone')
  remote.revoke(device.id)
  expect(remote.verify(token)).toBeUndefined()
  expect(revoked).toEqual([device.id])
})
