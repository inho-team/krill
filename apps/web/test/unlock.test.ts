import { CUT_HEADER, UNLOCK_HEADER } from '@pitter/protocol'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createUnlockGate, type UnlockGate } from '../src/admin/unlock.js'
import { ApiFailure, createHttpClient, type PitterClient } from '../src/api/client.js'

const UNLOCKED = { token: 'tok', expiresAt: 0 }
let client: PitterClient
let gate: UnlockGate
let calls: { path: string; method: string; headers: Record<string, string> }[]
/** 잠금을 풀어야 하는 서버. 자기 접속을 끊는 요청은 확인을 받는다. */
const server = (async (url: string, init: RequestInit = {}) => {
  const headers = init.headers as Record<string, string>
  const path = new URL(url).pathname
  calls.push({ path, method: init.method ?? 'GET', headers })
  if (path.endsWith('/unlock/pin')) return Response.json(UNLOCKED)
  if (headers[UNLOCK_HEADER] !== 'tok') return Response.json({ code: 'locked', message: '' }, { status: 403 })
  if (String(init.body).includes('"enabled":false') && headers[CUT_HEADER] !== '1')
    return Response.json({ code: 'would_disconnect', message: '' }, { status: 409 })
  return Response.json([])
}) as typeof fetch

beforeEach(() => {
  calls = []
  sessionStorage.clear()
  vi.stubGlobal('WebSocket', class {})
  vi.stubGlobal('fetch', server)
  gate = createUnlockGate(sessionStorage)
  client = createHttpClient('https://mac.ts.net', '', { gate })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
const asked = () => vi.waitFor(() => expect(gate.question()).toBeDefined())

test('잠긴 요청 두 개가 겹쳐도 한 번만 묻고, 풀면 둘 다 이어진다', async () => {
  const both = Promise.all([client.remote.devices(), client.cliDevices.list()])
  await asked()
  expect(gate.question()).toBe('unlock')
  await client.unlock.pin('482913')
  gate.answer(true)
  await both
  expect(gate.question()).toBeUndefined()
  expect(calls.filter((c) => !c.path.endsWith('/unlock/pin'))).toHaveLength(4)
})

test('앱 조작 스위치도 잠금을 풀고 이어서 바꾼다', async () => {
  const all = Promise.all([
    client.computer.status('h1'),
    client.computer.enable('h1', 'orca://pair?x'),
    client.computer.disable('h1'),
  ])
  await asked()
  await client.unlock.pin('482913')
  gate.answer(true)
  await all
  const sent = calls.filter((c) => c.path === '/api/v1/hosts/h1/computer' && c.headers[UNLOCK_HEADER] === 'tok')
  expect(sent.map((c) => c.method).sort()).toEqual(['DELETE', 'GET', 'POST'])
})

test('취소하면 locked 오류로 끝나고 다시 묻지 않는다', async () => {
  const r = client.remote.devices().catch((e: ApiFailure) => e.error.code)
  await asked()
  gate.answer(false)
  expect(await r).toBe('locked')
  expect(gate.question()).toBeUndefined()
  expect(calls).toHaveLength(1)
})

test('뒤에서 되풀이하는 요청은 잠겨도 묻지 않는다', async () => {
  await expect(client.cliDevices.list({ quiet: true })).rejects.toThrow(ApiFailure)
  await expect(client.remote.cloudflare({ quiet: true })).rejects.toThrow(ApiFailure)
  expect(gate.question()).toBeUndefined()
})

test('푼 뒤 10분 동안만 토큰을 보내고, 화면을 다시 읽어도 이어진다', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  await client.unlock.pin('482913')
  expect(createUnlockGate(sessionStorage).token()).toBe('tok')
  vi.setSystemTime(Date.now() + 600_001)
  expect(gate.token()).toBeUndefined()
})

test('서버가 잠겼다고 하면 가진 토큰을 버린다', async () => {
  gate.save('old')
  await expect(client.cliDevices.list({ quiet: true })).rejects.toThrow()
  expect(gate.token()).toBeUndefined()
})

test('자기 접속을 끊는 요청은 한 번 더 묻고, 그만두면 보내지 않는다', async () => {
  gate.save('tok')
  const no = client.remote.patch({ enabled: false }).catch((e: ApiFailure) => e.error.code)
  await asked()
  expect(gate.question()).toBe('cut')
  gate.answer(false)
  expect(await no).toBe('would_disconnect')
  expect(calls).toHaveLength(1)
  const yes = client.remote.patch({ enabled: false })
  await asked()
  gate.answer(true)
  await yes
  expect(calls.at(-1)!.headers[CUT_HEADER]).toBe('1')
})
