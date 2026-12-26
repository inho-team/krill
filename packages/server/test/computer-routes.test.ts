import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  UNLOCK_HEADER,
  type CliComputerActed,
  type CliComputerUsed,
  type ComputerSnapshot,
  type HostComputer,
  type RemoteStatus,
  type Unlocked,
} from '@pitter/protocol'
import { afterEach, expect, test, vi } from 'vitest'
import WebSocket from 'ws'
import { createCliRoutes } from '../src/cli/cli-access.js'
import type { CliCaller } from '../src/callers/cli-caller.js'
import { startPitterServer } from '../src/index.js'
import { control } from './computer-fixture.js'
import { fakeOrca } from './fake-orca.js'
import { screen, TOKEN } from './helpers.js'
import { from } from './cli-fixture.js'

const WAIT = { reason: 'tidy the table', timeoutMs: 20 }
const PATHS = [
  ['/computer/apps', {}],
  ['/computer/use', { app: 'Numbers', ...WAIT }],
  ['/computer/open', { app: 'Numbers' }],
  ['/computer/windows', { app: 'Numbers' }],
  ['/computer/read', { app: 'Numbers', shot: false }],
  ['/computer/wait', { app: 'Numbers', until: { kind: 'text', value: 'Save' }, timeoutMs: 20 }],
  ['/computer/act', { app: 'Numbers', action: { kind: 'click', element: 1 } }],
] as const

async function routes() {
  const t = await control()
  const callers: Record<string, CliCaller> = { local: t.me, kept: from(t.mini), free: from(t.mini, true) }
  const app = createCliRoutes({ lookup: t.lookup, computer: t.c } as never, (k) => callers[k ?? ''])
  const call = async <T = { message: string }>(by: string, path: string, body: object) => {
    const r = await app.request(path, {
      method: 'POST',
      headers: { authorization: `Bearer ${by}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    return { status: r.status, body: (await r.json()) as T }
  }
  return { ...t, call }
}

test('asks, reads and controls through the command routes', async () => {
  const t = await routes()
  const me = { me: 's1' }
  expect((await t.call<CliComputerUsed>('local', '/computer/use', { ...me, app: 'Numbers', ...WAIT })).body.state).toBe(
    'waiting',
  )
  t.c.answer((await t.card()).id, true)
  for (const [path, body] of PATHS) expect((await t.call('local', path, { ...me, ...body })).status, path).toBe(200)
  const acted = await t.call<CliComputerActed>('local', '/computer/act', {
    ...me,
    app: 'Numbers',
    action: { kind: 'set', element: 2, text: 'new value' },
  })
  expect(acted.body).toMatchObject({ state: 'sent', verified: true })
  expect(t.world.sent.at(-1)!.action).toEqual({ kind: 'set', element: 2, text: 'new value' })
})

test('a blocked device can neither see nor touch apps on another device, and an allowed one can', async () => {
  const t = await routes()
  for (const [path, body] of PATHS) {
    const r = await t.call('kept', path, { me: 's3', host: 'mac', ...body })
    expect(r.status, path).toBe(403)
    expect(r.body.message).toContain('only on the device itself')
  }
  expect(t.c.snapshot().asks).toEqual([])
  for (const by of ['kept', 'free']) expect((await t.call(by, '/computer/apps', { me: 's3' })).status, by).toBe(200)
  expect((await t.call('free', '/computer/apps', { me: 's3', host: 'mac' })).status).toBe(200)
})

test('400 for an unknown value, 403 without permission', async () => {
  const t = await routes()
  const bad = { me: 's1', app: 'Numbers', action: { kind: 'click', element: 1 }, sneaky: true }
  expect((await t.call('local', '/computer/act', bad)).status).toBe(400)
  expect((await t.call('local', '/computer/apps', {})).status).toBe(400)
  const r = await t.call('local', '/computer/read', { me: 's1', app: 'Numbers', shot: false })
  expect(r).toMatchObject({ status: 403, body: { code: 'forbidden' } })
  expect(r.body.message).toContain('pitter computer use')
})

let close: (() => Promise<void>) | undefined
afterEach(async () => {
  await close?.()
  close = undefined
})

/** This computer, where chat s1 is open, and a registered phone. */
async function server() {
  const dataDir = mkdtempSync(join(tmpdir(), 'krill-computer-'))
  const conn = { endpoint: 'ws://x/0', hostPublicKeyB64: 'k', pairedDeviceId: 'd' }
  const fake = fakeOrca({
    pairFromCode: async () => ({ connection: conn, status: { runtimeId: 'r', appVersion: '1' } }) as never,
    computer: {
      info: async () => ({ platform: 'darwin', missing: [], locked: false }),
      apps: async () => [{ id: 'com.apple.Numbers', name: 'Numbers', pid: 7 }],
    } as never,
  })
  const s = await startPitterServer({
    dataDir,
    sessionToken: TOKEN,
    port: 0,
    externalPort: 0,
    tailscale: async (a) => (a[0] === 'status' ? JSON.stringify({ Self: { DNSName: 'mac.tail1.ts.net.' } }) : ''),
    orca: fake.deps,
    log: () => {},
  })
  close = s.close
  const ask = async <T>(base: string, method: string, path: string, body: unknown, headers: Record<string, string>) => {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return { status: r.status, body: (await r.json().catch(() => ({}))) as T }
  }
  const ui = <T = unknown>(method: string, path: string, body?: unknown, token = TOKEN) =>
    ask<T>(s.url, method, path, body, { authorization: `Bearer ${token}` })
  const cliToken = (JSON.parse(readFileSync(join(dataDir, 'cli.json'), 'utf8')) as { token: string }).token
  const { id: hostId } = (await ui<{ id: string }>('POST', '/api/v1/hosts/local', { name: 'mac' })).body
  await vi.waitFor(() => expect(fake.statusSubs.length).toBeGreaterThan(0))
  const agents = (ids: string[]) =>
    fake.statusSubs[0]!.sink.onSnapshot(
      ids.map((sessionId) => ({
        hostId,
        sessionId,
        worktreeId: 'w',
        agent: 'claude',
        status: 'working' as const,
        title: 'Table chat',
        updatedAt: 1,
      })),
    )
  agents(['s1'])
  const { body: remote } = await ui<RemoteStatus>('PATCH', '/api/v1/remote', { enabled: true })
  const { body: code } = await ui<{ code: string }>('POST', '/api/v1/remote/code')
  const ext = `http://127.0.0.1:${remote.port}`
  const r = await fetch(`${ext}/api/v1/pair`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: code.code, name: 'iPhone' }),
  })
  const cookie = r.headers.get('set-cookie')!.split(';')[0]!
  const phone = <T = unknown>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
    ask<T>(ext, method, path, body, { cookie, ...headers })
  const cli = <T = { message: string }>(path: string, body: object) => ui<T>('POST', `/cli/v1${path}`, body, cliToken)
  const want = (timeoutMs = 20) =>
    cli<CliComputerUsed>('/computer/use', { me: 's1', app: 'Numbers', reason: 'tidy the table', timeoutMs })
  return { s, fake, ui, phone, cli, want, cliToken, hostId, ext, cookie, agents }
}

const latest = (w: { ofType(t: 'computer.changed'): ComputerSnapshot[] }) => w.ofType('computer.changed').at(-1)

test('turned on in settings, the card goes to the screen and the phone and is answered on the phone; the command token cannot answer', async () => {
  const t = await server()
  const path = `/api/v1/hosts/${t.hostId}/computer`
  expect((await t.ui<HostComputer>('GET', path)).body).toEqual({ on: false })
  expect((await t.want()).status).toBe(403)
  expect(await t.ui<HostComputer>('POST', path, {})).toEqual({ status: 200, body: { on: true } })

  const w = await screen(t.s.url)
  const seen: ComputerSnapshot[] = []
  const p = new WebSocket(`${t.ext.replace('http', 'ws')}/api/v1/ws`, { headers: { cookie: t.cookie, origin: t.ext } })
  p.on('message', (m) => {
    const x = JSON.parse(String(m)) as { type: string } & ComputerSnapshot
    if (x.type === 'computer.changed') seen.push(x)
  })
  await vi.waitFor(() => expect(seen).toMatchObject([{ asks: [], uses: [] }]))

  const going = t.want(5000)
  const ask = await vi.waitFor(() => {
    const a = latest(w)?.asks[0]
    if (!a) throw new Error('no card')
    return a
  })
  expect(ask).toMatchObject({ kind: 'use', app: { name: 'Numbers' }, session: { hostId: t.hostId, sessionId: 's1' } })
  await vi.waitFor(() => expect(seen.at(-1)!.asks).toHaveLength(1))

  const answer = `/api/v1/computer/asks/${ask.id}/answer`
  expect((await t.ui('POST', answer, { allow: true }, t.cliToken)).status).toBe(401)
  expect((await t.cli(answer, { allow: true })).status).toBe(404)
  expect((await t.phone('POST', answer, { allow: 'yes' })).status).toBe(400)
  expect((await t.phone('POST', answer, { allow: true })).status).toBe(200)
  expect((await going).body.state).toBe('allowed')
  expect((await t.phone('POST', answer, { allow: true })).status).toBe(404)
  await vi.waitFor(() => expect(latest(w)).toMatchObject({ asks: [], uses: [{ state: 'allowed' }] }))

  const stop = { hostId: t.hostId, sessionId: 's1' }
  expect((await t.phone('POST', '/api/v1/computer/stop', stop)).status).toBe(200)
  await vi.waitFor(() => expect(latest(w)).toMatchObject({ asks: [], uses: [] }))
  const r = await t.cli('/computer/read', { me: 's1', app: 'Numbers', shot: false })
  expect(r).toMatchObject({ status: 403 })
  expect(r.body.message).toContain('stopped')
  w.ws.close()
  p.close()
})

test('a refusal is changed to allowed on the screen', async () => {
  const t = await server()
  await t.ui('POST', `/api/v1/hosts/${t.hostId}/computer`, {})
  const w = await screen(t.s.url)
  await t.want()
  const { id } = await vi.waitFor(() => latest(w)!.asks[0]!)
  await t.ui('POST', `/api/v1/computer/asks/${id}/answer`, { allow: false })
  expect((await t.want()).status).toBe(403)
  const use = await vi.waitFor(() => latest(w)!.uses[0]!)
  expect(use.state).toBe('denied')
  expect((await t.ui('POST', `/api/v1/computer/uses/${use.id}/permit`)).status).toBe(200)
  expect((await t.want()).body.state).toBe('allowed')
  w.ws.close()
})

test('a phone has to open the lock to see and change the device switch', async () => {
  const t = await server()
  const path = `/api/v1/hosts/${t.hostId}/computer`
  for (const m of ['GET', 'POST', 'DELETE'])
    expect(await t.phone(m, path, m === 'GET' ? undefined : {}), m).toMatchObject({
      status: 403,
      body: { code: 'locked' },
    })
  expect((await t.ui<HostComputer>('GET', path)).body).toEqual({ on: false })

  await t.ui('PUT', '/api/v1/admin-lock/pin', { pin: '482913' })
  const { body } = await t.phone<Unlocked>('POST', '/api/v1/unlock/pin', { pin: '482913' })
  const unlocked = { [UNLOCK_HEADER]: body.token }
  expect(await t.phone('POST', path, {}, unlocked)).toEqual({ status: 200, body: { on: true } })
  expect((await t.ui<HostComputer>('GET', path)).body).toEqual({ on: true })
  expect(await t.phone('DELETE', path, undefined, unlocked)).toEqual({ status: 200, body: {} })
  expect(await t.phone('GET', path, undefined, unlocked)).toEqual({ status: 200, body: { on: false } })
})

test('a settings error is told by code, and turning it off ends the permission', async () => {
  const t = await server()
  const path = `/api/v1/hosts/${t.hostId}/computer`
  expect((await t.ui('GET', '/api/v1/hosts/none/computer')).status).toBe(404)
  expect((await t.ui('POST', path, { code: 3 })).status).toBe(400)
  await t.ui('POST', path, {})
  const w = await screen(t.s.url)
  await t.want()
  await vi.waitFor(() => expect(latest(w)!.asks).toHaveLength(1))
  expect(await t.ui('DELETE', path)).toEqual({ status: 200, body: {} })
  await vi.waitFor(() => expect(latest(w)!.asks).toEqual([]))
  w.ws.close()
})

test('closing the chat removes the card, and nothing is sent again when nothing changed', async () => {
  const t = await server()
  await t.ui('POST', `/api/v1/hosts/${t.hostId}/computer`, {})
  const w = await screen(t.s.url)
  await t.want()
  await vi.waitFor(() => expect(latest(w)!.asks).toHaveLength(1))
  const n = w.ofType('computer.changed').length
  t.agents(['s1', 's2'])
  await vi.waitFor(() => expect(w.ofType('agents.changed').at(-1)!.sessions).toHaveLength(2))
  expect(w.ofType('computer.changed')).toHaveLength(n)
  t.agents(['s2'])
  await vi.waitFor(() => expect(latest(w)!.asks).toEqual([]))
  w.ws.close()
})

test('one alert per card, holding the chat to open when tapped', async () => {
  const t = await server()
  await t.ui('POST', `/api/v1/hosts/${t.hostId}/computer`, {})
  const w = await screen(t.s.url)
  await t.want()
  await t.want()
  await vi.waitFor(() => expect(w.ofType('alert')).toHaveLength(1))
  expect(w.ofType('alert')[0]!.alert).toMatchObject({
    kind: 'needsYou',
    name: 'Table chat',
    ask: 'use',
    chat: { hostId: t.hostId, sessionId: 's1' },
  })
  expect(JSON.stringify(w.ofType('alert'))).not.toContain('"tidy the table"')
  w.ws.close()
})
