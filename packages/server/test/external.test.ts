import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RemoteStatus } from '@krill/protocol'
import { afterEach, expect, test } from 'vitest'
import WebSocket from 'ws'
import { startKrillServer } from '../src/index.js'
import { fakeOrca } from './fake-orca.js'
import { TOKEN } from './helpers.js'

let close: (() => Promise<void>) | undefined
afterEach(async () => {
  await close?.()
  close = undefined
})

async function start(tailscale: 'ok' | 'missing' = 'ok') {
  const runs: string[][] = []
  const server = await startKrillServer({
    dataDir: mkdtempSync(join(tmpdir(), 'krill-ext-')),
    sessionToken: TOKEN,
    port: 0,
    externalPort: 0,
    orca: fakeOrca().deps,
    log: () => {},
    tailscale:
      tailscale === 'missing'
        ? null
        : async (args) => {
            runs.push(args)
            return args[0] === 'status' ? JSON.stringify({ Self: { DNSName: 'mac.tail1.ts.net.' } }) : ''
          },
  })
  close = server.close
  const local = (path: string, init: RequestInit = {}) =>
    fetch(`${server.url}${path}`, {
      ...init,
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json', ...init.headers },
    })
  const enable = async () => {
    const r = await local('/api/v1/remote', { method: 'PATCH', body: JSON.stringify({ enabled: true }) })
    return (await r.json()) as RemoteStatus
  }
  return { server, runs, local, enable }
}

async function pair(t: Awaited<ReturnType<typeof start>>, ext: string) {
  const { code } = (await (await t.local('/api/v1/remote/code', { method: 'POST' })).json()) as { code: string }
  const r = await fetch(`${ext}/api/v1/pair`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code, name: 'iPhone' }),
  })
  return { r, cookie: (r.headers.get('set-cookie') ?? '').split(';')[0]! }
}

function connect(url: string, headers: Record<string, string>) {
  return new Promise<{ ws: WebSocket; status: 'open' } | { status: number }>((resolve) => {
    const ws = new WebSocket(url, { headers })
    ws.once('open', () => resolve({ ws, status: 'open' }))
    ws.once('unexpected-response', (_q, res) => resolve({ status: res.statusCode ?? 0 }))
    ws.once('error', () => resolve({ status: -1 }))
  })
}

test('enable runs tailscale serve on 47843 only and reports url', async () => {
  const t = await start()
  const s = await t.enable()
  expect(s).toMatchObject({ enabled: true, tailscale: 'ok', url: 'https://mac.tail1.ts.net:47843' })
  expect(t.runs).toContainEqual(['serve', '--bg', '--https=47843', `http://127.0.0.1:${s.port}`])
  await t.local('/api/v1/remote', { method: 'PATCH', body: JSON.stringify({ enabled: false }) })
  expect(t.runs.at(-1)).toEqual(['serve', '--https=47843', 'off'])
})

test('external port rejects session token', async () => {
  const t = await start()
  const { port } = await t.enable()
  const ext = `http://127.0.0.1:${port}`
  expect((await fetch(`${ext}/api/v1/hosts`, { headers: { authorization: `Bearer ${TOKEN}` } })).status).toBe(401)
  expect(await connect(`ws://127.0.0.1:${port}/api/v1/ws?token=${TOKEN}`, { origin: ext })).toEqual({ status: 401 })
  // 웹 파일과 등록 화면은 인증 없이 준다(webRoot가 없는 시험에서는 404).
  expect((await fetch(`${ext}/api/v1/whoami`)).status).toBe(401)
})

test('claim sets httpOnly secure cookie and device can use api', async () => {
  const t = await start()
  const { port } = await t.enable()
  const ext = `http://127.0.0.1:${port}`
  const { r, cookie } = await pair(t, ext)
  expect(r.status).toBe(200)
  // 등록 응답도 whoami와 같다(폰 크기 안내 문구가 바로 맞게).
  expect(await r.json()).toEqual({ kind: 'device', deviceName: 'iPhone', keepPhoneSize: false, restoreMinutes: 5 })
  const set = r.headers.get('set-cookie') ?? ''
  expect(set).toMatch(/krill_device=/)
  expect(set).toMatch(/HttpOnly/)
  expect(set).toMatch(/Secure/)
  expect(set).toMatch(/SameSite=Strict/)
  expect((await fetch(`${ext}/api/v1/hosts`, { headers: { cookie } })).status).toBe(200)
  expect(await (await fetch(`${ext}/api/v1/whoami`, { headers: { cookie } })).json()).toEqual({
    kind: 'device',
    deviceName: 'iPhone',
    keepPhoneSize: false,
    restoreMinutes: 5,
  })
  expect(await (await t.local('/api/v1/whoami')).json()).toEqual({ kind: 'local' })
  // 원격 설정·기기 관리는 로컬 창에서만 한다.
  expect((await fetch(`${ext}/api/v1/devices`, { headers: { cookie } })).status).toBe(404)
})

test('ws on external port needs device cookie and same origin', async () => {
  const t = await start()
  const { port } = await t.enable()
  const ext = `http://127.0.0.1:${port}`
  const { cookie } = await pair(t, ext)
  const url = `ws://127.0.0.1:${port}/api/v1/ws`
  expect(await connect(url, { origin: ext })).toEqual({ status: 401 })
  expect(await connect(url, { origin: 'https://evil.example', cookie })).toEqual({ status: 403 })
  const ok = await connect(url, { origin: 'https://mac.tail1.ts.net:47843', cookie })
  expect(ok.status).toBe('open')
  if (ok.status === 'open') ok.ws.close()
})

test('revoked device is rejected and its socket closes', async () => {
  const t = await start()
  const { port } = await t.enable()
  const ext = `http://127.0.0.1:${port}`
  const { cookie } = await pair(t, ext)
  const ok = await connect(`ws://127.0.0.1:${port}/api/v1/ws`, { origin: ext, cookie })
  if (ok.status !== 'open') throw new Error('열리지 않음')
  const closed = new Promise((r) => ok.ws.once('close', r))
  const [d] = (await (await t.local('/api/v1/devices')).json()) as { id: string }[]
  expect((await t.local(`/api/v1/devices/${d!.id}`, { method: 'DELETE' })).status).toBe(200)
  await closed
  expect((await fetch(`${ext}/api/v1/hosts`, { headers: { cookie } })).status).toBe(401)
})

test('missing tailscale reports missing and keeps local working', async () => {
  const t = await start('missing')
  const s = await t.enable()
  expect(s).toMatchObject({ enabled: true, tailscale: 'missing' })
  expect((await t.local('/api/v1/hosts')).status).toBe(200)
})
