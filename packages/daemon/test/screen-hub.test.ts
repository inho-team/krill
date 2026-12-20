import { existsSync, mkdirSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { decodeDeviceFrame, encodeDeviceFrame, type ScreenInput, type ScreenStatus } from '@krill/protocol'
import { afterAll, expect, test } from 'vitest'
import { screenEndpoint, ScreenHub, type ScreenHubOptions } from '../src/screen-module/hub.js'
import { encodeWire } from '../src/screen-module/wire.js'
import { FakeHelper, FakeLauncher, readToken } from './fake-helper.js'
import { sleep, testDir, waitFor, win } from './helpers.js'

/** 시험에서 저절로 일어나지 않게 할 시간. */
const NEVER = 600_000
const CLICK: ScreenInput = { type: 'pointer', x: 0.5, y: 0.5, buttons: 1, clicks: 1 }
const LIVE: ScreenStatus = { type: 'status', state: 'live', width: 1920, height: 1080, canControl: true }
const STARTING: ScreenStatus = { type: 'status', state: 'starting' }
const FAILED: ScreenStatus = { type: 'status', state: 'error', code: 'helper_failed' }
const NO_SCREEN: ScreenStatus = { type: 'status', state: 'error', code: 'no_screen_permission' }

const until = (check: () => boolean) => waitFor(() => check() || Promise.reject(new Error(`기다림: ${check}`)))

/** 시험을 함께 돌리므로 정리는 끝에 모아서 한다. */
const cleanups: (() => Promise<void>)[] = []
afterAll(async () => {
  for (const clean of cleanups) await clean()
})

type Extra = Partial<ScreenHubOptions> & { run?: (launcher: FakeLauncher) => Promise<void>; defaultHold?: boolean }

async function setup({ run, defaultHold, ...opts }: Extra = {}) {
  const dir = testDir()
  const launcher: FakeLauncher = new FakeLauncher(dir, run && (() => run(launcher)))
  const logs: string[] = []
  const hub = new ScreenHub({
    dir,
    launcher,
    log: (line) => logs.push(line),
    idleMs: NEVER,
    restartMs: 10,
    keyframeMs: 0,
    ...(defaultHold ? {} : { holdMs: NEVER }),
    ...opts,
  })
  cleanups.push(async () => {
    await hub.close()
    for (const h of launcher.helpers) h.quit()
    await rm(dir, { recursive: true, force: true })
  })
  await hub.listen()
  return { dir, launcher, logs, hub, watch: () => watch(hub) }
}

/** 받은 것을 모으는 화면. */
function watch(hub: ScreenHub) {
  const got = {
    statuses: [] as ScreenStatus[],
    kinds: [] as number[],
    /** 받은 순서. 상태는 이름, 프레임은 kind. */
    order: [] as (string | number)[],
    closed: [] as number[],
  }
  const handle = hub.add({
    send: (data) => {
      if (data instanceof Uint8Array) {
        const { kind } = decodeDeviceFrame(new Uint8Array(data).buffer)
        got.kinds.push(kind)
        got.order.push(kind)
      } else {
        got.statuses.push(data)
        got.order.push(data.state)
      }
    },
    close: (code) => got.closed.push(code),
  })
  return {
    ...got,
    ...handle,
    ack: (frames: number) => handle.input({ type: 'ack', frames }),
    last: () => got.statuses.at(-1),
    live: () => until(() => got.statuses.at(-1)?.state === 'live'),
    shown: () => got.kinds.filter((k) => k !== 2).length,
  }
}

const deltas = (n: number) => Array<4>(n).fill(4)

test('보는 사람이 있을 때만 앱이 돈다', async () => {
  const { launcher, watch } = await setup({ idleMs: 20 })
  expect(launcher.starts).toBe(0)
  const a = watch()
  const b = watch()
  await a.live()
  await b.live()
  expect(launcher.starts).toBe(1)
  expect(a.statuses).toEqual([STARTING, LIVE])
  await until(() => launcher.last.count('start') === 1)
  a.remove()
  b.input(CLICK)
  await until(() => launcher.last.count('pointer') === 1) // 하나가 남아 있으면 계속 돈다
  b.remove()
  await until(() => launcher.last.closed && launcher.stops === 1)
  expect(launcher.starts).toBe(1)
})

test('유휴 시간 안에 다시 보면 앱을 이어 쓴다', async () => {
  const { launcher, watch } = await setup()
  const a = watch()
  await a.live()
  launcher.last.frames(2, 3)
  await until(() => a.shown() === 1)
  a.remove()
  const b = watch()
  expect(b.order).toEqual(['live', 2])
  await until(() => launcher.last.count('keyframe') === 1)
  expect(launcher.starts).toBe(1)
  expect(launcher.last.count('start')).toBe(1)
})

test('토큰이 틀린 접속은 끊고, 맞으면 토큰 파일을 지운다', async () => {
  const { dir, launcher, hub, watch } = await setup({ run: async () => undefined })
  const tokenFile = join(dir, 'screen-token')
  const a = watch()
  await until(() => launcher.starts === 1)
  expect(readToken(dir)).toMatch(/^[0-9a-f]{64}$/)
  if (!win) {
    expect(statSync(tokenFile).mode & 0o777).toBe(0o600)
    expect(statSync(screenEndpoint(dir)).mode & 0o777).toBe(0o600)
    expect(statSync(dir).mode & 0o777).toBe(0o700)
  }
  const first = readToken(dir)
  for (const token of ['', 'x'.repeat(64), '가'.repeat(64)]) {
    const wrong = await FakeHelper.connect(dir)
    wrong.json({ type: 'auth', token })
    wrong.hello()
    await until(() => wrong.closed)
  }
  const noAuth = await FakeHelper.connect(dir)
  noAuth.hello()
  await until(() => noAuth.closed)
  expect(a.statuses).toEqual([STARTING])
  expect(existsSync(tokenFile)).toBe(true)

  await launcher.launch()
  await a.live()
  expect(existsSync(tokenFile)).toBe(false)
  // 같은 토큰으로 둘째 앱은 붙지 못하고, 먼저 붙은 앱은 그대로다.
  const second = await FakeHelper.connect(dir)
  second.json({ type: 'auth', token: first })
  await until(() => second.closed)
  expect(launcher.last.closed).toBe(false)

  await hub.stop(1000)
  const b = watch()
  await until(() => launcher.starts === 2)
  expect(readToken(dir)).not.toBe(first)
  b.remove()
})

test('인증하지 않고 버티는 접속을 끊는다', async () => {
  const { dir } = await setup({ authMs: 20 })
  const silent = await FakeHelper.connect(dir)
  await until(() => silent.closed)
})

test('늦게 온 화면은 설정과 키프레임부터 받는다', async () => {
  const { launcher, watch } = await setup()
  const a = watch()
  await a.live()
  launcher.last.frames(2, 3, 4)
  await until(() => a.shown() === 2)
  const b = watch()
  expect(b.kinds).toEqual([2])
  await until(() => launcher.last.count('keyframe') === 1)
  launcher.last.frames(4, 3, 4)
  await until(() => a.shown() === 5)
  expect(b.kinds).toEqual([2, 3, 4])
  expect(a.kinds).toEqual([2, 3, 4, 4, 3, 4])
})

test('키프레임 요청은 합치되 늦은 요청을 잃지 않는다', async () => {
  const { launcher, watch } = await setup({ keyframeMs: 300 })
  const a = watch()
  await a.live()
  launcher.last.frames(2, 3)
  await until(() => a.shown() === 1)
  const late = [watch(), watch(), watch()]
  await until(() => launcher.last.count('keyframe') === 1)
  launcher.last.frames(3)
  await until(() => late.every((v) => v.shown() === 1))
  const later = watch()
  a.input(CLICK)
  await until(() => launcher.last.count('pointer') === 1)
  expect(launcher.last.count('keyframe')).toBe(1)
  await until(() => launcher.last.count('keyframe') === 2)
  launcher.last.frames(3)
  await until(() => later.shown() === 1)
})

test('가장 빠른 화면도 밀리면 앱이 쉬고, 따라잡으면 잇는다', async () => {
  const { launcher, watch } = await setup()
  const a = watch()
  await a.live()
  const holds = () => launcher.last.got.filter((m) => m.type === 'hold').map((m) => m.on)
  launcher.last.frames(2, 3, ...deltas(14))
  await until(() => a.shown() === 15)
  a.input(CLICK)
  await until(() => launcher.last.count('pointer') === 1)
  expect(holds()).toEqual([]) // 15장까지는 쉬지 않는다. kind 2는 세지 않는다
  launcher.last.frames(4)
  await until(() => holds().length === 1)
  expect(holds()).toEqual([true])
  a.ack(10)
  a.input(CLICK)
  await until(() => launcher.last.count('pointer') === 2)
  expect(holds()).toEqual([true])
  a.ack(11)
  await until(() => holds().length === 2)
  expect(holds()).toEqual([true, false])
})

test('장수가 적어도 오래 밀리면 쉬고, 거의 비운 뒤에 잇는다', async () => {
  const { launcher, watch } = await setup({ holdMs: 100, drainMs: NEVER })
  const a = watch()
  await a.live()
  const app = launcher.last
  const holds = () => app.got.filter((m) => m.type === 'hold').map((m) => m.on)
  /** 앞서 보낸 ack까지 처리된 뒤의 holds. */
  const settled = async () => {
    const before = app.count('pointer')
    a.input(CLICK)
    await until(() => app.count('pointer') === before + 1)
    return holds()
  }
  // 디코더가 몇 장을 붙들고 있거나 화면이 멈춰 있던 것은 밀린 것이 아니다.
  app.frames(2, 3, ...deltas(3))
  await until(() => a.shown() === 4)
  a.ack(1) // 이 화면의 가장 빠른 확인
  await sleep(600)
  app.frames(4, 4)
  await until(() => a.shown() === 6)
  expect(await settled()).toEqual([])
  app.frames(4)
  await until(() => holds().length === 1)
  // 5장 이하여도 오래된 것이 남았으면 깜빡이지 않게 더 기다린다.
  a.ack(2)
  a.ack(3)
  expect(await settled()).toEqual([true])
  a.ack(6)
  await until(() => holds().length === 2)
  expect(holds()).toEqual([true, false])
})

test('쉬는 동안 디코더가 몇 장을 붙들고 있어도 멈춰 있지 않는다', async () => {
  const { launcher, watch } = await setup({ holdMs: 0, drainMs: 50 })
  const a = watch()
  await a.live()
  const holds = () => launcher.last.got.filter((m) => m.type === 'hold').map((m) => m.on)
  launcher.last.frames(2, 3, ...deltas(5))
  await until(() => holds().length === 1)
  a.ack(3) // 남은 3장은 다음 프레임이 와야 나온다
  await until(() => holds().length === 2)
  expect(holds()).toEqual([true, false])
})

test('왕복이 긴 망은 밀린 것으로 보지 않는다', async () => {
  const { launcher, watch } = await setup({ holdMs: 100 })
  const a = watch()
  await a.live()
  launcher.last.frames(2, 3)
  await until(() => a.shown() === 1)
  await sleep(600)
  a.ack(1)
  launcher.last.frames(...deltas(8))
  await until(() => a.shown() === 9)
  await sleep(200)
  launcher.last.frames(4)
  await until(() => a.shown() === 10)
  a.input(CLICK)
  await until(() => launcher.last.count('pointer') === 1)
  expect(launcher.last.count('hold')).toBe(0)
})

type Line = {
  ms: number
  mbps: number
  rttMs: (at: number) => number
  /** n번째 프레임의 크기(KB) */
  kb: (n: number) => number
  /** 디코더가 붙드는 장수 */
  keeps?: number
  /** 한쪽 방향마다 더해지는 평균 지연. 순서는 바뀌지 않는다. */
  jitterMs?: number
}

/** 앱(60fps)과 망, 디코더를 흉내 낸다. 프레임을 보낸 시각과 그린 시각을 주고, rate는 앱이 쉬지 않은 비율이다. */
async function stream({ ms, mbps, rttMs, kb, keeps = 0, jitterMs = 0, ...opts }: Line & Extra) {
  const { launcher, hub } = await setup({ defaultHold: true, ...opts })
  const start = performance.now()
  const now = () => performance.now() - start
  let seed = 1
  const jitter = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return -Math.log(1 - seed / 2 ** 32) * jitterMs
  }
  const sent: number[] = []
  const drawn: number[] = []
  const delays: number[] = []
  const [line, down, up] = [{ at: 0 }, { at: 0 }, { at: 0 }]
  let arrived = 0
  const after = (way: { at: number }, at: number, run: () => void) => {
    way.at = Math.max(way.at, at + jitter())
    setTimeout(run, way.at - now())
  }
  const viewer = hub.add({
    send: (data) => {
      if (!(data instanceof Uint8Array) || data[0] === 2) return
      sent.push(now())
      line.at = Math.max(line.at, now()) + (data.length * 8) / (mbps * 1000)
      const half = rttMs(now()) / 2
      after(down, line.at + half, () => {
        const shown = ++arrived - keeps
        if (shown <= 0) return
        drawn.push(now())
        delays.push(now() - sent[shown - 1]!)
        after(up, now() + half, () => viewer.input({ type: 'ack', frames: shown }))
      })
    },
    close: () => undefined,
  })
  await until(() => launcher.last.count('start') === 1)
  const app = launcher.last
  app.frames(2, 3)
  let ticks = 0
  let frames = 0
  for (let next = now(); now() < ms; await sleep(Math.max(0, (next += 1000 / 60) - now()))) {
    ticks++
    if (app.got.findLast((m) => m.type === 'hold')?.on === true) continue
    app.raw(encodeWire(2, encodeDeviceFrame(4, 1920, 1080, 0, Buffer.alloc(kb(frames++) * 1024))))
  }
  const p95 = delays.sort((a, b) => a - b)[Math.floor(delays.length * 0.95)]!
  return { sent, drawn, p95, rate: frames / ticks }
}

test('디코더가 몇 장을 붙들고 있어도 느린 망에서 멈춤이 이어지지 않는다', async () => {
  const line = { ms: 5000, mbps: 2, rttMs: () => 20, kb: () => 10 }
  const [plain, ...keeping] = await Promise.all([0, 1, 2, 3].map((keeps) => stream({ ...line, keeps })))
  for (const { drawn } of keeping) expect(drawn.length).toBeGreaterThan(plain!.drawn.length * 0.75)
})

test('보는 중에 왕복이 늘어나도 장수를 되찾는다', async () => {
  const rttMs = (at: number) => (at < 1000 ? 20 : 200)
  const { sent } = await stream({ ms: 4000, mbps: 100, rttMs, kb: () => 10, tripWindowMs: 300 })
  const during = (from: number) => sent.filter((at) => at >= from && at < from + 900).length
  expect(during(3000)).toBeGreaterThan(during(50) * 0.8)
})

test('밀리지 않은 망에서는 프레임 크기와 확인 간격이 들쭉날쭉해도 쉬지 않는다', async () => {
  // 10초마다 오던 키프레임처럼 가끔 큰 것도 섞는다.
  const kb = (n: number) => (n % 200 === 100 ? 100 : 1 + ((n * 37) % 50))
  const lines = [100, 150, 200].map((rtt) => stream({ ms: 6000, mbps: 50, rttMs: () => rtt, kb, jitterMs: 5 }))
  for (const { rate } of await Promise.all(lines)) expect(rate).toBeGreaterThan(55 / 60)
})

test('2Mbps에서 프레임이 커도 지연이 1초를 넘지 않는다', async () => {
  const { p95 } = await stream({ ms: 6000, mbps: 2, rttMs: () => 5, kb: () => 23 })
  expect(p95).toBeLessThan(1000)
})

test('빠른 화면이 따라오면 느린 화면이 오래 밀려도 쉬지 않는다', async () => {
  const { launcher, watch } = await setup({ holdMs: 50 })
  const fast = watch()
  const slow = watch()
  await slow.live()
  launcher.last.frames(2, 3, ...deltas(9))
  await until(() => slow.shown() === 10 && fast.shown() === 10)
  fast.ack(10)
  await sleep(80)
  launcher.last.frames(4)
  await until(() => fast.shown() === 11)
  fast.input(CLICK)
  await until(() => launcher.last.count('pointer') === 1)
  expect(launcher.last.count('hold')).toBe(0)
  fast.remove()
  await until(() => launcher.last.count('hold') === 1) // 남은 화면은 밀려 있다
})

test('쉬는 동안 새 화면이 오거나 빠른 화면만 나가도 다시 맞춘다', async () => {
  const { launcher, watch } = await setup()
  const holds = () => launcher.last.got.filter((m) => m.type === 'hold').map((m) => m.on)
  const slow = watch()
  await slow.live()
  launcher.last.frames(2, 3, ...deltas(15))
  await until(() => holds().length === 1)
  const fresh = watch()
  await until(() => launcher.last.count('keyframe') === 1)
  expect(holds()).toEqual([true, false])
  fresh.remove()
  await until(() => holds().length === 3)
  expect(holds()).toEqual([true, false, true])
})

test('느린 화면만 건너뛰고 빠른 화면은 다 받는다', async () => {
  const { launcher, watch } = await setup()
  const fast = watch()
  const slow = watch()
  await slow.live()
  launcher.last.frames(2, 3)
  await until(() => slow.shown() === 1 && fast.shown() === 1)
  fast.ack(1)
  for (let i = 12; i <= 100; i += 11) {
    launcher.last.frames(...deltas(11))
    await until(() => fast.shown() === i)
    fast.ack(i)
  }
  expect(slow.shown()).toBe(46)
  expect(launcher.last.count('hold')).toBe(0)

  const asked = launcher.last.count('keyframe')
  slow.ack(40)
  launcher.last.frames(3) // 아직 6장이 밀려 있어 건너뛴다
  await until(() => fast.shown() === 101)
  expect(slow.shown()).toBe(46)
  slow.ack(41)
  await until(() => launcher.last.count('keyframe') === asked + 1)
  launcher.last.frames(4, 2, 3, 4)
  await until(() => fast.shown() === 104)
  expect(slow.kinds.slice(47)).toEqual([2, 3, 4])
})

test('멈춘 사이 바뀐 설정은 다시 시작할 때 키프레임보다 먼저 준다', async () => {
  const { launcher, watch } = await setup()
  const fast = watch()
  const slow = watch()
  await slow.live()
  launcher.last.frames(2, 3, ...deltas(46), 2)
  launcher.last.hello({ width: 1280 }) // 앞의 프레임이 모두 처리된 것을 상태로 안다
  await until(() => slow.last()?.width === 1280)
  expect([fast.kinds.length, slow.kinds.length]).toEqual([47, 47]) // 설정 하나와 46장에서 멈췄다
  slow.ack(46)
  launcher.last.frames(3)
  await until(() => slow.shown() === 47)
  expect(slow.kinds.slice(-2)).toEqual([2, 3])
})

test('권한이 없으면 이유를 알리고 화면을 시작하지 않는다', async () => {
  const { launcher, watch } = await setup()
  launcher.hello = { screen: false }
  const a = watch()
  await until(() => a.last()?.state === 'error')
  expect(a.statuses).toEqual([STARTING, NO_SCREEN])
  a.input(CLICK)
  launcher.last.frames(2, 3)
  // 보는 중에 허용한 앱이 hello를 다시 보내면 그때 시작한다. 앞의 입력과 프레임은 버려졌다.
  launcher.last.hello()
  await a.live()
  await until(() => launcher.last.got.length === 1)
  expect(launcher.last.got).toEqual([{ type: 'start' }])
  expect(a.kinds).toEqual([])
})

test('모니터가 꺼져 크기를 모르면 시작시키고, 크기를 알린 뒤에 live가 된다', async () => {
  const { launcher, watch } = await setup()
  launcher.hello = { width: 0, height: 0 }
  const a = watch()
  await until(() => launcher.starts === 1 && launcher.last.count('start') === 1)
  expect(a.statuses).toEqual([STARTING])
  launcher.last.hello()
  await a.live()
  launcher.last.frames(2, 3)
  await until(() => a.shown() === 1)
  expect(a.statuses).toEqual([STARTING, LIVE])
  expect(launcher.last.got).toEqual([{ type: 'start' }])
  expect(launcher.starts).toBe(1)
})

test('권한이 없던 앱에 새 화면이 오면 앱을 새로 띄워 다시 확인한다', async () => {
  const { launcher, watch } = await setup({ restartMs: NEVER })
  launcher.hello = { screen: false }
  const a = watch()
  for (let i = 2; i <= 5; i++) {
    await until(() => a.last()?.state === 'error')
    if (i === 5) launcher.hello = {}
    watch()
    expect(a.last()).toEqual(STARTING)
    await until(() => launcher.starts === i)
  }
  await a.live() // 일부러 다시 띄운 것은 죽은 횟수에 넣지 않는다
  expect(launcher.helpers.slice(0, -1).every((h) => h.closed)).toBe(true)
  expect(launcher.stops).toBe(4)
})

test('입력 권한만 없으면 보기 전용이다', async () => {
  const { launcher, watch } = await setup()
  launcher.hello = { input: false }
  const a = watch()
  await a.live()
  expect(a.last()).toEqual({ ...LIVE, canControl: false })
  a.input(CLICK)
  // 보는 사람이 있으면 앱을 이어 쓴다.
  const b = watch()
  await until(() => launcher.last.count('keyframe') === 1)
  expect(launcher.last.count('pointer')).toBe(0)
  expect(launcher.starts).toBe(1)
  // 아무도 안 볼 때 새로 온 화면은 권한을 다시 확인한다.
  a.remove()
  b.remove()
  launcher.hello = {}
  const c = watch()
  await c.live()
  expect(c.last()).toEqual(LIVE)
  expect(launcher.starts).toBe(2)
})

test('조작할 수 없는 때의 입력과 ack는 앱에 닿지 않는다', async () => {
  const { launcher, watch } = await setup()
  const a = watch()
  const b = watch()
  a.input({ type: 'text', text: '시작 전' })
  await a.live()
  a.ack(0)
  a.remove()
  a.remove()
  a.input({ type: 'text', text: '나간 뒤' })
  b.input(CLICK)
  await until(() => launcher.last.count('pointer') === 1)
  expect(launcher.last.got).toEqual([{ type: 'start' }, { type: 'release' }, CLICK])
})

test('화면이 나가면 눌린 키를 떼게 한다', async () => {
  const { launcher, watch } = await setup()
  const a = watch()
  await a.live()
  a.input({ type: 'key', code: 'ShiftLeft', down: true, mods: 1 })
  a.remove()
  await until(() => launcher.last.count('release') === 1)
  expect(launcher.last.got.map((m) => m.type)).toEqual(['start', 'key', 'release'])
})

test('앱이 죽으면 다시 띄우고, 세 번 죽으면 멈춘다', async () => {
  const { launcher, watch } = await setup()
  const a = watch()
  for (let i = 1; i <= 3; i++) {
    await until(() => a.statuses.length === 2 * i) // 뜰 때마다 starting, live
    launcher.last.quit()
  }
  await until(() => a.last()?.state === 'error')
  expect(a.statuses).toEqual([STARTING, LIVE, STARTING, LIVE, STARTING, LIVE, FAILED])
  expect(launcher.starts).toBe(3)
  const b = watch() // 새 화면이 오면 다시 해 본다
  await b.live()
  expect(a.last()).toEqual(LIVE)
  expect(launcher.starts).toBe(4)
})

test('오래전에 죽은 것은 세지 않는다', async () => {
  const { launcher, watch } = await setup({ deathWindowMs: 0 })
  const a = watch()
  for (let i = 1; i <= 5; i++) {
    await until(() => a.statuses.length === 2 * i) // 뜰 때마다 starting, live
    launcher.last.quit()
  }
  await until(() => a.statuses.length === 12)
  expect(a.last()).toEqual(LIVE)
  expect(launcher.starts).toBe(6)
})

test('다시 뜬 앱은 설정과 키프레임부터 잇고 밀린 화면도 막히지 않는다', async () => {
  const { launcher, watch } = await setup()
  const a = watch()
  await a.live()
  launcher.last.frames(2, 3, ...deltas(60))
  await until(() => a.shown() === 46)
  launcher.last.quit()
  await until(() => launcher.starts === 2 && a.last()?.state === 'live')
  launcher.last.frames(2, 3, 4) // 아직 밀려 있어 못 받는다
  await until(() => launcher.last.got.some((m) => m.type === 'hold' && m.on === true))
  expect(a.shown()).toBe(46)
  a.ack(46)
  await until(() => launcher.last.count('keyframe') === 1)
  expect(launcher.last.got.at(-2)).toEqual({ type: 'hold', on: false })
  launcher.last.frames(4, 3, 4)
  await until(() => a.shown() === 48)
  expect(a.order.slice(-4)).toEqual(['live', 2, 3, 4])
})

test.each([
  ['모르는 종류', Buffer.from([0, 0, 0, 1, 9])],
  ['너무 큰 묶음', Buffer.from([0xff, 0xff, 0xff, 0xff])],
  ['깨진 JSON', encodeWire(1, Buffer.from('{'))],
  ['모르는 JSON', encodeWire(1, Buffer.from('{"type":"x"}'))],
  ['짧은 프레임', encodeWire(2, Buffer.from([3]))],
  ['모르는 프레임', encodeWire(2, Buffer.alloc(16, 9))],
  ['설정 없는 키프레임', encodeWire(2, Buffer.concat([Buffer.from([3]), Buffer.alloc(15)]))],
])('앱이 잘못 보내면 끊고 다시 띄운다: %s', async (_name, bytes) => {
  const { launcher, watch } = await setup()
  const a = watch()
  await a.live()
  const first = launcher.last
  first.raw(bytes)
  await until(() => first.closed && launcher.starts === 2)
  await a.live()
})

test('띄우기가 실패하면 죽은 것으로 세고, 로그에 오류 내용을 남기지 않는다', async () => {
  const run = async () => {
    throw Object.assign(new Error('비밀 경로'), { code: 'ENOENT' })
  }
  const { launcher, logs, watch } = await setup({ run })
  const a = watch()
  await until(() => a.last()?.state === 'error')
  expect(a.last()).toEqual(FAILED)
  expect(launcher.starts).toBe(3)
  expect(logs.join('\n')).toContain('ENOENT')
  expect(logs.join('\n')).not.toContain('비밀')
})

test('앱이 제때 붙지 않으면 죽은 것으로 센다', async () => {
  const { launcher, watch } = await setup({ connectMs: 20, run: async () => undefined })
  const a = watch()
  await until(() => a.last()?.state === 'error')
  expect(a.last()).toEqual(FAILED)
  expect(launcher.starts).toBe(3)
})

test('띄우는 중에 멈추면 앱을 끝내고 늦은 접속을 받지 않는다', async () => {
  let go!: () => void
  const gate = new Promise<void>((r) => (go = r))
  const { dir, launcher, hub, watch } = await setup({ run: () => gate })
  const a = watch()
  await until(() => launcher.starts === 1)
  const token = readToken(dir)
  const stopped = hub.stop(4403)
  expect(a.closed).toEqual([4403])
  expect(existsSync(join(dir, 'screen-token'))).toBe(false)
  const late = await FakeHelper.connect(dir)
  late.json({ type: 'auth', token })
  await until(() => late.closed)
  go()
  await stopped
  expect([launcher.starts, launcher.stops]).toEqual([1, 1])
  expect(a.statuses).toEqual([STARTING])
})

test('띄우기 전에 멈추면 띄우지 않는다', async () => {
  const { dir, launcher, hub, watch } = await setup()
  watch()
  await hub.stop(4403)
  expect(launcher.starts).toBe(0)
  expect(existsSync(join(dir, 'screen-token'))).toBe(false)
})

test('멈추면 화면을 닫고 입력을 버리며, 다시 열 수 있다', async () => {
  const { launcher, hub, watch } = await setup()
  const a = watch()
  await a.live()
  const helper = launcher.last
  const stopped = hub.stop(4403)
  a.input(CLICK)
  await stopped
  await until(() => helper.closed)
  expect(helper.count('pointer')).toBe(0)
  expect(a.closed).toEqual([4403])
  const b = watch()
  await b.live()
  a.input(CLICK)
  b.input({ type: 'text', text: 'b' })
  await until(() => launcher.last.count('text') === 1)
  expect(launcher.last.count('pointer')).toBe(0)
})

test('닫은 뒤에는 화면도 권한 확인도 받지 않는다', async () => {
  const { dir, launcher, hub, watch } = await setup()
  await hub.close()
  expect(watch().closed).toEqual([1001])
  await expect(hub.askPermission()).rejects.toThrow()
  await expect(FakeHelper.connect(dir)).rejects.toThrow()
  expect(launcher.starts).toBe(0)
})

test('권한 확인은 앱을 띄워 빠진 것을 청하고, 다시 물으면 새로 띄운다', async () => {
  const seen: object[] = []
  const { launcher, hub } = await setup({ onPermission: (p) => seen.push(p) })
  launcher.hello = { screen: false, input: false }
  expect(await hub.askPermission()).toEqual({ screen: false, input: false })
  await until(() => launcher.last.got.length === 1)
  expect(launcher.last.got).toEqual([{ type: 'request' }])
  launcher.hello = {}
  expect(await hub.askPermission()).toEqual({ screen: true, input: true })
  expect(launcher.starts).toBe(2)
  expect(await hub.askPermission()).toEqual({ screen: true, input: true })
  expect(launcher.starts).toBe(2)
  expect(launcher.last.got).toEqual([]) // 보는 사람이 없으면 캡처하지 않는다
  expect(seen).toEqual([
    { screen: false, input: false },
    { screen: true, input: true },
  ])
})

test('권한 확인이 끝난 앱도 유휴 시간이 지나면 끝낸다', async () => {
  const { launcher, hub } = await setup({ idleMs: 20 })
  await hub.askPermission()
  await until(() => launcher.last.closed && launcher.stops === 1)
})

test('앱이 계속 실패하거나 멈추면 권한 확인도 끝난다', async () => {
  const failing = await setup({ run: () => Promise.reject(new Error('x')) })
  await expect(failing.hub.askPermission()).rejects.toThrow('화면 앱')
  const waiting = await setup({ run: async () => undefined })
  const asked = expect(waiting.hub.askPermission()).rejects.toThrow('화면 앱')
  await waiting.hub.stop(4403)
  await asked
})

test('권한 저장이 실패해도 화면은 나온다', async () => {
  const onPermission = () => {
    throw new Error('디스크')
  }
  const { launcher, watch } = await setup({ onPermission })
  await watch().live()
  expect(launcher.starts).toBe(1)
})

test.skipIf(win)('앞선 데몬이 남긴 소켓만 치우고 연다', async () => {
  const dir = testDir()
  mkdirSync(dir, { mode: 0o700 })
  cleanups.push(() => rm(dir, { recursive: true, force: true }))
  const launcher = new FakeLauncher(dir)
  const hub = () => new ScreenHub({ dir, launcher, log: () => undefined })
  // 다른 이름으로 연 소켓을 옮기면, 서버를 닫아도 파일이 남는다.
  const old = createServer()
  await new Promise<void>((r) => old.listen(join(dir, 'old.sock'), r))
  renameSync(join(dir, 'old.sock'), screenEndpoint(dir))
  await new Promise((r) => old.close(r))
  expect(existsSync(screenEndpoint(dir))).toBe(true)
  const first = hub()
  await first.listen()
  await first.close()

  writeFileSync(screenEndpoint(dir), '소켓이 아님')
  await expect(hub().listen()).rejects.toThrow()
  expect(existsSync(screenEndpoint(dir))).toBe(true)
})

test.skipIf(win)('소켓 경로가 너무 길면 알기 쉬운 오류를 낸다', () => {
  expect(() => screenEndpoint(`/tmp/${'a'.repeat(100)}`)).toThrow('화면 소켓 경로가 너무 길다')
})
