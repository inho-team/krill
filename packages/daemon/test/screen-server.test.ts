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
  waitFor(() => check() || Promise.reject(new Error(`기다림: ${check}`)), ms)

/** 시험을 함께 돌리므로 정리는 끝에 모아서 한다. */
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
          fail(new Error('열렸다'))
        })
        .on('error', () => undefined)
    })
  const put = (body: unknown, headers: Record<string, string> = { authorization: `Bearer ${token}` }) =>
    fetch(`http://127.0.0.1:${daemon.port}/v1/screen`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })
  /** Pitter 서버처럼 터미널 연결에 붙어 받은 메시지를 모은다. */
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

/** Pitter 서버처럼 화면 하나에 붙는다. */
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

test('기본은 꺼짐이고 403으로 거절한다', async () => {
  const { launcher, setting, refused } = await start()
  expect(setting.get()).toBe(false)
  expect(await refused()).toBe(403)
  expect(launcher.starts).toBe(0)
})

test('토큰이 없으면 401, Origin이 있으면 403', async () => {
  const { launcher, token, refused } = await start({ on: true })
  expect(await refused({})).toBe(401)
  expect(await refused({ authorization: 'Bearer x' })).toBe(401)
  expect(await refused({ authorization: `Bearer ${token}`, origin: 'http://127.0.0.1' })).toBe(403)
  expect(launcher.starts).toBe(0)
})

test('화면을 맡지 않는 데몬은 켜져 있어도 404다', async () => {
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

test('켜면 프레임이 오고 입력이 앱에 닿는다', async () => {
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

test('보는 중에 끄면 2초 안에 4403으로 닫히고 앱 소켓도 닫힌다', async () => {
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

test('끈 뒤에 보낸 입력은 앱에 닿지 않는다', async () => {
  const { launcher, setting, watch, refused } = await start({ on: true })
  const a = await watch()
  await a.live()
  const helper = launcher.last
  a.ws.pause() // 닫기에 답하지 않는 화면
  setting.set(false)
  expect(await refused()).toBe(403) // 이 순간 데몬이 끈 것을 알아챈다
  a.send(CLICK)
  // 답하지 않아도 데몬이 곧 연결을 없앤다.
  await waitFor(() => {
    if (a.ws.readyState !== a.ws.OPEN) return
    a.send(CLICK)
    throw new Error('아직 열려 있다')
  }, 5000)
  await until(() => helper.closed)
  expect(helper.count('pointer')).toBe(0)
  expect(launcher.starts).toBe(1)
})

test('모르는 입력은 무시하고 연결을 유지한다', async () => {
  const { launcher, watch } = await start({ on: true })
  const a = await watch()
  await a.live()
  for (const bad of ['{깨짐', 'null', '{"type":"모름"}', JSON.stringify({ ...CLICK, x: 2 })]) a.ws.send(bad)
  a.send(CLICK)
  await until(() => launcher.last.count('pointer') === 1)
  expect(launcher.last.got).toEqual([{ type: 'start' }, CLICK])
  expect(a.closed).toEqual([])
})

test('너무 큰 입력은 그 연결을 끊고 눌린 키를 뗀다', async () => {
  const { launcher, watch } = await start({ on: true })
  const a = await watch()
  await a.live()
  a.ws.send('x'.repeat(2 * 1024 * 1024 + 1))
  await until(() => launcher.last.count('release') === 1)
  await until(() => a.closed.length === 1)
})

test('설정 파일이 깨지면 꺼짐으로 본다', async () => {
  const { dir, launcher, logs, setting, watch, refused } = await start({ on: true })
  const a = await watch()
  await a.live()
  writeFileSync(join(dir, 'screen.json'), '{"enabled":')
  expect(setting.get()).toBe(false)
  expect(await refused()).toBe(403)
  expect(await refused()).toBe(403)
  await until(() => a.closed.length === 1)
  expect(a.closed).toEqual([4403])
  expect(logs.filter((l) => l.includes('screen.json'))).toHaveLength(1) // 확인할 때마다 되풀이하지 않는다
  expect(launcher.starts).toBe(1)
  writeFileSync(join(dir, 'screen.json'), '{"enabled":"true"}')
  expect(setting.get()).toBe(false)
  setting.set(true)
  await (await watch()).live()
})

test('등록을 해제하면 화면도 4401로 끊긴다', async () => {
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

test('말없이 끊긴 화면도 눌린 키를 뗀다', async () => {
  const { launcher, watch } = await start({ on: true, pingMs: 100 })
  const a = await watch({ autoPong: false })
  await until(() => launcher.helpers.length === 1 && launcher.last.count('release') === 1)
  await until(() => a.closed.length === 1)
})

test('화면은 터미널보다 자주 살아 있는지 묻는다', async () => {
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
  // 기본 간격으로 화면은 5초와 10초, 터미널은 15초에 처음 묻는다.
  await until(() => pings.screen === 2)
  expect(pings.terminal).toBe(0)
})

test('꺼짐에서 켜질 때만 권한을 청하고, 앱이 알린 권한을 저장한다', async () => {
  const { dir, launcher, setting, watch } = await start({ hello: { screen: false, input: false } })
  expect(setting.permission()).toBeUndefined()
  setting.set(true)
  await until(() => launcher.helpers.length === 1 && launcher.last.count('request') === 1)
  expect(setting.permission()).toEqual({ screen: false, input: false })
  if (!win) expect(statSync(join(dir, 'screen-status.json')).mode & 0o777).toBe(0o600)
  // 허용한 뒤 화면을 열면 저장한 값도 바뀐다.
  launcher.hello = {}
  await (await watch()).live()
  expect(setting.permission()).toEqual({ screen: true, input: true })
})

test('켜진 채로 데몬이 뜨면 권한을 다시 청하지 않는다', async () => {
  const { launcher, watch } = await start({ on: true, hello: { input: false } })
  const a = await watch()
  await a.live()
  a.ws.close()
  await until(() => launcher.last.count('release') === 1)
  expect(launcher.last.got).toEqual([{ type: 'start' }, { type: 'release' }])
  expect(launcher.starts).toBe(1)
})

test('권한을 확인하는 중에 끄고 바로 켜도 앱이 겹치지 않고, 닫으면 남지 않는다', async () => {
  const { launcher, logs, setting, daemon, refused, watch } = await start({ run: async () => undefined })
  setting.set(true)
  await until(() => launcher.starts === 1)
  setting.set(false)
  expect(await refused()).toBe(403)
  setting.set(true)
  const a = await watch()
  await until(() => launcher.starts === 2)
  expect(launcher.stops).toBe(1) // 앞선 앱을 끝낸 뒤에 띄웠다
  expect(logs.filter((l) => l.includes('권한을 확인하지 못했다'))).toHaveLength(1)
  await daemon.close()
  expect([launcher.starts, launcher.stops]).toEqual([2, 2])
  await until(() => a.closed.length === 1)
})

test('꺼진 채로 닫아도, 보는 중에 닫아도 앱이 남지 않는다', async () => {
  const off = await start()
  await off.daemon.close()
  expect(off.launcher.starts).toBe(0)
  const on = await start({ on: true })
  await (await on.watch()).live()
  await on.daemon.close()
  expect(on.launcher.stops).toBe(1)
  await until(() => on.launcher.last.closed)
})

test('앱이 끝나기를 기다리며 닫는 동안 새 연결을 받지 않는다', async () => {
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

test('앱을 띄우지 못하면 오류 코드만 남기고 계속 돈다', async () => {
  const run = () => Promise.reject(Object.assign(new Error('/비밀/경로'), { code: 'ENOENT' }))
  const { logs, setting, watch } = await start({ run })
  setting.set(true)
  await until(() => logs.some((l) => l.includes('권한을 확인하지 못했다')))
  expect(logs.join('\n')).toContain('ENOENT')
  expect(logs.join('\n')).not.toContain('비밀')
  expect((await watch()).closed).toEqual([])
})

test.skipIf(win)('화면 소켓을 열지 못하면 포트를 놓고 실패한다', async () => {
  const dir = testDir()
  const launcher = new FakeLauncher(dir)
  const first = await startDaemon({ dir, port: 0, log: () => undefined })
  const { port } = first
  await first.close()
  cleanups.push(() => cleanup(dir))
  writeFileSync(join(dir, 'screen.sock'), '소켓이 아님')
  await expect(startDaemon({ dir, port, screen: launcher, log: () => undefined })).rejects.toThrow()
  await (await startDaemon({ dir, port, log: () => undefined })).close()
})

test('hello가 화면 상태를 알리고, 원격으로 켜면 모든 연결에 알린다', async () => {
  const { put, link, setting, launcher } = await start({ hello: { screen: true, input: true } })
  const [a, b] = [await link(), await link()]
  const screens = (got: Record<string, unknown>[]) => got.filter((m) => m.type === 'screen')
  expect(a[0]).toMatchObject({ type: 'hello', screen: { enabled: false } })
  expect(a[0]).toMatchObject({ terminals: false }) // 이 시험의 데몬은 화면 전용이다
  const res = await put({ enabled: true })
  expect(res.status).toBe(200)
  expect(await res.json()).toEqual({ enabled: true })
  expect(setting.get()).toBe(true)
  // 켠 직후 알리고, 앱이 권한을 알리면 한 번 더 알린다.
  await until(() => screens(a).length === 2 && screens(b).length === 2)
  for (const got of [a, b]) {
    expect(screens(got)[0]).toEqual({ type: 'screen', screen: { enabled: true } })
    expect(screens(got)[1]).toMatchObject({ screen: { enabled: true, permission: { screen: true, input: true } } })
  }
  // 같은 값을 다시 보내도 200이고 알림은 없다.
  expect((await put({ enabled: true })).status).toBe(200)
  await new Promise((r) => setTimeout(r, 200))
  expect(screens(a)).toHaveLength(2)
  expect(launcher.starts).toBe(1)
  // 새 연결은 hello에서 바로 알게 된다.
  expect((await link())[0]).toMatchObject({ screen: { enabled: true, permission: { screen: true, input: true } } })
})

test('screen 명령처럼 파일로 바꾼 상태도 연결에 알린다', async () => {
  const { link, setting } = await start()
  const a = await link()
  setting.set(true)
  await until(() => a.some((m) => m.type === 'screen'))
  expect(a.find((m) => m.type === 'screen')).toMatchObject({ screen: { enabled: true } })
})

test('원격으로 끄면 답하기 전에 보던 화면이 4403으로 닫히기 시작하고 새 접속은 403이다', async () => {
  const { put, watch, refused, link, launcher } = await start({ on: true })
  const a = await watch()
  await a.live()
  const got = await link()
  const res = await put({ enabled: false })
  expect(res.status).toBe(200)
  expect(await res.json()).toMatchObject({ enabled: false })
  // 답을 받은 시점에는 이미 새 접속을 막고 있다.
  expect(await refused()).toBe(403)
  await until(() => a.closed.length === 1, 2000)
  expect(a.closed).toEqual([4403])
  await until(() => launcher.stops === 1)
  expect(got.filter((m) => m.type === 'screen').at(-1)).toMatchObject({ screen: { enabled: false } })
})

test('켜기 요청은 토큰·본문·Origin·화면 모듈을 확인한다', async () => {
  const { put, dir, token, daemon } = await start({ on: true })
  const file = join(dir, 'screen.json')
  const before = readFileSync(file, 'utf8')
  const bearer = { authorization: `Bearer ${token}` }
  expect((await put({ enabled: false }, {})).status).toBe(401)
  expect((await put({ enabled: false }, { authorization: 'Bearer x' })).status).toBe(401)
  expect((await put({ enabled: false }, { ...bearer, origin: 'http://127.0.0.1' })).status).toBe(403)
  for (const bad of [{ enabled: 'false' }, {}, null, '{깨짐', '[]'])
    expect((await put(bad, bearer)).status, JSON.stringify(bad)).toBe(400)
  expect((await put({ enabled: false, pad: 'x'.repeat(5000) }, bearer)).status).toBe(413)
  expect(readFileSync(file, 'utf8')).toBe(before)
  expect(daemon.port).toBeGreaterThan(0)
})

test('화면 모듈이 없는 데몬은 켜기 요청에 404로 답하고 파일을 만들지 않는다', async () => {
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
