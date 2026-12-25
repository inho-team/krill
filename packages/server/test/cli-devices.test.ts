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

test('코드는 한 번, 5분, 다섯 번까지다', async () => {
  const { devices, mini } = await make()
  const { code, expiresAt } = devices.createCode(mini)
  expect(code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/)
  expect(expiresAt).toBe(Date.now() + 5 * 60_000)
  expect(devices.needed).toBe(true)
  expect(devices.claim(code)).toEqual({ token: expect.stringMatching(/^[\w-]{43}$/), hostId: mini })
  expect(() => devices.claim(code)).toThrow(/코드/)

  const late = devices.createCode(mini).code
  vi.advanceTimersByTime(5 * 60_000 + 1)
  expect(() => devices.claim(late)).toThrow(/코드/)
  const guessed = devices.createCode(mini).code
  for (let i = 0; i < 5; i++) expect(() => devices.claim('ZZZZZZZZ')).toThrow(/코드/)
  expect(() => devices.claim(guessed)).toThrow(/코드/)
})

test('토큰은 기기에 묶이고, 해시만 저장하고, 앱을 다시 켜도 통한다', async () => {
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

test('다시 등록하면 앞 토큰이 끊기고 허용은 꺼진다', async () => {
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
  // 등록하지 않은 기기의 스위치는 아무것도 만들지 않는다.
  devices.setEverywhere(mini, true)
  expect(devices.list()).toEqual([])
})

test('기기를 지우면 등록과 코드도 없어진다', async () => {
  const { devices, hosts, open, mini } = await make()
  const { token } = devices.claim(devices.createCode(mini).code)
  const { code } = devices.createCode(mini)
  hosts.remove(mini)
  expect(devices.verify(token)).toBeUndefined()
  expect(() => devices.claim(code)).toThrow(/코드/)
  expect(open().list()).toEqual([])
})

test('마지막 사용은 1분에 한 번만 적는다', async () => {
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
