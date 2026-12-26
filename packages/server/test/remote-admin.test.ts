import { createHash } from 'node:crypto'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CUT_HEADER, UNLOCK_HEADER, type CloudflareStatus, type HostSummary, type Unlocked } from '@pitter/protocol'
import { Hono } from 'hono'
import { expect, onTestFinished, test, vi } from 'vitest'
import { mountLocked } from '../src/remote/admin-lock-routes.js'
import { createApi, mountHostAdminRoutes } from '../src/app/http.js'
import { accessJwt, accessKey } from './access-fixture.js'
import { pair, start } from './external-fixture.js'
import { fakeDaemon } from './fake-daemon.js'
import { TOKEN } from './helpers.js'

const PIN = '482913'
type Init = { method?: string; headers?: Record<string, string>; body?: string }

/** Turns on external access and registers one phone. */
async function phoneOf(t: Awaited<ReturnType<typeof start>>, ext: string, extra: Record<string, string> = {}) {
  const { cookie } = await pair(t, ext, extra)
  const call = (path: string, init: Init = {}) =>
    fetch(`${ext}/api/v1${path}`, {
      ...init,
      headers: { cookie, 'content-type': 'application/json', ...extra, ...init.headers },
    })
  const unlock = async () => {
    const r = await call('/unlock/pin', { method: 'POST', body: JSON.stringify({ pin: PIN }) })
    expect(r.status).toBe(200)
    const { token } = (await r.json()) as Unlocked
    return (path: string, init: Init = {}) =>
      call(path, { ...init, headers: { [UNLOCK_HEADER]: token, ...init.headers } })
  }
  return { call, unlock }
}
const setPin = (t: Awaited<ReturnType<typeof start>>) =>
  t.local('/api/v1/admin-lock/pin', { method: 'PUT', body: JSON.stringify({ pin: PIN }) })

async function setup(more: Parameters<typeof start>[2] = {}) {
  const t = await start('ok', undefined, more)
  const { port } = await t.enable()
  const ext = `http://127.0.0.1:${port}`
  expect((await setPin(t)).status).toBe(200)
  return { t, ext, ...(await phoneOf(t, ext)) }
}

test('the lock has to be opened only for deleting a worktree that has something to lose', async () => {
  const { t, call, unlock } = await setup()
  const remove = vi.spyOn(t.fake.deps, 'removeWorktree')
  t.fake.deps.listWorktrees = async () => ({
    truncated: false,
    worktrees: [{ id: 'wt-2', repoId: 'repo-1', branch: 'fix', path: '/p/fix', isMain: false }],
  })
  const host = (await (
    await t.local('/api/v1/hosts', { method: 'POST', body: JSON.stringify({ name: 'mac', pairingCode: 'x' }) })
  ).json()) as HostSummary
  const base = `/hosts/${host.id}/worktrees`
  const { token } = (await (await call(`${base}/removal?worktree=wt-2`)).json()) as { token: string }
  const ask = (force: boolean) => ({
    method: 'POST',
    body: JSON.stringify({ worktree: 'wt-2', token, deleteBranch: false, force }),
  })
  const refused = await call(`${base}/remove`, ask(true))
  expect([refused.status, ((await refused.json()) as { code: string }).code]).toEqual([403, 'locked'])
  expect(remove).not.toHaveBeenCalled()
  expect((await call(`${base}/remove`, ask(false))).status).toBe(200)
  expect((await (await unlock())(`${base}/remove`, ask(true))).status).toBe(200)
  expect(remove).toHaveBeenCalledTimes(2)
})

test('every admin route needs the lock to be opened', async () => {
  const { call, ext } = await setup()
  for (const [method, path] of [
    ['POST', '/hosts'],
    ['POST', '/hosts/local'],
    ['POST', '/hosts/h1/ports/stop'],
    ['POST', '/hosts/h1/cli-updates'],
    ['DELETE', '/hosts/h1'],
    ['GET', '/remote'],
    ['PATCH', '/remote'],
    ['POST', '/remote/code'],
    ['GET', '/devices'],
    ['DELETE', '/devices/x'],
    ['GET', '/remote/cloudflare'],
    ['PATCH', '/remote/cloudflare'],
    ['PUT', '/hosts/h1/daemon'],
    ['POST', '/hosts/h1/daemon/update'],
    ['PUT', '/hosts/h1/daemon/screen'],
    ['DELETE', '/hosts/h1/daemon'],
    ['GET', '/cli-devices'],
    ['POST', '/hosts/h1/cli'],
    ['PATCH', '/hosts/h1/cli'],
    ['DELETE', '/hosts/h1/cli'],
    ['GET', '/hosts/h1/computer'],
    ['POST', '/hosts/h1/computer'],
    ['DELETE', '/hosts/h1/computer'],
  ] as const) {
    const r = await call(path, { method })
    expect([method, path, r.status, ((await r.json()) as { code: string }).code]).toEqual([method, path, 403, 'locked'])
  }
  // What has nothing to do with the lock still works.
  expect((await call('/hosts')).status).toBe(200)
  // An unregistered device is not even told that there is a lock.
  expect((await fetch(`${ext}/api/v1/remote`)).status).toBe(401)
})

test('a route attached behind the lock is locked by itself, even a newly added one', async () => {
  const app = new Hono()
  let open = false
  mountLocked(
    app,
    (a) => {
      a.get('/new', (c) => c.text('ok'))
      a.all('/any/:id', (c) => c.text('ok'))
    },
    (_c, next) => (open ? next() : Promise.resolve(new Response('locked', { status: 403 }))),
  )
  const status = async () => [(await app.request('/new')).status, (await app.request('/any/1')).status]
  expect(await status()).toEqual([403, 403])
  open = true
  expect(await status()).toEqual([200, 200])
})

test('an unlocked phone registers a new device, and adds and deletes an orca device', async () => {
  const { call, unlock, ext } = await setup()
  const admin = await unlock()
  const { code, url } = (await (await admin('/remote/code', { method: 'POST' })).json()) as {
    code: string
    url: string
  }
  expect(url).toBe(`https://mac.tail1.ts.net:47843/pair?code=${code}`)
  const claim = await fetch(`${ext}/api/v1/pair`, { method: 'POST', body: JSON.stringify({ code, name: 'iPad' }) })
  expect(claim.status).toBe(200)
  expect(((await (await admin('/devices')).json()) as { name: string }[]).map((d) => d.name)).toEqual([
    'iPhone',
    'iPad',
  ])
  const body = JSON.stringify({ name: 'mini', pairingCode: 'orca://pair?x' })
  const host = (await (await admin('/hosts', { method: 'POST', body })).json()) as HostSummary
  expect((await admin(`/hosts/${host.id}`, { method: 'DELETE' })).status).toBe(200)
  // The token works only for that request.
  expect((await call('/devices')).status).toBe(403)
})

test('an unlocked phone updates the daemon', async () => {
  const FILE = '// new daemon'
  const daemonFile = join(mkdtempSync(join(tmpdir(), 'krill-app-')), 'daemon.mjs')
  writeFileSync(daemonFile, FILE)
  const daemon = await fakeDaemon()
  onTestFinished(() => daemon.stop())
  daemon.state.app = '000000000000'
  const { unlock } = await setup({ daemonFile })
  const admin = await unlock()
  const body = JSON.stringify({ name: 'win', pairingCode: 'orca://pair?x' })
  const { id } = (await (await admin('/hosts', { method: 'POST', body })).json()) as HostSummary
  const link = await admin(`/hosts/${id}/daemon`, { method: 'PUT', body: JSON.stringify({ code: daemon.codeText() }) })
  expect(link.status).toBe(200)
  await vi.waitFor(
    async () =>
      expect(((await (await admin('/hosts')).json()) as HostSummary[])[0]?.daemon).toMatchObject({
        state: 'connected',
        update: 'available',
      }),
    8000,
  )
  const result = admin(`/hosts/${id}/daemon/update`, { method: 'POST' })
  await vi.waitFor(() => expect(daemon.updates).toHaveLength(1), 8000)
  daemon.state.app = createHash('sha256').update(FILE).digest('hex').slice(0, 12)
  daemon.drop()
  expect((await result).status).toBe(200)
})

test('the unlock token alone, or on another device, does not work', async () => {
  const { t, ext, call } = await setup()
  const r = await call('/unlock/pin', { method: 'POST', body: JSON.stringify({ pin: PIN }) })
  const { token } = (await r.json()) as Unlocked
  expect((await fetch(`${ext}/api/v1/devices`, { headers: { [UNLOCK_HEADER]: token } })).status).toBe(401)
  const other = await phoneOf(t, ext)
  expect((await other.call('/devices', { headers: { [UNLOCK_HEADER]: token } })).status).toBe(403)
  expect((await call('/unlock', { method: 'DELETE' })).status).toBe(200)
  expect((await call('/devices', { headers: { [UNLOCK_HEADER]: token } })).status).toBe(403)
})

test('the PIN is set only in the Mac window, and a locked PIN is released only there too', async () => {
  const { t, call, unlock } = await setup()
  const admin = await unlock()
  for (const [method, path] of [
    ['GET', '/admin-lock'],
    ['PUT', '/admin-lock/pin'],
    ['DELETE', '/admin-lock/pin'],
    ['POST', '/admin-lock/devices/x/reset'],
  ] as const)
    expect((await admin(path, { method })).status).toBe(404)
  const tries = []
  for (let i = 0; i < 6; i++) {
    const r = await call('/unlock/pin', { method: 'POST', body: JSON.stringify({ pin: '000000' }) })
    expect(r.status).toBe(403)
    tries.push(((await r.json()) as { code: string }).code)
  }
  expect(tries).toEqual([...Array.from({ length: 5 }, () => 'pin_wrong'), 'pin_locked'])
  expect(await (await call('/unlock')).json()).toEqual({ pinSet: true, pinLocked: true, triesLeft: 0, passkey: false })
  const s = (await (await t.local('/api/v1/admin-lock')).json()) as { devices: { id: string; pinLocked: boolean }[] }
  expect(s.devices[0]!.pinLocked).toBe(true)
  await t.local(`/api/v1/admin-lock/devices/${s.devices[0]!.id}/reset`, { method: 'POST' })
  await unlock()
  expect((await t.local('/api/v1/admin-lock/pin', { method: 'PUT', body: '{"pin":"12ab"}' })).status).toBe(400)
  expect((await t.local('/api/v1/admin-lock/pin', { method: 'DELETE' })).status).toBe(200)
  const r = await call('/unlock/pin', { method: 'POST', body: JSON.stringify({ pin: PIN }) })
  expect(await r.json()).toMatchObject({ code: 'pin_not_set' })
})

const off = { method: 'PATCH', body: '{"enabled":false}' }
const sure = (i: Init) => ({ ...i, headers: { [CUT_HEADER]: '1' } })

test('when a phone attached over Tailscale turns that access off, it confirms first and disconnects after answering', async () => {
  const { t, unlock } = await setup()
  const admin = await unlock()
  const asked = await admin('/remote', off)
  expect([asked.status, await asked.json()]).toEqual([409, expect.objectContaining({ code: 'would_disconnect' })])
  expect(await (await admin('/remote')).json()).toMatchObject({ enabled: true })
  // A change that does not disconnect is not asked about.
  expect((await admin('/remote', { method: 'PATCH', body: '{"keepPhoneSize":true}' })).status).toBe(200)
  const r = await admin('/remote', sure(off))
  expect([r.status, await r.json()]).toEqual([200, expect.objectContaining({ enabled: false })])
  await vi.waitFor(async () => expect(await admin('/hosts').catch(() => 'closed')).toBe('closed'), 5000)
  expect(await (await t.local('/api/v1/remote')).json()).toMatchObject({ enabled: false })
  expect(t.runs.at(-1)).toEqual(['serve', '--https=47843', 'off'])
})

test('confirms only when a device revokes itself', async () => {
  const { t, ext, unlock } = await setup()
  await phoneOf(t, ext)
  const admin = await unlock()
  const [me, other] = (await (await admin('/devices')).json()) as { id: string }[]
  expect((await admin(`/devices/${other!.id}`, { method: 'DELETE' })).status).toBe(200)
  expect((await admin(`/devices/${me!.id}`, { method: 'DELETE' })).status).toBe(409)
  expect((await admin(`/devices/${me!.id}`, sure({ method: 'DELETE' }))).status).toBe(200)
  expect((await admin('/hosts')).status).toBe(401)
})

test('confirms when a phone attached over Cloudflare changes that access, and does not ask when it came another way', async () => {
  const TEAM = 'myteam'
  const AUD = 'f'.repeat(64)
  const key = accessKey('k1')
  const calls: string[] = []
  const { t } = await setup({
    cloudflarePort: 0,
    cloudflared: {
      start: () => void calls.push('start'),
      stop: async () => void calls.push('stop'),
      status: () => ({ state: 'ok' }),
    },
    accessFetch: (async () => Response.json({ keys: [key.jwk] })) as unknown as typeof fetch,
  })
  const saved = {
    hostname: 'krill.example.com',
    team: TEAM,
    aud: AUD,
    token: 'eyJhIjoiMTIzNDU2Nzg5MCIsInQiOiJhYmMiLCJzIjoieHl6In0=',
  }
  const on = { method: 'PATCH', body: JSON.stringify({ ...saved, enabled: true }) }
  const { port } = (await (await t.local('/api/v1/remote/cloudflare', on)).json()) as CloudflareStatus
  const sec = Math.floor(Date.now() / 1000)
  const jwt = accessJwt(key, { iss: `https://${TEAM}.cloudflareaccess.com`, aud: [AUD], exp: sec + 600, nbf: sec - 5 })
  const viaCf = await phoneOf(t, `http://127.0.0.1:${port}`, { 'cf-access-jwt-assertion': jwt })
  const admin = await viaCf.unlock()
  const change = (b: object) => ({ method: 'PATCH', body: JSON.stringify(b) })
  for (const b of [{ enabled: false }, { hostname: 'b.example.com' }, { team: 'other' }, { token: saved.token }])
    expect((await admin('/remote/cloudflare', change(b))).status).toBe(409)
  // The same value does not disconnect, so it does not ask. Turning Tailscale off has nothing to do with this access either.
  expect((await admin('/remote/cloudflare', change({ hostname: saved.hostname }))).status).toBe(200)
  expect((await admin('/remote', off)).status).toBe(200)
  const r = await admin('/remote/cloudflare', sure(change({ enabled: false })))
  expect([r.status, await r.json()]).toEqual([200, expect.objectContaining({ enabled: false })])
  await vi.waitFor(() => expect(calls.at(-1)).toBe('stop'), 5000)
  await t.enable()
  // A phone attached over Tailscale changes Cloudflare without confirming.
  const viaTs = await phoneOf(
    t,
    `http://127.0.0.1:${((await (await t.local('/api/v1/remote')).json()) as { port: number }).port}`,
  )
  expect((await (await viaTs.unlock())('/remote/cloudflare', change({ enabled: false }))).status).toBe(200)
})

test('the PIN and the unlock token are not left in the logs', async () => {
  const logs: string[] = []
  const { call } = await setup({ log: (l) => logs.push(l) })
  await call('/unlock/pin', { method: 'POST', body: '{"pin":"000000"}' })
  const { token } = (await (
    await call('/unlock/pin', { method: 'POST', body: JSON.stringify({ pin: PIN }) })
  ).json()) as Unlocked
  expect(logs.length).toBeGreaterThan(0)
  for (const secret of [PIN, '000000', token, TOKEN]) expect(logs.join('\n')).not.toContain(secret)
})

test('a page of another origin cannot touch the lock (locking it by entering wrong PINs on purpose)', async () => {
  const { call } = await setup()
  const body = JSON.stringify({ pin: '000000' })
  for (let i = 0; i < 6; i++) {
    const r = await call('/unlock/pin', { method: 'POST', body, headers: { origin: 'https://evil.example' } })
    expect([r.status, ((await r.json()) as { code: string }).code]).toEqual([403, 'forbidden'])
  }
  expect(await (await call('/unlock')).json()).toMatchObject({ pinLocked: false, triesLeft: 5 })
})

test('the routes for adding and deleting devices are in the admin API group too', () => {
  const admin = new Hono()
  mountHostAdminRoutes(admin, {} as never, () => {})
  expect(admin.routes.map((r) => `${r.method} ${r.path}`)).toEqual([
    'POST /api/v1/hosts',
    'POST /api/v1/hosts/local',
    'DELETE /api/v1/hosts/:id',
  ])
  // The common API outside the group has no route that changes the device list.
  const common = createApi({} as never, { auth: () => true, store: {} as never } as never)
  const writes = common.routes.filter((r) => /^\/api\/v1\/hosts(\/(local|:id))?$/.test(r.path) && r.method !== 'GET')
  expect(writes).toEqual([])
})
