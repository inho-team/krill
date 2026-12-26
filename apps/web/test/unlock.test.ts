import { CUT_HEADER, UNLOCK_HEADER } from '@pitter/protocol'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createUnlockGate, type UnlockGate } from '../src/admin/unlock.js'
import { ApiFailure, createHttpClient, type PitterClient } from '../src/api/client.js'

const UNLOCKED = { token: 'tok', expiresAt: 0 }
let client: PitterClient
let gate: UnlockGate
let calls: { path: string; method: string; headers: Record<string, string> }[]
/** A server that needs unlocking. Requests that cut off the caller's own access ask for confirmation. */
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

test('asks once when two locked requests overlap, and both continue after unlocking', async () => {
  const both = Promise.all([client.remote.devices(), client.cliDevices.list()])
  await asked()
  expect(gate.question()).toBe('unlock')
  await client.unlock.pin('482913')
  gate.answer(true)
  await both
  expect(gate.question()).toBeUndefined()
  expect(calls.filter((c) => !c.path.endsWith('/unlock/pin'))).toHaveLength(4)
})

test('the app control switch also unlocks and then changes', async () => {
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

test('cancelling ends with a locked error and does not ask again', async () => {
  const r = client.remote.devices().catch((e: ApiFailure) => e.error.code)
  await asked()
  gate.answer(false)
  expect(await r).toBe('locked')
  expect(gate.question()).toBeUndefined()
  expect(calls).toHaveLength(1)
})

test('requests repeated in the background do not ask even when locked', async () => {
  await expect(client.cliDevices.list({ quiet: true })).rejects.toThrow(ApiFailure)
  await expect(client.remote.cloudflare({ quiet: true })).rejects.toThrow(ApiFailure)
  expect(gate.question()).toBeUndefined()
})

test('sends the token only for 10 minutes after unlocking, and continues after a page reload', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  await client.unlock.pin('482913')
  expect(createUnlockGate(sessionStorage).token()).toBe('tok')
  vi.setSystemTime(Date.now() + 600_001)
  expect(gate.token()).toBeUndefined()
})

test('drops its token when the server says it is locked', async () => {
  gate.save('old')
  await expect(client.cliDevices.list({ quiet: true })).rejects.toThrow()
  expect(gate.token()).toBeUndefined()
})

test('asks once more before a request that cuts off its own access, and does not send it when declined', async () => {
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
