import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { CliDevices } from '../src/cli/cli-devices.js'
import { rig } from './cli-fixture.js'

const make = async () => {
  const t = await rig([{ name: 'mac', local: true }, { name: 'mini' }])
  const open = () => new CliDevices(t.store, t.hosts)
  return { ...t, open, devices: open(), mini: t.ids[1]! }
}
beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }))
afterEach(() => vi.useRealTimers())

test('a code works once, for 5 minutes, and for up to five tries', async () => {
  const { devices, mini } = await make()
  const { code, expiresAt } = devices.createCode(mini)
  expect(code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/)
  expect(expiresAt).toBe(Date.now() + 5 * 60_000)
  expect(devices.needed).toBe(true)
  expect(devices.claim(code)).toEqual({ token: expect.stringMatching(/^[\w-]{43}$/), hostId: mini })
  expect(() => devices.claim(code)).toThrow(/code/i)

  const late = devices.createCode(mini).code
  vi.advanceTimersByTime(5 * 60_000 + 1)
  expect(() => devices.claim(late)).toThrow(/code/i)
  const guessed = devices.createCode(mini).code
  for (let i = 0; i < 5; i++) expect(() => devices.claim('ZZZZZZZZ')).toThrow(/code/i)
  expect(() => devices.claim(guessed)).toThrow(/code/i)
})

test('a token is tied to the device, only its hash is saved, and it still works after an app restart', async () => {
  const { devices, open, store, mini } = await make()
  expect(devices.needed).toBe(false)
  const { token } = devices.claim(devices.createCode(mini).code)
  const caller = { hostId: mini, local: false, everywhere: false }
  expect(devices.verify(token)).toEqual(caller)
  expect(open().verify(token)).toEqual(caller)
  for (const bad of [undefined, '', 'nope']) expect(devices.verify(bad)).toBeUndefined()
  expect(JSON.stringify(store.cliDevices.list())).not.toContain(token)
  expect(JSON.stringify(devices.list())).not.toMatch(/hash|token/i)
})

test('registering again cuts the previous token and turns the permission off', async () => {
  const { devices, mini } = await make()
  const first = devices.claim(devices.createCode(mini).code).token
  devices.setEverywhere(mini, true)
  expect(devices.verify(first)).toMatchObject({ everywhere: true })
  const gone: string[] = []
  devices.on('revoked', (id: string) => gone.push(id))
  const second = devices.claim(devices.createCode(mini).code).token
  expect(gone).toEqual([mini])
  expect(devices.verify(first)).toBeUndefined()
  expect(devices.verify(second)).toMatchObject({ everywhere: false })
  expect(devices.list()).toHaveLength(1)
  devices.revoke(mini)
  expect(gone).toEqual([mini, mini])
  expect(devices.verify(second)).toBeUndefined()
  expect(devices.needed).toBe(false)
  // The switch of an unregistered device creates nothing.
  devices.setEverywhere(mini, true)
  expect(devices.list()).toEqual([])
})

test('deleting a device also removes its registration and code', async () => {
  const { devices, hosts, open, mini } = await make()
  const { token } = devices.claim(devices.createCode(mini).code)
  const { code } = devices.createCode(mini)
  hosts.remove(mini)
  expect(devices.verify(token)).toBeUndefined()
  expect(() => devices.claim(code)).toThrow(/code/i)
  expect(open().list()).toEqual([])
})

test('the last use is written only once a minute', async () => {
  const { devices, store, mini } = await make()
  const { token } = devices.claim(devices.createCode(mini).code)
  expect(devices.list()[0]!.lastUsedAt).toBeNull()
  const save = vi.spyOn(store.cliDevices, 'save')
  devices.verify(token)
  devices.verify(token)
  expect(save).toHaveBeenCalledTimes(1)
  expect(devices.list()[0]!.lastUsedAt).toBe(Date.now())
  vi.advanceTimersByTime(60_001)
  devices.verify(token)
  expect(save).toHaveBeenCalledTimes(2)
})
