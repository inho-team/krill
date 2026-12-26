import type { AppPaired, DeviceSummary } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { connect, pair, start } from './external-fixture.js'
import { TOKEN } from './helpers.js'

type Started = Awaited<ReturnType<typeof start>>

async function code(t: Started): Promise<string> {
  const r = await t.local('/api/v1/remote/code', { method: 'POST' })
  return ((await r.json()) as { code: string }).code
}

async function claimApp(t: Started, ext: string, headers: Record<string, string> = {}) {
  return fetch(`${ext}/api/v1/pair`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ code: await code(t), name: 'my phone', client: 'app' }),
  })
}

async function opened(log?: (line: string) => void) {
  const t = await start('ok', undefined, log ? { log } : {})
  const { port } = await t.enable()
  return { t, ext: `http://127.0.0.1:${port}`, ws: `ws://127.0.0.1:${port}/api/v1/ws` }
}

const bearer = (token: string) => ({ authorization: `Bearer ${token}` })

test('app claim returns the token in the body without a cookie', async () => {
  const lines: string[] = []
  const { t, ext } = await opened((l) => lines.push(l))
  const r = await claimApp(t, ext)
  expect(r.status).toBe(200)
  expect(r.headers.get('set-cookie')).toBeNull()
  expect(r.headers.get('cache-control')).toBe('no-store')
  const { token, ...who } = (await r.json()) as AppPaired
  expect(who).toEqual({ kind: 'device', deviceName: 'my phone', keepPhoneSize: false, restoreMinutes: 5, appApi: 1 })
  expect(token.length).toBeGreaterThan(40)
  expect(lines.some((l) => l.includes('device registered (app)'))).toBe(true)
  expect(lines.join('\n')).not.toContain(token)
})

test('web claim never puts the token in the body', async () => {
  const { t, ext } = await opened()
  const { r, cookie } = await pair(t, ext)
  expect(cookie).toMatch(/^pitter_device=/)
  expect(await r.json()).not.toHaveProperty('token')
})

test('app claim from a web page is refused and keeps the code usable', async () => {
  const { t, ext } = await opened()
  const once = await code(t)
  const claim = (headers: Record<string, string>) =>
    fetch(`${ext}/api/v1/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ code: once, name: 'phone', client: 'app' }),
    })
  expect((await claim({ origin: ext })).status).toBe(403)
  expect((await claim({ origin: 'https://evil.example' })).status).toBe(403)
  expect((await claim({})).status).toBe(200)
})

test('bearer opens http and ws, and a wrong bearer does not fall back to the cookie', async () => {
  const { t, ext, ws } = await opened()
  const { cookie } = await pair(t, ext)
  const { token } = (await (await claimApp(t, ext)).json()) as AppPaired
  expect((await fetch(`${ext}/api/v1/hosts`, { headers: bearer(token) })).status).toBe(200)
  for (const authorization of ['Bearer wrong', 'Bearer ', 'Basic abc', token])
    expect((await fetch(`${ext}/api/v1/hosts`, { headers: { authorization, cookie } })).status).toBe(401)
  expect((await fetch(`${ext}/api/v1/hosts`, { headers: { cookie } })).status).toBe(200)

  // Both platforms send the address they connect to as the origin. A connection without an origin is accepted too.
  for (const headers of [bearer(token), { ...bearer(token), origin: ext }]) {
    const ok = await connect(ws, headers)
    expect(ok.status).toBe('open')
    if (ok.status === 'open') ok.ws.close()
  }
  expect(await connect(ws, { ...bearer('wrong'), cookie })).toEqual({ status: 401 })
  expect(await connect(ws, { ...bearer(token), origin: 'https://evil.example' })).toEqual({ status: 403 })
  expect(await connect(`${ws}?token=${token}`, {})).toEqual({ status: 401 })
})

test('session token as bearer is rejected on the external ws', async () => {
  const { ws } = await opened()
  expect(await connect(ws, bearer(TOKEN))).toEqual({ status: 401 })
})

test('revoking from the computer closes the app socket with 4401', async () => {
  const { t, ext, ws } = await opened()
  const { token } = (await (await claimApp(t, ext)).json()) as AppPaired
  const ok = await connect(ws, bearer(token))
  if (ok.status !== 'open') throw new Error('did not open')
  const closed = new Promise<number>((r) => ok.ws.once('close', (c) => r(c)))
  const [d] = (await (await t.local('/api/v1/devices')).json()) as DeviceSummary[]
  await t.local(`/api/v1/devices/${d!.id}`, { method: 'DELETE' })
  expect(await closed).toBe(4401)
  const r = await fetch(`${ext}/api/v1/whoami`, { headers: bearer(token) })
  expect(r.status).toBe(401)
  expect(await r.json()).toMatchObject({ code: 'unauthorized' })
})

test('app can revoke itself without the admin lock and leaves other devices', async () => {
  const { t, ext, ws } = await opened()
  const { cookie } = await pair(t, ext)
  const { token } = (await (await claimApp(t, ext)).json()) as AppPaired
  const ok = await connect(ws, bearer(token))
  if (ok.status !== 'open') throw new Error('did not open')
  const closed = new Promise<number>((r) => ok.ws.once('close', (c) => r(c)))
  expect((await fetch(`${ext}/api/v1/pair`, { method: 'DELETE' })).status).toBe(401)
  expect((await fetch(`${ext}/api/v1/pair`, { method: 'DELETE', headers: bearer(token) })).status).toBe(200)
  expect(await closed).toBe(4401)
  expect((await fetch(`${ext}/api/v1/hosts`, { headers: bearer(token) })).status).toBe(401)
  expect((await fetch(`${ext}/api/v1/hosts`, { headers: { cookie } })).status).toBe(200)
  const left = (await (await t.local('/api/v1/devices')).json()) as DeviceSummary[]
  expect(left.map((d) => d.name)).toEqual(['iPhone'])
})
