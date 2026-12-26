import { mkdtempSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CloudflareStatus, PairCode } from '@pitter/protocol'
import { afterEach, expect, test } from 'vitest'
import WebSocket from 'ws'
import type { Cloudflared, CloudflaredState } from '../src/remote/cloudflared.js'
import { startPitterServer } from '../src/index.js'
import { accessJwt, accessKey } from './access-fixture.js'
import { fakeOrca } from './fake-orca.js'
import { TOKEN } from './helpers.js'

const TEAM = 'myteam'
const AUD = 'f'.repeat(64)
const TUNNEL = 'eyJhIjoiMTIzNDU2Nzg5MCIsInQiOiJhYmMiLCJzIjoieHl6In0='
const key = accessKey('k1')
const goodJwt = () =>
  accessJwt(key, {
    iss: `https://${TEAM}.cloudflareaccess.com`,
    aud: [AUD],
    exp: Math.floor(Date.now() / 1000) + 600,
    nbf: Math.floor(Date.now() / 1000) - 5,
  })

let close: (() => Promise<void>) | undefined
afterEach(async () => {
  await close?.()
  close = undefined
})

function fakeCloudflared() {
  const calls: string[] = []
  let state: CloudflaredState = 'off'
  const cf: Cloudflared = {
    start: (t) => {
      calls.push(`start:${t}`)
      state = 'ok'
    },
    stop: async () => {
      calls.push('stop')
      state = 'off'
    },
    status: () => ({ state }),
  }
  return { cf, calls }
}

async function start(dataDir = mkdtempSync(join(tmpdir(), 'krill-cf-')), cloudflarePort = 0) {
  const fake = fakeCloudflared()
  const certs: string[] = []
  const server = await startPitterServer({
    dataDir,
    sessionToken: TOKEN,
    port: 0,
    externalPort: 0,
    cloudflarePort,
    orca: fakeOrca().deps,
    log: () => {},
    tailscale: null,
    cloudflared: fake.cf,
    accessFetch: (async (url: string) => {
      certs.push(url)
      return Response.json({ keys: [key.jwk] })
    }) as unknown as typeof fetch,
  })
  close = server.close
  const local = (path: string, init: RequestInit = {}) =>
    fetch(`${server.url}${path}`, {
      ...init,
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json', ...init.headers },
    })
  const patch = async (body: unknown) => {
    const r = await local('/api/v1/remote/cloudflare', { method: 'PATCH', body: JSON.stringify(body) })
    return { status: r.status, body: (await r.json()) as CloudflareStatus & { message?: string } }
  }
  return { server, local, patch, fake, certs, dataDir }
}

const all = { hostname: 'https://Krill.Example.com/', team: TEAM, aud: AUD, token: TUNNEL }

test('is off at first and does not turn on with missing fields', async () => {
  const t = await start()
  const s = (await (await t.local('/api/v1/remote/cloudflare')).json()) as CloudflareStatus
  expect(s).toEqual({ enabled: false, tokenSet: false, state: 'off' })
  const r = await t.patch({ enabled: true, hostname: 'krill.example.com' })
  expect(r.status).toBe(400)
  expect(t.fake.calls).toEqual([])
})

test('saves the settings and does not give out the tunnel token in responses', async () => {
  const t = await start()
  const r = await t.patch(all)
  expect(r.status).toBe(200)
  expect(r.body).toEqual({
    enabled: false,
    hostname: 'krill.example.com',
    team: TEAM,
    aud: AUD,
    tokenSet: true,
    state: 'off',
  })
  expect(JSON.stringify(r.body)).not.toContain(TUNNEL)
  expect((await t.patch({ hostname: 'not a host' })).status).toBe(400)
  expect((await t.patch({ token: TUNNEL, extra: 1 })).status).toBe(400)
})

test('turning it on opens its own port and starts cloudflared with the token; turning it off brings both down', async () => {
  const t = await start()
  const r = await t.patch({ ...all, enabled: true })
  expect(r.body).toMatchObject({
    enabled: true,
    state: 'ok',
    url: 'https://krill.example.com',
    port: expect.any(Number),
  })
  expect(t.fake.calls).toEqual([`start:${TUNNEL}`])
  const port = r.body.port!
  expect((await fetch(`http://127.0.0.1:${port}/api/v1/whoami`)).status).toBe(403)
  const off = await t.patch({ enabled: false })
  expect(off.body).toMatchObject({ enabled: false, state: 'off' })
  expect(off.body.port).toBeUndefined()
  expect(t.fake.calls).toEqual([`start:${TUNNEL}`, 'stop'])
  await expect(fetch(`http://127.0.0.1:${port}/api/v1/whoami`)).rejects.toThrow()
})

test('403 without an Access JWT, registration only with just the JWT, and the API only with both', async () => {
  const t = await start()
  const { port } = (await t.patch({ ...all, enabled: true })).body
  const cf = `http://127.0.0.1:${port}`
  const jwt = { 'cf-access-jwt-assertion': goodJwt() }
  expect((await fetch(`${cf}/api/v1/hosts`, { headers: jwt })).status).toBe(401)
  const bad = accessJwt(key, { iss: 'https://evil.cloudflareaccess.com', aud: [AUD], exp: 9e9 })
  expect((await fetch(`${cf}/api/v1/hosts`, { headers: { 'cf-access-jwt-assertion': bad } })).status).toBe(403)

  const code = (await (await t.local('/api/v1/remote/code', { method: 'POST' })).json()) as PairCode
  // Without Tailscale, the address of the registration code is the Cloudflare address.
  expect(code.url).toBe(`https://krill.example.com/pair?code=${code.code}`)
  const noJwt = await fetch(`${cf}/api/v1/pair`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: code.code, name: 'Pixel' }),
  })
  expect(noJwt.status).toBe(403)
  const paired = await fetch(`${cf}/api/v1/pair`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...jwt },
    body: JSON.stringify({ code: code.code, name: 'Pixel' }),
  })
  expect(paired.status).toBe(200)
  const cookie = (paired.headers.get('set-cookie') ?? '').split(';')[0]!
  expect((await fetch(`${cf}/api/v1/hosts`, { headers: { ...jwt, cookie } })).status).toBe(200)
  expect((await fetch(`${cf}/api/v1/hosts`, { headers: { cookie } })).status).toBe(403)
  // The settings API exists only in the local window.
  expect((await fetch(`${cf}/api/v1/remote/cloudflare`, { headers: { ...jwt, cookie } })).status).not.toBe(200)
  // The certs come only from the configured team.
  expect(new Set(t.certs)).toEqual(new Set([`https://${TEAM}.cloudflareaccess.com/cdn-cgi/access/certs`]))

  const ws = (headers: Record<string, string>) =>
    new Promise<number | 'open'>((resolve) => {
      const s = new WebSocket(`ws://127.0.0.1:${port}/api/v1/ws`, { headers })
      s.once('open', () => {
        s.close()
        resolve('open')
      })
      s.once('unexpected-response', (_q, res) => resolve(res.statusCode ?? 0))
      s.once('error', () => resolve(-1))
    })
  expect(await ws({ cookie, origin: 'https://krill.example.com' })).toBe(403)
  expect(await ws({ ...jwt, cookie, origin: 'https://evil.example.com' })).toBe(403)
  expect(await ws({ ...jwt, cookie, origin: 'https://krill.example.com' })).toBe('open')
})

test('settings that were on open again as they were after a restart', async () => {
  const t = await start()
  await t.patch({ ...all, enabled: true })
  await close!()
  close = undefined
  const again = await start(t.dataDir)
  const s = (await (await again.local('/api/v1/remote/cloudflare')).json()) as CloudflareStatus
  expect(s).toMatchObject({ enabled: true, state: 'ok', tokenSet: true })
  expect(again.fake.calls).toEqual([`start:${TUNNEL}`])
})

test('changing the token while on starts it again with the new token', async () => {
  const t = await start()
  await t.patch({ ...all, enabled: true })
  const next = `${TUNNEL.slice(0, -1)}x`
  await t.patch({ token: next })
  expect(t.fake.calls).toEqual([`start:${TUNNEL}`, `start:${next}`])
})

const wsStatus = (port: number, headers: Record<string, string>) =>
  new Promise<number | 'open'>((resolve) => {
    const s = new WebSocket(`ws://127.0.0.1:${port}/api/v1/ws`, { headers })
    s.once('open', () => {
      s.close()
      resolve('open')
    })
    s.once('unexpected-response', (_q, res) => resolve(res.statusCode ?? 0))
    s.once('error', () => resolve(-1))
  })

test('a JWT header that is not an object gives 403 on both HTTP and WS, and the server keeps running', async () => {
  const t = await start()
  const { port } = (await t.patch({ ...all, enabled: true })).body
  const n = Buffer.from('null').toString('base64url')
  const h = { 'cf-access-jwt-assertion': `${n}.${n}.x` }
  expect((await fetch(`http://127.0.0.1:${port}/api/v1/whoami`, { headers: h })).status).toBe(403)
  expect(await wsStatus(port!, { ...h, origin: 'https://krill.example.com' })).toBe(403)
  expect((await t.local('/api/v1/remote/cloudflare')).status).toBe(200)
})

test('reports the error as a JSON status when the port cannot be opened', async () => {
  const busy = createServer()
  await new Promise<void>((r) => busy.listen(0, '127.0.0.1', () => r()))
  const taken = (busy.address() as { port: number }).port
  try {
    const t = await start(undefined, taken)
    const r = await t.patch({ ...all, enabled: true })
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ enabled: true, state: 'error', error: expect.stringContaining('EADDRINUSE') })
    expect(t.fake.calls).toEqual([])
  } finally {
    busy.close()
  }
})

test('when turning on and off overlap, it ends up off as the last request said', async () => {
  const t = await start()
  await t.patch(all)
  const [on, off] = await Promise.all([t.patch({ enabled: true }), t.patch({ enabled: false })])
  expect(on.status).toBe(200)
  expect(off.body).toMatchObject({ enabled: false, state: 'off' })
  const s = (await (await t.local('/api/v1/remote/cloudflare')).json()) as CloudflareStatus
  expect(s.port).toBeUndefined()
  expect(t.fake.calls.at(-1)).toBe('stop')
})

test('a failed validation tells which field is wrong', async () => {
  const t = await start()
  const r = await t.patch({ aud: 'short' })
  expect(r.status).toBe(400)
  expect(r.body).toMatchObject({ code: 'bad_request', field: 'aud' })
})

async function pairOn(t: Awaited<ReturnType<typeof start>>, port: number) {
  const code = (await (await t.local('/api/v1/remote/code', { method: 'POST' })).json()) as PairCode
  const r = await fetch(`http://127.0.0.1:${port}/api/v1/pair`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-access-jwt-assertion': goodJwt() },
    body: JSON.stringify({ code: code.code, name: 'Pixel' }),
  })
  return (r.headers.get('set-cookie') ?? '').split(';')[0]!
}

test('revoking a device also closes its WebSocket on the Cloudflare port with 4401', async () => {
  const t = await start()
  const { port } = (await t.patch({ ...all, enabled: true })).body
  const cookie = await pairOn(t, port!)
  const s = new WebSocket(`ws://127.0.0.1:${port}/api/v1/ws`, {
    headers: { cookie, origin: 'https://krill.example.com', 'cf-access-jwt-assertion': goodJwt() },
  })
  await new Promise((r) => s.once('open', r))
  const closed = new Promise<number>((r) => s.once('close', (code) => r(code)))
  const devices = (await (await t.local('/api/v1/devices')).json()) as { id: string }[]
  await t.local(`/api/v1/devices/${devices[0]!.id}`, { method: 'DELETE' })
  expect(await closed).toBe(4401)
})

test('changing the team or AUD while on verifies with the new values', async () => {
  const t = await start()
  const { port } = (await t.patch({ ...all, enabled: true })).body
  const cf = `http://127.0.0.1:${port}/api/v1/whoami`
  // 401 means it passed Access but has no device cookie.
  expect((await fetch(cf, { headers: { 'cf-access-jwt-assertion': goodJwt() } })).status).toBe(401)
  await t.patch({ team: 'otherteam', aud: 'e'.repeat(64) })
  expect((await fetch(cf, { headers: { 'cf-access-jwt-assertion': goodJwt() } })).status).toBe(403)
  const other = accessJwt(key, {
    iss: 'https://otherteam.cloudflareaccess.com',
    aud: ['e'.repeat(64)],
    exp: Math.floor(Date.now() / 1000) + 600,
  })
  expect((await fetch(cf, { headers: { 'cf-access-jwt-assertion': other } })).status).toBe(401)
  expect(t.certs).toContain('https://otherteam.cloudflareaccess.com/cdn-cgi/access/certs')
})

test('even with a valid Bearer from the app, HTTP and WS both give 403 without an Access login', async () => {
  const t = await start()
  const { port } = (await t.patch({ ...all, enabled: true })).body
  const { code } = (await (await t.local('/api/v1/remote/code', { method: 'POST' })).json()) as PairCode
  const access = { 'cf-access-jwt-assertion': goodJwt() }
  const paired = await fetch(`http://127.0.0.1:${port}/api/v1/pair`, {
    method: 'POST',
    headers: { ...access, 'content-type': 'application/json' },
    body: JSON.stringify({ code, name: 'phone', client: 'app' }),
  })
  const { token } = (await paired.json()) as { token: string }
  const bearer = { authorization: `Bearer ${token}` }
  const who = (headers: Record<string, string>) =>
    fetch(`http://127.0.0.1:${port}/api/v1/whoami`, { headers }).then((r) => r.status)
  expect(await who({ ...bearer, ...access })).toBe(200)
  expect(await who(bearer)).toBe(403)
  expect(await wsStatus(port!, bearer)).toBe(403)
})

test('the pairing QR address is chosen only from connection paths that are enabled', async () => {
  const t = await start()
  const issue = (route: string) => t.local('/api/v1/remote/code?route=' + encodeURIComponent(route), { method: 'POST' })
  expect((await issue('cloudflare')).status).toBe(400)
  await t.patch({ ...all, enabled: true })
  const code = (await (await issue('cloudflare')).json()) as PairCode
  expect(code.url).toBe('https://krill.example.com/pair?code=' + code.code)
  expect((await issue('tailscale')).status).toBe(400)
  expect((await issue('https://example.org')).status).toBe(400)
})
