import { mkdirSync, mkdtempSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { encodeCode } from '@pitter/daemon/protocol'
import { encodeDeviceFrame, type RemoteStatus, type ScreenInput, type ScreenStatus } from '@pitter/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import WebSocket, { WebSocketServer } from 'ws'
import { Clients } from '../../daemon/src/clients.js'
import { startDaemon } from '../../daemon/src/daemon.js'
import { ScreenSetting } from '../../daemon/src/screen-module/setting.js'
import { FakeLauncher } from '../../daemon/test/fake-helper.js'
import { cleanup, testDir, waitFor } from '../../daemon/test/helpers.js'
import { DaemonLinks } from '../src/hosts/daemon-links.js'
import { screenSocket } from '../src/computer/screen-ws.js'
import { openStore } from '../src/storage/store.js'
import { startTestServer, TOKEN } from './helpers.js'

const CLICK: ScreenInput = { type: 'pointer', x: 0.5, y: 0.5, buttons: 1, clicks: 1 }
const SHIFT: ScreenInput = { type: 'key', code: 'ShiftLeft', down: true, mods: 1 }
/** When a wait does not end, tells what was being waited for. Must be shorter than the limit of vitest (15 seconds). */
const until = (check: () => boolean) =>
  waitFor(() => check() || Promise.reject(new Error(`waiting for: ${check}`)), 12_000)

/** The real daemon with a fake screen app attached. */
async function daemonWith({ on = true, module = true, pingMs }: { on?: boolean; module?: boolean; pingMs?: number }) {
  const dir = testDir()
  mkdirSync(dir, { mode: 0o700 })
  const launcher = new FakeLauncher(dir)
  const setting = new ScreenSetting(dir)
  const clients = new Clients(dir)
  const logs: string[] = []
  if (on) setting.set(true)
  const daemon = await startDaemon({
    dir,
    port: 0,
    ...(module ? { screen: launcher } : {}),
    ...(pingMs ? { pingMs } : {}),
    log: (line) => logs.push(line),
  })
  onTestFinished(async () => {
    await daemon.close()
    for (const h of launcher.helpers) h.quit()
    await cleanup(dir)
  })
  const code = () => encodeCode({ address: '127.0.0.1', port: daemon.port, secret: clients.createCode() })
  return { daemon, launcher, setting, clients, logs, code }
}

/** Registers one device with the Pitter server and attaches its daemon. */
async function start(opts: Parameters<typeof daemonWith>[0] = {}) {
  const d = await daemonWith(opts)
  const { server, auth, logs } = await startTestServer(
    {},
    {
      externalPort: 0,
      tailscale: async (args) =>
        args[0] === 'status' ? JSON.stringify({ Self: { DNSName: 'mac.tail1.ts.net.' } }) : '',
    },
  )
  onTestFinished(() => server.close())
  const api = async <T>(path: string, method: string, body?: object) => {
    const r = await fetch(`${server.url}/api/v1${path}`, {
      method,
      headers: { ...auth, 'content-type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    expect(r.status).toBeLessThan(300)
    return (await r.json()) as T
  }
  const { id: hostId } = await api<{ id: string }>('/hosts', 'POST', { name: 'Test', pairingCode: 'x' })
  await api(`/hosts/${hostId}/daemon`, 'PUT', { code: d.code() })
  const url = (host = hostId) =>
    `${server.url.replace('http', 'ws')}/api/v1/screen-ws?host=${encodeURIComponent(host)}&token=${TOKEN}`
  return { ...d, server, api, hostId, url, serverLogs: logs, watch: (host?: string) => watch(url(host), server.url) }
}

/** One web screen. */
async function watch(url: string, origin: string, opts: WebSocket.ClientOptions = {}) {
  const ws = new WebSocket(url, { origin, ...opts })
  onTestFinished(() => ws.terminate())
  const statuses: ScreenStatus[] = []
  const frames: Buffer[] = []
  const closed: number[] = []
  ws.on('error', () => undefined)
  ws.on('close', (code) => closed.push(code))
  ws.on('message', (raw: Buffer, binary) => {
    if (binary) frames.push(raw)
    else statuses.push(JSON.parse(raw.toString('utf8')) as ScreenStatus)
  })
  await new Promise((ok, fail) => ws.once('open', ok).once('error', fail))
  return {
    ws,
    statuses,
    frames,
    closed,
    /** The number of pictures, not counting settings (kind 2). */
    pictures: () => frames.filter((f) => f[0] !== 2).length,
    send: (m: ScreenInput) => ws.send(JSON.stringify(m)),
    live: () => until(() => statuses.at(-1)?.state === 'live'),
  }
}

/** Starts only screenSocket. Attached at `/quick`, it is asked every 50 ms whether it is alive. */
async function bare(open: () => WebSocket | undefined) {
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' })
  await new Promise((ok) => wss.once('listening', ok))
  wss.on('connection', (ws, req) => screenSocket(ws, open, () => false, req.url === '/quick' ? 50 : undefined))
  onTestFinished(() => {
    for (const c of wss.clients) c.terminate()
    wss.close()
  })
  const url = `ws://127.0.0.1:${(wss.address() as AddressInfo).port}`
  return { wss, watch: (path = '/', opts?: WebSocket.ClientOptions) => watch(url + path, url, opts) }
}

/** A daemon that accepts the connection but does not answer until told to. */
async function slowDaemon() {
  const http = createServer()
  const wss = new WebSocketServer({ noServer: true })
  const tries: { accept(): Promise<WebSocket>; refuse(status: number): void; gone: boolean }[] = []
  http.on('upgrade', (req, socket, head) => {
    const entry = {
      accept: () => new Promise<WebSocket>((ok) => wss.handleUpgrade(req, socket, head, ok)),
      refuse: (status: number) => void socket.end(`HTTP/1.1 ${status} X\r\nContent-Length: 0\r\n\r\n`),
      gone: false,
    }
    socket.on('error', () => undefined)
    // A socket of an http server gets only end when the other side disconnects. Without reading, it does not notice that either.
    for (const end of ['end', 'close']) socket.on(end, () => (entry.gone = true))
    socket.resume()
    tries.push(entry)
  })
  await new Promise<void>((ok) => http.listen(0, '127.0.0.1', ok))
  onTestFinished(() => {
    for (const c of wss.clients) c.terminate()
    http.closeAllConnections()
    http.close()
  })
  const open = () => new WebSocket(`ws://127.0.0.1:${(http.address() as AddressInfo).port}`)
  return { open, tries }
}

test('frames and state reach the web, and input and ack reach the app and the daemon', async () => {
  const { launcher, watch } = await start()
  const a = await watch()
  await a.live()
  expect(a.statuses.at(-1)).toEqual({ type: 'status', state: 'live', width: 1920, height: 1080, canControl: true })
  await until(() => launcher.last.count('start') === 1)
  launcher.last.frames(2, 3, 4)
  await until(() => a.frames.length === 3)
  const sent = [2, 3, 4].map((k) => Buffer.from(encodeDeviceFrame(k as 2 | 3 | 4, 1920, 1080, 0, Buffer.from([k]))))
  expect(a.frames.map((f) => f.toString('hex'))).toEqual(sent.map((f) => f.toString('hex')))
  a.send(CLICK)
  await until(() => launcher.last.count('pointer') === 1)
  expect(launcher.last.got.find((m) => m.type === 'pointer')).toEqual(CLICK)
  // Without ack the daemon stops at 46 frames. Reporting what was received brings them again from a keyframe.
  launcher.last.frames(...Array.from({ length: 60 }, () => 4 as const))
  await until(() => a.pictures() === 46)
  const asked = launcher.last.count('keyframe')
  a.send({ type: 'ack', frames: 46 })
  await until(() => launcher.last.count('keyframe') > asked)
  launcher.last.frames(3)
  await until(() => a.pictures() === 47)
})

test('when two screens watch together and one stops sending ack, the other keeps receiving', async () => {
  const { launcher, watch } = await start()
  const [a, b] = [await watch(), await watch()]
  for (const w of [a, b]) await w.live()
  a.ws.on('message', (_raw, binary) => {
    if (binary) a.send({ type: 'ack', frames: a.pictures() })
  })
  await until(() => launcher.last.count('start') === 1)
  launcher.last.frames(2, 3)
  for (let n = 1; n < 60; n++) {
    await until(() => a.pictures() === n)
    launcher.last.frames(4)
  }
  await until(() => a.pictures() === 60 && b.pictures() === 46)
  expect([a.closed, b.closed]).toEqual([[], []])
})

test('when one side drops silently, release reaches the app and the other side keeps receiving', async () => {
  const { launcher, code } = await daemonWith({})
  const store = openStore(mkdtempSync(join(tmpdir(), 'krill-screen-')))
  const links = new DaemonLinks(store, () => undefined)
  onTestFinished(() => {
    links.stop()
    store.close()
  })
  await links.link('h1', code())
  const { watch } = await bare(() => links.openScreen('h1'))
  const other = await watch()
  await other.live()
  const quiet = await watch('/quick', { autoPong: false })
  let answering = true
  quiet.ws.on('ping', () => answering && quiet.ws.pong())
  await quiet.live()
  quiet.send(SHIFT)
  await until(() => launcher.last.count('key') === 1)
  expect(launcher.last.count('release')).toBe(0)
  answering = false
  await until(() => launcher.last.count('release') === 1 && quiet.closed.length === 1)
  launcher.last.frames(2, 3, 4)
  await until(() => other.frames.length === 3)
  expect(other.closed).toEqual([])
})

test('sends the last state again at every ping of the daemon', async () => {
  const { launcher, watch } = await start({ pingMs: 200 })
  const a = await watch()
  await a.live()
  // The daemon does not send the same state repeatedly.
  const before = a.statuses.length
  await until(() => a.statuses.length >= before + 2)
  expect(new Set(a.statuses.slice(before - 1).map((s) => JSON.stringify(s))).size).toBe(1)
  launcher.last.hello({ input: false })
  await until(() => a.statuses.at(-1)?.canControl === false)
  const changed = a.statuses.length
  await until(() => a.statuses.length >= changed + 2)
  expect(a.statuses.slice(changed).every((s) => s.canControl === false)).toBe(true)
})

test('4403 when it is off, and 4403 too when turned off while watching', async () => {
  const { setting, watch } = await start({ on: false })
  const off = await watch()
  await until(() => off.closed.length === 1)
  expect(off.closed).toEqual([4403])
  setting.set(true)
  const a = await watch()
  await a.live()
  setting.set(false)
  await until(() => a.closed.length === 1)
  expect(a.closed).toEqual([4403])
})

test('4404 when there is no daemon or its registration was revoked, 1012 when the daemon goes off', async () => {
  const t = await start()
  const end = async (w: Awaited<ReturnType<typeof watch>>) => {
    await until(() => w.closed.length === 1)
    return w.closed[0]
  }
  expect(await end(await t.watch('missing device'))).toBe(4404)
  // Revoking the registration on the daemon side does not look like a revoked phone, neither for a watching screen (4401) nor for a new one (401).
  const a = await t.watch()
  await a.live()
  for (const { id } of t.clients.list()) t.clients.revoke(id)
  expect(await end(a)).toBe(4404)
  expect(await end(await t.watch())).toBe(4404)
  // Revoking the registration on the server side cuts the watching screen, and attaching again gives 4404.
  await t.api(`/hosts/${t.hostId}/daemon`, 'PUT', { code: t.code() })
  const b = await t.watch()
  await b.live()
  await t.api(`/hosts/${t.hostId}/daemon`, 'DELETE')
  expect(await end(b)).toBe(1012)
  expect(await end(await t.watch())).toBe(4404)
  await t.api(`/hosts/${t.hostId}/daemon`, 'PUT', { code: t.code() })
  const c = await t.watch()
  await c.live()
  await t.daemon.close()
  expect(await end(c)).toBe(1012)
  expect(await end(await t.watch())).toBe(1012)
  expect(t.serverLogs.join('\n')).not.toMatch(/127\.0\.0\.1:\d+\/v1/)
})

test('4404 for a daemon without the screen module', async () => {
  const { watch } = await start({ module: false })
  const a = await watch()
  await until(() => a.closed.length === 1)
  expect(a.closed).toEqual([4404])
})

test('when the connection is refused, closes only once with the matching status code', async () => {
  const { open, tries } = await slowDaemon()
  const { watch } = await bare(open)
  const cases = { 401: 4404, 403: 4403, 404: 4404, 500: 1012, 503: 1012 }
  for (const [i, [status, code]] of Object.entries(cases).entries()) {
    const a = await watch()
    await until(() => tries.length === i + 1)
    tries[i]!.refuse(Number(status))
    await until(() => a.closed.length === 1 && tries[i]!.gone)
    expect(a.closed, status).toEqual([code])
  }
})

test('when the web side drops while attaching to the daemon, that connection does not stay either', async () => {
  const { open, tries } = await slowDaemon()
  const { wss, watch } = await bare(open)
  const a = await watch()
  await until(() => tries.length === 1)
  a.ws.terminate()
  await until(() => tries[0]!.gone && wss.clients.size === 0)
})

test('drops input from before attaching, and sends nothing on ping when no state was received', async () => {
  const { open, tries } = await slowDaemon()
  const { watch } = await bare(open)
  const a = await watch()
  await until(() => tries.length === 1)
  a.send(SHIFT)
  // A pong tells whether the server has read the input sent before.
  await new Promise((ok) => {
    a.ws.once('pong', ok)
    a.ws.ping()
  })
  const daemon = await tries[0]!.accept()
  const got: unknown[] = []
  daemon.on('message', (raw) => got.push(JSON.parse(String(raw))))
  await new Promise((ok) => {
    daemon.once('pong', ok)
    daemon.ping()
  })
  daemon.send(Buffer.from([2]))
  await until(() => a.frames.length === 1)
  expect(a.statuses).toEqual([])
  a.send(CLICK)
  await until(() => got.length === 1)
  expect(got).toEqual([CLICK])
})

test('revoking a phone cuts it with 4401, and later input does not reach the app', async () => {
  const t = await start()
  const { port } = await t.api<RemoteStatus>('/remote', 'PATCH', { enabled: true })
  const ext = `http://127.0.0.1:${port}`
  const { code } = await t.api<{ code: string }>('/remote/code', 'POST')
  const paired = await fetch(`${ext}/api/v1/pair`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code, name: 'Test phone' }),
  })
  const cookie = (paired.headers.get('set-cookie') ?? '').split(';')[0]!
  const phone = await watch(`ws://127.0.0.1:${port}/api/v1/screen-ws?host=${t.hostId}`, ext, { headers: { cookie } })
  await phone.live()
  phone.send(SHIFT)
  await until(() => t.launcher.last.count('key') === 1)
  const [device] = await t.api<{ id: string }[]>('/devices', 'GET')
  // A phone that does not answer the close. The timer that cuts it after 1 second is blocked too, so release comes only when the daemon connection is cut at once.
  phone.ws.pause()
  const real = globalThis.setTimeout
  const held = vi
    .spyOn(globalThis, 'setTimeout')
    .mockImplementation(((f: () => void, ms?: number) =>
      real(ms === 1000 ? () => undefined : f, ms)) as typeof setTimeout)
  onTestFinished(() => held.mockRestore())
  await t.api(`/devices/${device!.id}`, 'DELETE')
  phone.send(CLICK)
  await until(() => t.launcher.last.count('release') === 1)
  t.launcher.last.frames(2, 3)
  phone.ws.resume()
  await until(() => phone.closed.length === 1)
  expect(phone.closed).toEqual([4401])
  expect(phone.frames).toEqual([])
  expect(t.launcher.last.count('pointer')).toBe(0)
})

test('401 without a token, 403 from another origin', async () => {
  const { server, launcher, url } = await start()
  const refused = (target: string, origin: string) =>
    new Promise<number>((ok, fail) => {
      const ws = new WebSocket(target, { origin })
      ws.on('unexpected-response', (_q, r) => ok(r.statusCode!))
        .on('open', () => fail(new Error('it opened')))
        .on('error', () => undefined)
    })
  expect(await refused(url().replace(TOKEN, ''), server.url)).toBe(401)
  expect(await refused(url(), 'https://evil.example')).toBe(403)
  expect(launcher.starts).toBe(0)
})

test('drops unknown input and leaves nothing in the logs', async () => {
  const { launcher, logs, serverLogs, watch } = await start()
  const a = await watch()
  await a.live()
  const secret = 'secret-text'
  for (const bad of [
    `{${secret}`,
    'null',
    `{"type":"${secret}"}`,
    JSON.stringify({ ...SHIFT, code: secret.repeat(9) }),
  ])
    a.ws.send(bad)
  a.ws.send(Buffer.from(JSON.stringify(SHIFT))) // there is no binary input
  a.send(CLICK)
  await until(() => launcher.last.count('pointer') === 1)
  expect(launcher.last.got).toEqual([{ type: 'start' }, CLICK])
  expect(a.closed).toEqual([])
  expect([...logs, ...serverLogs].join('\n')).not.toContain(secret)
})

test('input that is too large cuts only that screen, and the server keeps running', async () => {
  const { launcher, watch } = await start()
  const [a, b] = [await watch(), await watch()]
  for (const w of [a, b]) await w.live()
  a.ws.send('x'.repeat(2 * 1024 * 1024 + 1))
  await until(() => a.closed.length === 1 && launcher.last.count('release') === 1)
  expect(b.closed).toEqual([])
})
