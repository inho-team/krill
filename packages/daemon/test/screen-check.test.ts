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
  waitFor(() => check() || Promise.reject(new Error(`기다림: ${check}`)), ms)

const cleanups: (() => Promise<void> | void)[] = []
afterAll(async () => {
  for (const clean of cleanups.reverse()) await clean()
})

/** 시험 데몬에 확인 도구를 붙인다. 확인 화면 자리는 page()가 대신한다. */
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
  await until(() => /확인 화면: .*\n/.test(tool.out) || tool.exit !== undefined)
  const url = /확인 화면: (\S+)/.exec(tool.out)![1]!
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

/** first는 열리는 순간에 보낸다. 곧바로 닫히는 연결에서도 버려지지 않는다. */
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

test('등록하고 화면과 입력을 잇고, 끝낼 때 등록을 해제한다', async () => {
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
  p.send({ type: 'text', text: '비밀글자' })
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
  expect(tool.out).toContain('등록을 해제했다')
  // 등록 코드, 입력한 글자와 키는 출력에 없다.
  for (const hidden of [secret, '비밀글자', 'KeyZ', 'Bearer', 'krill-daemon:']) expect(tool.out).not.toContain(hidden)
  expect(JSON.stringify(p.seen)).not.toContain('token')
})

test('비밀이나 Host, Origin이 다르면 거절한다', async () => {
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

test('꺼진 화면은 403으로 알린다', async () => {
  const { page } = await start({ on: false })
  const p = await page()
  await p.heard('refused')
  expect(p.seen.find((m) => m.event === 'refused')!.status).toBe(403)
  await until(() => p.ws.readyState === p.ws.CLOSED)
})

test('느린 길에서는 프레임이 늦게 오고, 확인을 보내야 밀림이 풀린다', async () => {
  const { launcher, page } = await start({ args: ['--mbps', '2'] })
  const p = await page()
  await p.live()
  const app = launcher.last
  await until(() => app.count('start') === 1)
  const holds = () => app.got.filter((m) => m.type === 'hold').map((m) => m.on)
  /** 50만 바이트(4Mbit)를 보내고 다 올 때까지의 시간. */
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
  // 화면이 확인을 보내지 않았으니 데몬은 밀린 것으로 본다.
  expect(holds()).toEqual([true])
  p.send({ type: 'ack', frames: 20 })
  await until(() => holds().length === 2)
  expect(holds()).toEqual([true, false])

  p.send({ check: 'throttle', mbps: null })
  await until(() => p.seen.filter((m) => m.event === 'mbps').length === 2)
  expect(await send()).toBeLessThan(slow / 2)
})

test('느린 길을 다 읽지 않으면 데몬 쪽에 실제로 쌓인다', async () => {
  const { launcher, page } = await start({ args: ['--mbps', '0.5'] })
  const p = await page()
  await p.live()
  const app = launcher.last
  await until(() => app.count('start') === 1)
  app.raw(big(2, 10))
  for (let i = 0; i < 16; i++) app.raw(big(i ? 4 : 3, 50_000))
  // hold가 왔으면 데몬이 16장을 모두 소켓에 쓴 것이다.
  await until(() => app.count('hold') === 1)
  // 같은 연결의 ping은 앞선 프레임 뒤에 줄을 서므로 답이 늦다. 프레임만 늦추거나 버리면 바로 온다.
  p.send({ check: 'rtt' })
  await sleep(1500)
  expect(p.seen.some((m) => m.event === 'rtt')).toBe(false)
  expect(p.frames.length).toBeLessThan(5)
})

for (const mode of ['cut', 'silent'] as const)
  test(`키를 누른 채 끊으면(${mode}) 앱이 release를 받고, 다시 붙을 수 있다`, async () => {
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

// Windows의 kill은 신호를 보내지 않고 바로 끝낸다.
test.skipIf(win).each(['SIGINT', 'SIGTERM'] as const)('%s로 끝내도 등록을 해제한다', async (signal) => {
  const { clients, child, tool, page } = await start()
  await (await page()).live()
  child.kill(signal)
  await until(() => tool.exit !== undefined)
  expect(tool.exit).toBe(0)
  expect(clients.list()).toEqual([])
})

test('해제하지 못하면 알리고 실패로 끝낸다', async () => {
  const { stopDaemon, tool, page } = await start()
  const p = await page()
  await p.live()
  await stopDaemon()
  // 데몬이 닫히면 화면 연결도 닫히므로 새로 붙은 화면으로 끝낸다. 이 화면도 곧 닫히니 열리자마자 보낸다.
  await until(() => p.ws.readyState === p.ws.CLOSED)
  await page({ check: 'end' })
  await until(() => tool.exit !== undefined)
  expect(tool.exit).toBe(1)
  expect(tool.out).toContain('등록을 해제하지 못했다')
  expect(tool.out).not.toMatch(/ECONN|stack|at /)
})
