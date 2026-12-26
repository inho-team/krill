import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { decodeDeviceFrame, type ScreenInput, type ScreenStatus } from '@pitter/protocol'
import { afterAll, expect, test } from 'vitest'
import WebSocket from 'ws'
import { Clients } from '../src/clients.js'
import { startDaemon } from '../src/daemon.js'
import { ScreenSetting } from '../src/screen-module/setting.js'
import { FakeLauncher } from './fake-helper.js'
import { cleanup, testDir, waitFor, win } from './helpers.js'

const CLICK: ScreenInput = { type: 'pointer', x: 0.5, y: 0.5, buttons: 1, clicks: 1 }
const until = (check: () => boolean, ms?: number) =>
  waitFor(() => check() || Promise.reject(new Error(`waiting: ${check}`)), ms)

/** Tests run concurrently, so cleanup is collected and done at the end. */
const cleanups: (() => Promise<void> | void)[] = []
afterAll(async () => {
  for (const clean of cleanups) await clean()
})

type Extra = {
  on?: boolean
  pingMs?: number
  hello?: FakeLauncher['hello']
  run?: () => Promise<void>
}

async function start({ on, pingMs, hello, run }: Extra = {}) {
  const dir = testDir()
  const launcher = new FakeLauncher(dir, run)
  launcher.hello = hello ?? {}
  const logs: string[] = []
  const clients = new Clients(dir)
  const setting = new ScreenSetting(dir)
  mkdirSync(dir, { mode: 0o700 })
  if (on) setting.set(true)
  const daemon = await startDaemon({
    dir,
    port: 0,
    screen: launcher,
    ...(pingMs ? { pingMs } : {}),
    log: (line) => logs.push(line),
  })
  cleanups.push(async () => {
    await daemon.close()
    for (const h of launcher.helpers) h.quit()
    await cleanup(dir)
  })
  const { id, token } = clients.claim(clients.createCode())!
  const url = `ws://127.0.0.1:${daemon.port}/v1/screen`
  const refused = (headers: Record<string, string> = { authorization: `Bearer ${token}` }) =>
    new Promise<number>((ok, fail) => {
      const ws = new WebSocket(url, { headers })
      ws.on('unexpected-response', (_q, r) => ok(r.statusCode!))
        .on('open', () => {
          ws.terminate()
          fail(new Error('opened'))
        })
        .on('error', () => undefined)
    })
  const put = (body: unknown, headers: Record<string, string> = { authorization: `Bearer ${token}` }) =>
    fetch(`http://127.0.0.1:${daemon.port}/v1/screen`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })
  /** Attaches to the terminal connection like a Pitter server and collects the messages received. */
  const link = async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${daemon.port}/v1/ws`, { headers: { authorization: `Bearer ${token}` } })
    cleanups.push(() => ws.terminate())
    const got: Record<string, unknown>[] = []
    ws.on('message', (raw) => got.push(JSON.parse(String(raw)) as Record<string, unknown>))
    await new Promise((ok, fail) => ws.once('open', ok).once('error', fail))
    await until(() => got.some((m) => m.type === 'hello'))
    return got
  }
  return {
    put,
    link,
    dir,
    launcher,
    logs,
    clients,
    setting,
    daemon,
    id,
    token,
    refused,
    watch: (opts?: { autoPong: boolean }) => watch(url, token, opts),
  }
}

/** Attaches to one screen like a Pitter server. */
async function watch(url: string, token: string, opts: { autoPong?: boolean } = {}) {
  const ws = new WebSocket(url, { headers: { authorization: `Bearer ${token}` }, ...opts })
  cleanups.push(() => ws.terminate())
  const statuses: ScreenStatus[] = []
  const kinds: number[] = []
  const closed: number[] = []
  ws.on('error', () => undefined)
  ws.on('close', (code) => closed.push(code))
  ws.on('message', (raw: Buffer, binary) => {
    if (binary) kinds.push(decodeDeviceFrame(new Uint8Array(raw).buffer).kind)
    else statuses.push(JSON.parse(raw.toString('utf8')) as ScreenStatus)
  })
  await new Promise((ok, fail) => ws.once('open', ok).once('error', fail))
  const send = (m: ScreenInput) => ws.send(JSON.stringify(m))
  const live = () => until(() => statuses.at(-1)?.state === 'live')
  return { ws, statuses, kinds, closed, send, live }
}

test('off by default and refused with 403', async () => {
  const { launcher, setting, refused } = await start()
  expect(setting.get()).toBe(false)
  expect(await refused()).toBe(403)
  expect(launcher.starts).toBe(0)
})

test('401 without a token, 403 with an Origin', async () => {
  const { launcher, token, refused } = await start({ on: true })
  expect(await refused({})).toBe(401)
  expect(await refused({ authorization: 'Bearer x' })).toBe(401)
  expect(await refused({ authorization: `Bearer ${token}`, origin: 'http://127.0.0.1' })).toBe(403)
  expect(launcher.starts).toBe(0)
})

test('a daemon that does not handle the screen gives 404 even if it is on', async () => {
  const dir = testDir()
  const daemon = await startDaemon({ dir, port: 0, log: () => undefined })
  cleanups.push(async () => {
    await daemon.close()
    await cleanup(dir)
  })
  new ScreenSetting(dir).set(true)
  const clients = new Clients(dir)
  const { token } = clients.claim(clients.createCode())!
  const url = `ws://127.0.0.1:${daemon.port}/v1/screen`
  await expect(watch(url, token)).rejects.toThrow('404')
})

test('when turned on, frames arrive and input reaches the app', async () => {
  const { launcher, setting, watch } = await start()
  setting.set(true)
  const a = await watch()
  await a.live()
  expect(a.statuses.at(-1)).toEqual({ type: 'status', state: 'live', width: 1920, height: 1080, canControl: true })
  await until(() => launcher.last.count('start') === 1)
  launcher.last.frames(2, 3, 4)
  await until(() => a.kinds.length === 3)
  expect(a.kinds).toEqual([2, 3, 4])
  a.send(CLICK)
  await until(() => launcher.last.count('pointer') === 1)
  expect(launcher.last.got.find((m) => m.type === 'pointer')).toEqual(CLICK)
})

test('turning it off while viewing closes it with 4403 within 2 seconds, and the app socket closes too', async () => {
  const { launcher, setting, watch, refused } = await start({ on: true })
  const [a, b] = [await watch(), await watch()]
  for (const w of [a, b]) await w.live()
  setting.set(false)
  await until(() => a.closed.length + b.closed.length === 2 && launcher.last.closed, 2000)
  expect([a.closed, b.closed]).toEqual([[4403], [4403]])
  await until(() => launcher.stops === 1)
  expect(await refused()).toBe(403)
  expect(launcher.starts).toBe(1)
})

test('input sent after turning it off does not reach the app', async () => {
  const { launcher, setting, watch, refused } = await start({ on: true })
  const a = await watch()
  await a.live()
  const helper = launcher.last
  a.ws.pause() // a screen that does not answer the close
  setting.set(false)
  expect(await refused()).toBe(403) // at this moment the daemon notices it was turned off
  a.send(CLICK)
  // Even without an answer, the daemon soon removes the connection.
  await waitFor(() => {
    if (a.ws.readyState !== a.ws.OPEN) return
    a.send(CLICK)
    throw new Error('still open')
  }, 5000)
  await until(() => helper.closed)
  expect(helper.count('pointer')).toBe(0)
  expect(launcher.starts).toBe(1)
})

test('ignores unknown input and keeps the connection', async () => {
  const { launcher, watch } = await start({ on: true })
  const a = await watch()
  await a.live()
  for (const bad of ['{broken', 'null', '{"type":"unknown"}', JSON.stringify({ ...CLICK, x: 2 })]) a.ws.send(bad)
  a.send(CLICK)
  await until(() => launcher.last.count('pointer') === 1)
  expect(launcher.last.got).toEqual([{ type: 'start' }, CLICK])
  expect(a.closed).toEqual([])
})

test('input that is too large drops that connection and releases held keys', async () => {
  const { launcher, watch } = await start({ on: true })
  const a = await watch()
  await a.live()
  a.ws.send('x'.repeat(2 * 1024 * 1024 + 1))
  await until(() => launcher.last.count('release') === 1)
  await until(() => a.closed.length === 1)
})

test('a corrupt settings file counts as off', async () => {
  const { dir, launcher, logs, setting, watch, refused } = await start({ on: true })
  const a = await watch()
  await a.live()
  writeFileSync(join(dir, 'screen.json'), '{"enabled":')
  expect(setting.get()).toBe(false)
  expect(await refused()).toBe(403)
  expect(await refused()).toBe(403)
  await until(() => a.closed.length === 1)
  expect(a.closed).toEqual([4403])
  expect(logs.filter((l) => l.includes('screen.json'))).toHaveLength(1) // not repeated on every check
  expect(launcher.starts).toBe(1)
  writeFileSync(join(dir, 'screen.json'), '{"enabled":"true"}')
  expect(setting.get()).toBe(false)
  setting.set(true)
  await (await watch()).live()
})

test('revoking the registration also drops the screen with 4401', async () => {
  const { launcher, clients, id, watch } = await start({ on: true })
  const a = await watch()
  await a.live()
  a.send({ type: 'key', code: 'ShiftLeft', down: true, mods: 1 })
  await until(() => launcher.last.count('key') === 1)
  clients.revoke(id)
  await until(() => a.closed.length === 1, 3000)
  expect(a.closed).toEqual([4401])
  await until(() => launcher.last.count('release') === 1)
})

test('held keys are released even for a screen that dropped silently', async () => {
  const { launcher, watch } = await start({ on: true, pingMs: 100 })
  const a = await watch({ autoPong: false })
  await until(() => launcher.helpers.length === 1 && launcher.last.count('release') === 1)
  await until(() => a.closed.length === 1)
})

test('screens are checked for liveness more often than terminals', async () => {
  const { daemon, token, watch } = await start({ on: true })
  const pings = { screen: 0, terminal: 0 }
  const terminal = new WebSocket(`ws://127.0.0.1:${daemon.port}/v1/ws`, {
    headers: { authorization: `Bearer ${token}` },
  })
  cleanups.push(() => terminal.terminate())
  terminal.on('ping', () => pings.terminal++)
  await new Promise((ok, fail) => terminal.once('open', ok).once('error', fail))
  const a = await watch()
  a.ws.on('ping', () => pings.screen++)
  // With the default interval, screens are first asked at 5 and 10 seconds, terminals at 15 seconds.
  await until(() => pings.screen === 2)
  expect(pings.terminal).toBe(0)
})

test('requests permissions only when going from off to on, and saves the permissions the app reports', async () => {
  const { dir, launcher, setting, watch } = await start({ hello: { screen: false, input: false } })
  expect(setting.permission()).toBeUndefined()
  setting.set(true)
  await until(() => launcher.helpers.length === 1 && launcher.last.count('request') === 1)
  expect(setting.permission()).toEqual({ screen: false, input: false })
  if (!win) expect(statSync(join(dir, 'screen-status.json')).mode & 0o777).toBe(0o600)
  // Opening the screen after allowing also updates the saved value.
  launcher.hello = {}
  await (await watch()).live()
  expect(setting.permission()).toEqual({ screen: true, input: true })
})

test('a daemon that starts with the screen already on does not request permissions again', async () => {
  const { launcher, watch } = await start({ on: true, hello: { input: false } })
  const a = await watch()
  await a.live()
  a.ws.close()
  await until(() => launcher.last.count('release') === 1)
  expect(launcher.last.got).toEqual([{ type: 'start' }, { type: 'release' }])
  expect(launcher.starts).toBe(1)
})

test('turning it off and right on again during a permission check does not overlap apps, and closing leaves none', async () => {
  const { launcher, logs, setting, daemon, refused, watch } = await start({ run: async () => undefined })
  setting.set(true)
  await until(() => launcher.starts === 1)
  setting.set(false)
  expect(await refused()).toBe(403)
  setting.set(true)
  const a = await watch()
  await until(() => launcher.starts === 2)
  expect(launcher.stops).toBe(1) // started after the previous app had ended
  expect(logs.filter((l) => l.includes('Could not check the screen permission'))).toHaveLength(1)
  await daemon.close()
  expect([launcher.starts, launcher.stops]).toEqual([2, 2])
  await until(() => a.closed.length === 1)
})

test('closing leaves no app, whether it was off or being viewed', async () => {
  const off = await start()
  await off.daemon.close()
  expect(off.launcher.starts).toBe(0)
  const on = await start({ on: true })
  await (await on.watch()).live()
  await on.daemon.close()
  expect(on.launcher.stops).toBe(1)
  await until(() => on.launcher.last.closed)
})

test('does not accept new connections while closing and waiting for the app to end', async () => {
  const { launcher, daemon, watch } = await start({ on: true })
  await (await watch()).live()
  let go!: () => void
  const gate = new Promise<void>((r) => (go = r))
  launcher.stop = () => gate
  const closing = daemon.close()
  await expect(watch()).rejects.toThrow('ECONNREFUSED')
  go()
  await closing
})

test('if the app cannot be started, logs only the error code and keeps running', async () => {
  const run = () => Promise.reject(Object.assign(new Error('/secret/path'), { code: 'ENOENT' }))
  const { logs, setting, watch } = await start({ run })
  setting.set(true)
  await until(() => logs.some((l) => l.includes('Could not check the screen permission')))
  expect(logs.join('\n')).toContain('ENOENT')
  expect(logs.join('\n')).not.toContain('secret')
  expect((await watch()).closed).toEqual([])
})

test.skipIf(win)('if the screen socket cannot be opened, releases the port and fails', async () => {
  const dir = testDir()
  const launcher = new FakeLauncher(dir)
  const first = await startDaemon({ dir, port: 0, log: () => undefined })
  const { port } = first
  await first.close()
  cleanups.push(() => cleanup(dir))
  writeFileSync(join(dir, 'screen.sock'), 'not a socket')
  await expect(startDaemon({ dir, port, screen: launcher, log: () => undefined })).rejects.toThrow()
  await (await startDaemon({ dir, port, log: () => undefined })).close()
})

test('hello reports the screen state, and turning it on remotely notifies every connection', async () => {
  const { put, link, setting, launcher } = await start({ hello: { screen: true, input: true } })
  const [a, b] = [await link(), await link()]
  const screens = (got: Record<string, unknown>[]) => got.filter((m) => m.type === 'screen')
  expect(a[0]).toMatchObject({ type: 'hello', screen: { enabled: false } })
  expect(a[0]).toMatchObject({ terminals: false }) // the daemon in this test is screen only
  const res = await put({ enabled: true })
  expect(res.status).toBe(200)
  expect(await res.json()).toEqual({ enabled: true })
  expect(setting.get()).toBe(true)
  // Notified right after turning on, and once more when the app reports its permissions.
  await until(() => screens(a).length === 2 && screens(b).length === 2)
  for (const got of [a, b]) {
    expect(screens(got)[0]).toEqual({ type: 'screen', screen: { enabled: true } })
    expect(screens(got)[1]).toMatchObject({ screen: { enabled: true, permission: { screen: true, input: true } } })
  }
  // Sending the same value again also gives 200, without a notice.
  expect((await put({ enabled: true })).status).toBe(200)
  await new Promise((r) => setTimeout(r, 200))
  expect(screens(a)).toHaveLength(2)
  expect(launcher.starts).toBe(1)
  // A new connection learns it right away from hello.
  expect((await link())[0]).toMatchObject({ screen: { enabled: true, permission: { screen: true, input: true } } })
})

test('a state changed through the file, as the screen command does, is also reported to connections', async () => {
  const { link, setting } = await start()
  const a = await link()
  setting.set(true)
  await until(() => a.some((m) => m.type === 'screen'))
  expect(a.find((m) => m.type === 'screen')).toMatchObject({ screen: { enabled: true } })
})

test('turning it off remotely starts closing open views with 4403 before replying, and new connections get 403', async () => {
  const { put, watch, refused, link, launcher } = await start({ on: true })
  const a = await watch()
  await a.live()
  const got = await link()
  const res = await put({ enabled: false })
  expect(res.status).toBe(200)
  expect(await res.json()).toMatchObject({ enabled: false })
  // By the time the reply arrives, new connections are already blocked.
  expect(await refused()).toBe(403)
  await until(() => a.closed.length === 1, 2000)
  expect(a.closed).toEqual([4403])
  await until(() => launcher.stops === 1)
  expect(got.filter((m) => m.type === 'screen').at(-1)).toMatchObject({ screen: { enabled: false } })
})

test('a request to turn it on checks the token, body, Origin and screen module', async () => {
  const { put, dir, token, daemon } = await start({ on: true })
  const file = join(dir, 'screen.json')
  const before = readFileSync(file, 'utf8')
  const bearer = { authorization: `Bearer ${token}` }
  expect((await put({ enabled: false }, {})).status).toBe(401)
  expect((await put({ enabled: false }, { authorization: 'Bearer x' })).status).toBe(401)
  expect((await put({ enabled: false }, { ...bearer, origin: 'http://127.0.0.1' })).status).toBe(403)
  for (const bad of [{ enabled: 'false' }, {}, null, '{broken', '[]'])
    expect((await put(bad, bearer)).status, JSON.stringify(bad)).toBe(400)
  expect((await put({ enabled: false, pad: 'x'.repeat(5000) }, bearer)).status).toBe(413)
  expect(readFileSync(file, 'utf8')).toBe(before)
  expect(daemon.port).toBeGreaterThan(0)
})

test('a daemon without a screen module answers a request to turn it on with 404 and creates no file', async () => {
  const dir = testDir()
  const daemon = await startDaemon({ dir, port: 0, log: () => undefined })
  cleanups.push(async () => {
    await daemon.close()
    await cleanup(dir)
  })
  const clients = new Clients(dir)
  const { token } = clients.claim(clients.createCode())!
  const res = await fetch(`http://127.0.0.1:${daemon.port}/v1/screen`, {
    method: 'PUT',
    headers: { authorization: `Bearer ${token}` },
    body: JSON.stringify({ enabled: true }),
  })
  expect(res.status).toBe(404)
  expect(existsSync(join(dir, 'screen.json'))).toBe(false)
})
