import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { request } from 'node:http'
import { join } from 'node:path'
import { encodeDeviceFrame } from '@pitter/protocol'
import { afterAll, expect, test } from 'vitest'
import WebSocket from 'ws'
import { Clients } from '../src/clients.js'
import { startDaemon } from '../src/daemon.js'
import { encodeCode } from '../src/protocol.js'
import { ScreenSetting } from '../src/screen-module/setting.js'
import { encodeWire } from '../src/screen-module/wire.js'
import { FakeLauncher } from './fake-helper.js'
import { cleanup, root, sleep, testDir, waitFor, win } from './helpers.js'

const until = (check: () => boolean, ms?: number) =>
  waitFor(() => check() || Promise.reject(new Error(`waiting: ${check}`)), ms)

const cleanups: (() => Promise<void> | void)[] = []
afterAll(async () => {
  for (const clean of cleanups.reverse()) await clean()
})

/** Connects the check tool to a test daemon. page() stands in for the check page. */
async function start({ on = true, pingMs, args = [] }: { on?: boolean; pingMs?: number; args?: string[] } = {}) {
  const dir = testDir()
  mkdirSync(dir, { mode: 0o700 })
  if (on) new ScreenSetting(dir).set(true)
  const launcher = new FakeLauncher(dir)
  const clients = new Clients(dir)
  const daemon = await startDaemon({
    dir,
    port: 0,
    screen: launcher,
    ...(pingMs ? { pingMs } : {}),
    log: () => undefined,
  })
  let closed: Promise<void> | undefined
  const stopDaemon = () => (closed ??= daemon.close())
  cleanups.push(async () => {
    await stopDaemon()
    for (const h of launcher.helpers) h.quit()
    await cleanup(dir)
  })
  const secret = clients.createCode()
  const code = encodeCode({ address: '127.0.0.1', port: daemon.port, secret })
  const child = spawn(process.execPath, ['--import', 'tsx', join(root, 'scripts/screen-check.ts'), code, ...args], {
    cwd: join(root, '../..'),
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const tool = { out: '', exit: undefined as number | null | undefined }
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (d) => (tool.out += d))
  child.once('close', (exit) => (tool.exit = exit))
  cleanups.push(() => void child.kill('SIGKILL'))
  await until(() => /Check page: .*\n/.test(tool.out) || tool.exit !== undefined)
  const url = /Check page: (\S+)/.exec(tool.out)![1]!
  return {
    launcher,
    clients,
    daemon,
    stopDaemon,
    child,
    tool,
    url,
    secret,
    page: (first?: object) => openPage(url, undefined, first),
  }
}

/** first is sent at the moment of opening. It is not lost even on a connection that closes right away. */
async function openPage(url: string, origin = new URL(url).origin, first?: object) {
  const ws = new WebSocket(`${url.replace('http', 'ws')}ws`, { origin })
  cleanups.push(() => ws.terminate())
  const seen: { type: string; state?: string; event?: string; status?: number; ms?: number }[] = []
  const frames: number[] = []
  ws.on('error', () => undefined)
  if (first) ws.once('open', () => ws.send(JSON.stringify(first)))
  ws.on('message', (raw: Buffer, binary) => {
    if (binary) frames.push(raw[0]!)
    else seen.push(JSON.parse(String(raw)) as (typeof seen)[number])
  })
  await new Promise((ok, fail) => ws.once('open', ok).once('error', fail))
  return {
    ws,
    seen,
    frames,
    send: (m: object) => ws.send(JSON.stringify(m)),
    live: () => until(() => seen.some((m) => m.state === 'live')),
    heard: (event: string) => until(() => seen.some((m) => m.event === event)),
  }
}

const status = (url: string, headers: Record<string, string> = {}) =>
  new Promise<number>((ok, fail) =>
    request(url, { headers }, (res) => {
      res.resume()
      ok(res.statusCode!)
    })
      .on('error', fail)
      .end(),
  )
const big = (kind: 2 | 3 | 4, bytes: number) =>
  encodeWire(2, encodeDeviceFrame(kind, 1920, 1080, 0, Buffer.alloc(bytes, kind)))

test('registers, connects the screen and input, and revokes the registration at the end', async () => {
  const { clients, launcher, page, tool, url, secret } = await start()
  expect(clients.list()).toHaveLength(1)
  expect(await status(url)).toBe(200)
  const p = await page()
  await p.live()
  const app = launcher.last
  await until(() => app.count('start') === 1)
  app.frames(2, 3, 4, 4)
  await until(() => p.frames.length === 4)
  expect(p.frames).toEqual([2, 3, 4, 4])
  p.send({ type: 'key', code: 'KeyZ', down: true, mods: 1 })
  p.send({ type: 'text', text: 'secret words' })
  await until(() => app.count('text') === 1)
  expect(app.got).toContainEqual({ type: 'key', code: 'KeyZ', down: true, mods: 1 })
  p.send({ check: 'rtt' })
  await p.heard('rtt')
  expect(p.seen.find((m) => m.event === 'rtt')!.ms).toBeGreaterThan(0)
  p.send({ type: 'nope' })
  await p.heard('bad_message')

  p.send({ check: 'end' })
  await until(() => tool.exit !== undefined)
  expect(tool.exit).toBe(0)
  expect(clients.list()).toEqual([])
  expect(tool.out).toContain('Registration revoked')
  // The output contains no pairing code, typed text or keys.
  for (const hidden of [secret, 'secret words', 'KeyZ', 'Bearer', 'krill-daemon:'])
    expect(tool.out).not.toContain(hidden)
  expect(JSON.stringify(p.seen)).not.toContain('token')
})

test('refuses a wrong secret, Host or Origin', async () => {
  const { url, launcher } = await start()
  const { origin, port } = new URL(url)
  expect(await status(`${origin}/`)).toBe(404)
  expect(await status(`${origin}/wrong/`)).toBe(404)
  expect(await status(url, { host: `example.com:${port}` })).toBe(404)
  expect(await status(url, { origin: 'http://example.com' })).toBe(404)
  await expect(openPage(`${origin}/wrong/`)).rejects.toThrow('403')
  await expect(openPage(url, 'http://example.com')).rejects.toThrow('403')
  await expect(openPage(url, 'null')).rejects.toThrow('403')
  expect(launcher.starts).toBe(0)
})

test('a screen that is off is reported as 403', async () => {
  const { page } = await start({ on: false })
  const p = await page()
  await p.heard('refused')
  expect(p.seen.find((m) => m.event === 'refused')!.status).toBe(403)
  await until(() => p.ws.readyState === p.ws.CLOSED)
})

test('on a slow path frames arrive late, and the backlog clears only when acks are sent', async () => {
  const { launcher, page } = await start({ args: ['--mbps', '2'] })
  const p = await page()
  await p.live()
  const app = launcher.last
  await until(() => app.count('start') === 1)
  const holds = () => app.got.filter((m) => m.type === 'hold').map((m) => m.on)
  /** Time from sending 500,000 bytes (4 Mbit) until all of it arrives. */
  const send = async () => {
    const before = p.frames.length
    const from = performance.now()
    app.raw(big(2, 10))
    for (let i = 0; i < 20; i++) app.raw(big(i ? 4 : 3, 25_000))
    await until(() => p.frames.length === before + 21)
    return performance.now() - from
  }
  const slow = await send()
  expect(slow).toBeGreaterThan(1800)
  expect(slow).toBeLessThan(6000)
  // The screen sent no acks, so the daemon treats it as behind.
  expect(holds()).toEqual([true])
  p.send({ type: 'ack', frames: 20 })
  await until(() => holds().length === 2)
  expect(holds()).toEqual([true, false])

  p.send({ check: 'throttle', mbps: null })
  await until(() => p.seen.filter((m) => m.event === 'mbps').length === 2)
  expect(await send()).toBeLessThan(slow / 2)
})

test('if a slow path is not read to the end, data really piles up on the daemon side', async () => {
  const { launcher, page } = await start({ args: ['--mbps', '0.5'] })
  const p = await page()
  await p.live()
  const app = launcher.last
  await until(() => app.count('start') === 1)
  app.raw(big(2, 10))
  for (let i = 0; i < 16; i++) app.raw(big(i ? 4 : 3, 50_000))
  // If hold arrived, the daemon has written all 16 frames to the socket.
  await until(() => app.count('hold') === 1)
  // A ping on the same connection queues behind the earlier frames, so the reply is late. If only frames were delayed or dropped, it would come right away.
  p.send({ check: 'rtt' })
  await sleep(1500)
  expect(p.seen.some((m) => m.event === 'rtt')).toBe(false)
  expect(p.frames.length).toBeLessThan(5)
})

for (const mode of ['cut', 'silent'] as const)
  test(`dropping with a key held (${mode}) sends release to the app, and reconnecting works`, async () => {
    const { launcher, page } = await start({ pingMs: 300 })
    const p = await page()
    await p.live()
    const app = launcher.last
    await until(() => app.count('start') === 1)
    p.send({ type: 'key', code: 'ShiftLeft', down: true, mods: 1 })
    p.send({ check: 'drop', mode })
    await p.heard('dropped')
    await until(() => app.count('release') === 1)
    expect(app.got.map((m) => m.type).filter((t) => t === 'key' || t === 'release')).toEqual(['key', 'release'])
    const again = await page()
    await again.live()
    again.send({ type: 'key', code: 'KeyA', down: true, mods: 0 })
    await until(() => app.count('key') === 2)
  })

// kill on Windows ends the process right away without sending a signal.
test.skipIf(win).each(['SIGINT', 'SIGTERM'] as const)('revokes the registration when ended with %s', async (signal) => {
  const { clients, child, tool, page } = await start()
  await (await page()).live()
  child.kill(signal)
  await until(() => tool.exit !== undefined)
  expect(tool.exit).toBe(0)
  expect(clients.list()).toEqual([])
})

test('if it cannot revoke, reports it and ends with failure', async () => {
  const { stopDaemon, tool, page } = await start()
  const p = await page()
  await p.live()
  await stopDaemon()
  // When the daemon closes, the screen connection closes too, so end from a newly connected screen. That one also closes soon, so send as soon as it opens.
  await until(() => p.ws.readyState === p.ws.CLOSED)
  await page({ check: 'end' })
  await until(() => tool.exit !== undefined)
  expect(tool.exit).toBe(1)
  expect(tool.out).toContain('Could not revoke the registration')
  expect(tool.out).not.toMatch(/ECONN|stack|at /)
})
