import { existsSync, mkdirSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { decodeDeviceFrame, type ScreenInput, type ScreenStatus } from '@pitter/protocol'
import { afterAll, expect, test } from 'vitest'
import { screenEndpoint, ScreenHub, type ScreenHubOptions } from '../src/screen-module/hub.js'
import { encodeWire } from '../src/screen-module/wire.js'
import { FakeHelper, FakeLauncher, readToken } from './fake-helper.js'
import { sleep, testDir, waitFor, win } from './helpers.js'

/** Times that keep things from happening by themselves in tests. */
const NEVER = 600_000
const CLICK: ScreenInput = { type: 'pointer', x: 0.5, y: 0.5, buttons: 1, clicks: 1 }
const LIVE: ScreenStatus = { type: 'status', state: 'live', width: 1920, height: 1080, canControl: true }
const STARTING: ScreenStatus = { type: 'status', state: 'starting' }
const FAILED: ScreenStatus = { type: 'status', state: 'error', code: 'helper_failed' }
const NO_SCREEN: ScreenStatus = { type: 'status', state: 'error', code: 'no_screen_permission' }

const until = (check: () => boolean) => waitFor(() => check() || Promise.reject(new Error(`waiting: ${check}`)))

/** Tests run concurrently, so cleanup is collected and done at the end. */
const cleanups: (() => Promise<void>)[] = []
afterAll(async () => {
  for (const clean of cleanups) await clean()
})

type Extra = Partial<ScreenHubOptions> & { run?: (launcher: FakeLauncher) => Promise<void> }

async function setup({ run, ...opts }: Extra = {}) {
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
    holdMs: NEVER,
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

/** A screen that collects what it receives. */
function watch(hub: ScreenHub) {
  const got = {
    statuses: [] as ScreenStatus[],
    kinds: [] as number[],
    /** In the order received. The name for states, the kind for frames. */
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

test('the app runs only while someone is viewing', async () => {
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
  await until(() => launcher.last.count('pointer') === 1) // keeps running while one remains
  b.remove()
  await until(() => launcher.last.closed && launcher.stops === 1)
  expect(launcher.starts).toBe(1)
})

test('viewing again within the idle time reuses the app', async () => {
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

test('a connection with a wrong token is dropped, and a correct one deletes the token file', async () => {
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
  // A second app cannot connect with the same token, and the app connected first is unaffected.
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

test('drops a connection that lingers without authenticating', async () => {
  const { dir } = await setup({ authMs: 20 })
  const silent = await FakeHelper.connect(dir)
  await until(() => silent.closed)
})

test('a screen that joins late first receives the configuration and a keyframe', async () => {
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

test('keyframe requests are merged but late requests are not lost', async () => {
  const keyframeMs = 300
  const { launcher, watch } = await setup({ keyframeMs })
  const a = watch()
  await a.live()
  launcher.last.frames(2, 3)
  await until(() => a.shown() === 1)
  const start = performance.now()
  const late = [watch(), watch(), watch()]
  await until(() => launcher.last.count('keyframe') === 1)
  launcher.last.frames(3)
  await until(() => late.every((v) => v.shown() === 1))
  const later = watch()
  a.input(CLICK)
  await until(() => launcher.last.count('pointer') === 1)
  // Under heavy load the next keyframe may already be requested before the pointer reply.
  await until(() => launcher.last.count('keyframe') >= 2)
  expect(performance.now() - start).toBeGreaterThanOrEqual(keyframeMs - 2)
  expect(launcher.last.count('keyframe')).toBe(2)
  launcher.last.frames(3)
  await until(() => later.shown() === 1)
})

test('the app pauses when even the fastest screen is behind, and resumes once it catches up', async () => {
  const { launcher, watch } = await setup()
  const a = watch()
  await a.live()
  const holds = () => launcher.last.got.filter((m) => m.type === 'hold').map((m) => m.on)
  launcher.last.frames(2, 3, ...deltas(14))
  await until(() => a.shown() === 15)
  a.input(CLICK)
  await until(() => launcher.last.count('pointer') === 1)
  expect(holds()).toEqual([]) // no pause up to 15 frames. kind 2 is not counted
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

test('pauses when behind for long even with few frames, and resumes after nearly draining', async () => {
  const { launcher, watch } = await setup({ holdMs: 100, drainMs: NEVER })
  const a = watch()
  await a.live()
  const app = launcher.last
  const holds = () => app.got.filter((m) => m.type === 'hold').map((m) => m.on)
  /** holds after the previously sent ack has been processed. */
  const settled = async () => {
    const before = app.count('pointer')
    a.input(CLICK)
    await until(() => app.count('pointer') === before + 1)
    return holds()
  }
  // A decoder holding a few frames, or a screen that was still, does not count as behind.
  app.frames(2, 3, ...deltas(3))
  await until(() => a.shown() === 4)
  a.ack(1) // this screen's fastest ack
  await sleep(600)
  app.frames(4, 4)
  await until(() => a.shown() === 6)
  expect(await settled()).toEqual([])
  app.frames(4)
  await until(() => holds().length === 1)
  // Even at 5 frames or fewer, wait longer if an old one remains, to avoid flickering.
  a.ack(2)
  a.ack(3)
  expect(await settled()).toEqual([true])
  a.ack(6)
  await until(() => holds().length === 2)
  expect(holds()).toEqual([true, false])
})

test('does not stay paused even if the decoder holds a few frames during the pause', async () => {
  const { launcher, watch } = await setup({ holdMs: 0, drainMs: 50 })
  const a = watch()
  await a.live()
  const holds = () => launcher.last.got.filter((m) => m.type === 'hold').map((m) => m.on)
  launcher.last.frames(2, 3, ...deltas(5))
  await until(() => holds().length === 1)
  a.ack(3) // the remaining 3 frames come out only when the next frame arrives
  await until(() => holds().length === 2)
  expect(holds()).toEqual([true, false])
})

test('a network with a long round trip is not treated as behind', async () => {
  const { launcher, watch } = await setup({ holdMs: 100 })
  const a = watch()
  await a.live()
  launcher.last.frames(2, 3)
  await until(() => a.shown() === 1)
  // Use a long time so that a brief CI stall below is not later than this round trip.
  await sleep(2000)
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

test('if a fast screen keeps up, does not pause even if a slow screen is behind for long', async () => {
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
  await until(() => launcher.last.count('hold') === 1) // the remaining screen is behind
})

test('readjusts when a new screen joins or only the fast screen leaves during a pause', async () => {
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

test('skips only for the slow screen, and the fast screen receives everything', async () => {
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
  launcher.last.frames(3) // still 6 frames behind, so they are skipped
  await until(() => fast.shown() === 101)
  expect(slow.shown()).toBe(46)
  slow.ack(41)
  await until(() => launcher.last.count('keyframe') === asked + 1)
  launcher.last.frames(4, 2, 3, 4)
  await until(() => fast.shown() === 104)
  expect(slow.kinds.slice(47)).toEqual([2, 3, 4])
})

test('a configuration changed during a pause is given before the keyframe on resuming', async () => {
  const { launcher, watch } = await setup()
  const fast = watch()
  const slow = watch()
  await slow.live()
  launcher.last.frames(2, 3, ...deltas(46), 2)
  launcher.last.hello({ width: 1280 }) // the state shows that all earlier frames were processed
  await until(() => slow.last()?.width === 1280)
  expect([fast.kinds.length, slow.kinds.length]).toEqual([47, 47]) // paused at one configuration and 46 frames
  slow.ack(46)
  launcher.last.frames(3)
  await until(() => slow.shown() === 47)
  expect(slow.kinds.slice(-2)).toEqual([2, 3])
})

test('without permission, reports the reason and does not start the screen', async () => {
  const { launcher, watch } = await setup()
  launcher.hello = { screen: false }
  const a = watch()
  await until(() => a.last()?.state === 'error')
  expect(a.statuses).toEqual([STARTING, NO_SCREEN])
  a.input(CLICK)
  launcher.last.frames(2, 3)
  // If the app is allowed while being viewed and sends hello again, it starts then. Earlier input and frames were discarded.
  launcher.last.hello()
  await a.live()
  await until(() => launcher.last.got.length === 1)
  expect(launcher.last.got).toEqual([{ type: 'start' }])
  expect(a.kinds).toEqual([])
})

test('if the monitor is off and its size unknown, starts it, and becomes live once the size is reported', async () => {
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

test('when a new screen joins an app without permission, restarts the app to check again', async () => {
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
  await a.live() // a deliberate restart does not count as a death
  expect(launcher.helpers.slice(0, -1).every((h) => h.closed)).toBe(true)
  expect(launcher.stops).toBe(4)
})

test('with only the input permission missing, it is view only', async () => {
  const { launcher, watch } = await setup()
  launcher.hello = { input: false }
  const a = watch()
  await a.live()
  expect(a.last()).toEqual({ ...LIVE, canControl: false })
  a.input(CLICK)
  // While someone is viewing, the app is reused.
  const b = watch()
  await until(() => launcher.last.count('keyframe') === 1)
  expect(launcher.last.count('pointer')).toBe(0)
  expect(launcher.starts).toBe(1)
  // A new screen that joins when nobody is viewing checks the permissions again.
  a.remove()
  b.remove()
  launcher.hello = {}
  const c = watch()
  await c.live()
  expect(c.last()).toEqual(LIVE)
  expect(launcher.starts).toBe(2)
})

test('input and acks do not reach the app while control is not possible', async () => {
  const { launcher, watch } = await setup()
  const a = watch()
  const b = watch()
  a.input({ type: 'text', text: 'before start' })
  await a.live()
  a.ack(0)
  a.remove()
  a.remove()
  a.input({ type: 'text', text: 'after leaving' })
  b.input(CLICK)
  await until(() => launcher.last.count('pointer') === 1)
  expect(launcher.last.got).toEqual([{ type: 'start' }, { type: 'release' }, CLICK])
})

test('when a screen leaves, held keys are released', async () => {
  const { launcher, watch } = await setup()
  const a = watch()
  await a.live()
  a.input({ type: 'key', code: 'ShiftLeft', down: true, mods: 1 })
  a.remove()
  await until(() => launcher.last.count('release') === 1)
  expect(launcher.last.got.map((m) => m.type)).toEqual(['start', 'key', 'release'])
})

test('restarts the app if it dies, and stops after three deaths', async () => {
  const { launcher, watch } = await setup()
  const a = watch()
  for (let i = 1; i <= 3; i++) {
    await until(() => a.statuses.length === 2 * i) // starting, live at each start
    launcher.last.quit()
  }
  await until(() => a.last()?.state === 'error')
  expect(a.statuses).toEqual([STARTING, LIVE, STARTING, LIVE, STARTING, LIVE, FAILED])
  expect(launcher.starts).toBe(3)
  const b = watch() // a new screen makes it try again
  await b.live()
  expect(a.last()).toEqual(LIVE)
  expect(launcher.starts).toBe(4)
})

test('deaths from long ago do not count', async () => {
  const { launcher, watch } = await setup({ deathWindowMs: 0 })
  const a = watch()
  for (let i = 1; i <= 5; i++) {
    await until(() => a.statuses.length === 2 * i) // starting, live at each start
    launcher.last.quit()
  }
  await until(() => a.statuses.length === 12)
  expect(a.last()).toEqual(LIVE)
  expect(launcher.starts).toBe(6)
})

test('a restarted app continues with the configuration and a keyframe, and a lagging screen is not stuck', async () => {
  const { launcher, watch } = await setup()
  const a = watch()
  await a.live()
  launcher.last.frames(2, 3, ...deltas(60))
  await until(() => a.shown() === 46)
  launcher.last.quit()
  await until(() => launcher.starts === 2 && a.last()?.state === 'live')
  launcher.last.frames(2, 3, 4) // still behind, so it does not receive these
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
  ['unknown kind', Buffer.from([0, 0, 0, 1, 9])],
  ['packet too large', Buffer.from([0xff, 0xff, 0xff, 0xff])],
  ['broken JSON', encodeWire(1, Buffer.from('{'))],
  ['unknown JSON', encodeWire(1, Buffer.from('{"type":"x"}'))],
  ['short frame', encodeWire(2, Buffer.from([3]))],
  ['unknown frame', encodeWire(2, Buffer.alloc(16, 9))],
  ['keyframe without a configuration', encodeWire(2, Buffer.concat([Buffer.from([3]), Buffer.alloc(15)]))],
])('drops and restarts the app if it sends something wrong: %s', async (_name, bytes) => {
  const { launcher, watch } = await setup()
  const a = watch()
  await a.live()
  const first = launcher.last
  first.raw(bytes)
  await until(() => first.closed && launcher.starts === 2)
  await a.live()
})

test('a failed start counts as a death, and the error content is not logged', async () => {
  const run = async () => {
    throw Object.assign(new Error('secret path'), { code: 'ENOENT' })
  }
  const { launcher, logs, watch } = await setup({ run })
  const a = watch()
  await until(() => a.last()?.state === 'error')
  expect(a.last()).toEqual(FAILED)
  expect(launcher.starts).toBe(3)
  expect(logs.join('\n')).toContain('ENOENT')
  expect(logs.join('\n')).not.toContain('secret')
})

test('an app that does not connect in time counts as a death', async () => {
  const { launcher, watch } = await setup({ connectMs: 20, run: async () => undefined })
  const a = watch()
  await until(() => a.last()?.state === 'error')
  expect(a.last()).toEqual(FAILED)
  expect(launcher.starts).toBe(3)
})

test('if stopped while starting, ends the app and does not accept a late connection', async () => {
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

test('does not start if stopped before starting', async () => {
  const { dir, launcher, hub, watch } = await setup()
  watch()
  await hub.stop(4403)
  expect(launcher.starts).toBe(0)
  expect(existsSync(join(dir, 'screen-token'))).toBe(false)
})

test('stopping closes the screens and discards input, and it can be opened again', async () => {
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

test('after closing, accepts neither screens nor permission checks', async () => {
  const { dir, launcher, hub, watch } = await setup()
  await hub.close()
  expect(watch().closed).toEqual([1001])
  await expect(hub.askPermission()).rejects.toThrow()
  await expect(FakeHelper.connect(dir)).rejects.toThrow()
  expect(launcher.starts).toBe(0)
})

test('a permission check starts the app and requests what is missing, and asking again starts it anew', async () => {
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
  expect(launcher.last.got).toEqual([]) // does not capture when nobody is viewing
  expect(seen).toEqual([
    { screen: false, input: false },
    { screen: true, input: true },
  ])
})

test('an app that finished a permission check also ends after the idle time', async () => {
  const { launcher, hub } = await setup({ idleMs: 20 })
  await hub.askPermission()
  await until(() => launcher.last.closed && launcher.stops === 1)
})

test('if the app keeps failing or is stopped, the permission check ends too', async () => {
  const failing = await setup({ run: () => Promise.reject(new Error('x')) })
  await expect(failing.hub.askPermission()).rejects.toThrow('screen app')
  const waiting = await setup({ run: async () => undefined })
  const asked = expect(waiting.hub.askPermission()).rejects.toThrow('screen app')
  await waiting.hub.stop(4403)
  await asked
})

test('the screen still appears when saving the permissions fails', async () => {
  const onPermission = () => {
    throw new Error('disk')
  }
  const { launcher, watch } = await setup({ onPermission })
  await watch().live()
  expect(launcher.starts).toBe(1)
})

test.skipIf(win)('removes only a socket left by the previous daemon, then opens', async () => {
  const dir = testDir()
  mkdirSync(dir, { mode: 0o700 })
  cleanups.push(() => rm(dir, { recursive: true, force: true }))
  const launcher = new FakeLauncher(dir)
  const hub = () => new ScreenHub({ dir, launcher, log: () => undefined })
  // If a socket opened under another name is moved, the file remains even after the server closes.
  const old = createServer()
  await new Promise<void>((r) => old.listen(join(dir, 'old.sock'), r))
  renameSync(join(dir, 'old.sock'), screenEndpoint(dir))
  await new Promise((r) => old.close(r))
  expect(existsSync(screenEndpoint(dir))).toBe(true)
  const first = hub()
  await first.listen()
  await first.close()

  writeFileSync(screenEndpoint(dir), 'not a socket')
  await expect(hub().listen()).rejects.toThrow()
  expect(existsSync(screenEndpoint(dir))).toBe(true)
})

test.skipIf(win)('gives a clear error if the socket path is too long', () => {
  expect(() => screenEndpoint(`/tmp/${'a'.repeat(100)}`)).toThrow('Screen socket path too long')
})
