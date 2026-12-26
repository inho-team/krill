import { readFileSync } from 'node:fs'
import { SCREEN_CLOSE, type ScreenInput } from '@pitter/protocol'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { OUT, screenPage } from '../scripts/build-screen.mts'
import type { ToPage } from '../src/screen/bridge'
import { clampView, Gestures, type Act } from '../src/screen/gestures'
import { chord, codeOf, typed, withMods } from '../src/screen/typing'
import { canWatchScreen, ScreenSession, type ScreenSocket } from '../src/state/screen'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

test('the bundled screen page matches the source', async () => {
  const same = readFileSync(OUT, 'utf8').replaceAll('\r\n', '\n') === (await screenPage())
  expect(same, 'run pnpm --filter @pitter/mobile build:screen again').toBe(true)
})

const STAGE = { width: 400, height: 300 }
const at = (id: number, x: number, y: number) => ({ id, x, y })
const pointers = (acts: Act[]) => acts.flatMap((a) => (a.kind === 'pointer' ? [[a.x, a.y, a.buttons, a.count]] : []))

test('one finger: tap clicks, quick repeated taps double-click, and dragging drags', () => {
  const g = new Gestures(STAGE)
  expect(g.touch([at(1, 100, 100)], 0)).toEqual([])
  // A slight shake still counts as a tap.
  expect(g.touch([at(1, 103, 102)], 50)).toEqual([])
  expect(pointers(g.touch([], 80))).toEqual([
    [100, 100, 0, 1],
    [100, 100, 1, 1],
    [100, 100, 0, 1],
  ])
  g.touch([at(2, 110, 105)], 200)
  expect(pointers(g.touch([], 260)).map((p) => p[3])).toEqual([2, 2, 2])
  // Far away, counting starts from one again.
  g.touch([at(3, 300, 200)], 400)
  expect(pointers(g.touch([], 450)).map((p) => p[3])).toEqual([1, 1, 1])

  g.touch([at(4, 50, 50)], 2000)
  expect(pointers(g.touch([at(4, 80, 50)], 2050))).toEqual([
    [50, 50, 0, 1],
    [50, 50, 1, 1],
    [80, 50, 1, 1],
  ])
  expect(pointers(g.touch([at(4, 120, 90)], 2100))).toEqual([[120, 90, 1, 1]])
  expect(pointers(g.touch([], 2150))).toEqual([[120, 90, 0, 1]])
})

test('a long press is a right-click, and movement after it is not a drag', () => {
  const g = new Gestures(STAGE)
  g.touch([at(1, 100, 100)], 0)
  expect(g.longAt).toBe(500)
  expect(g.tick(499)).toEqual([])
  expect(pointers(g.tick(500))).toEqual([
    [100, 100, 0, 1],
    [100, 100, 2, 1],
    [100, 100, 0, 1],
  ])
  expect(g.longAt).toBeUndefined()
  expect(g.touch([at(1, 200, 200)], 600)).toEqual([])
  expect(g.touch([], 700)).toEqual([])
  // Once it starts moving, it is not a long press.
  g.touch([at(2, 100, 100)], 1000)
  g.touch([at(2, 150, 100)], 1100)
  expect(g.longAt).toBeUndefined()
  expect(g.tick(2000)).toEqual([])
})

test('two fingers: sliding together scrolls, and tapping together right-clicks', () => {
  const g = new Gestures(STAGE)
  g.touch([at(1, 100, 100)], 0)
  expect(g.touch([at(1, 100, 100), at(2, 200, 100)], 10)).toEqual([])
  // Small movement before it is decided is not passed on.
  expect(g.touch([at(1, 100, 95), at(2, 200, 95)], 20)).toEqual([])
  expect(g.touch([at(1, 100, 80), at(2, 200, 80)], 30)).toEqual([])
  // Sliding the fingers up moves the content up.
  expect(g.touch([at(1, 100, 60), at(2, 200, 60)], 40)).toEqual([{ kind: 'wheel', dx: 0, dy: 50 }])
  // With one finger left, it does not become a drag.
  expect(g.touch([at(1, 100, 10)], 50)).toEqual([])
  expect(g.touch([], 60)).toEqual([])

  g.touch([at(1, 100, 100), at(2, 140, 100)], 1000)
  expect(pointers(g.touch([], 1100))).toEqual([
    [120, 100, 0, 1],
    [120, 100, 2, 1],
    [120, 100, 0, 1],
  ])
})

test('spreading two fingers zooms around that spot, and fit undoes it', () => {
  const g = new Gestures(STAGE)
  g.touch([at(1, 90, 150), at(2, 110, 150)], 0)
  const [act] = g.touch([at(1, 60, 150), at(2, 140, 150)], 20)
  expect(act).toMatchObject({ kind: 'view', view: { scale: 4 } })
  // The point between the two fingers (100,150) stays where it is: the point that was 100 left of the center (200).
  const view = (act as Act & { kind: 'view' }).view
  expect(200 + view.x + (100 - 200) * view.scale).toBeCloseTo(100)
  expect(view.y).toBeCloseTo(0)
  g.touch([], 30)
  // Dragging while zoomed does not leave the area.
  expect(clampView({ scale: 2, x: 999, y: -999 }, STAGE)).toEqual({ scale: 2, x: 200, y: -150 })
  expect(clampView({ scale: 0.3, x: 5, y: 5 }, STAGE)).toEqual({ scale: 1, x: 0, y: 0 })
  expect(g.fit()).toEqual([{ kind: 'view', view: { scale: 1, x: 0, y: 0 } }])
  expect(g.fit()).toEqual([])
})

test('stopping during a drag releases it there', () => {
  const g = new Gestures(STAGE)
  g.touch([at(1, 50, 50)], 0)
  g.touch([at(1, 90, 50)], 10)
  expect(pointers(g.cancel())).toEqual([[90, 50, 0, 1]])
  expect(g.cancel()).toEqual([])
  // It is also released if another finger touches during a drag.
  g.touch([at(1, 50, 50)], 100)
  g.touch([at(1, 90, 50)], 110)
  expect(pointers(g.touch([at(1, 90, 50), at(2, 200, 50)], 120))).toEqual([[90, 50, 0, 1]])
})

const keys = (inputs: ScreenInput[]) =>
  inputs.map((i) =>
    i.type === 'key' ? `${i.down ? '+' : '-'}${i.code}/${i.mods}` : i.type === 'text' ? i.text : i.type,
  )

test('turns typed text into deletes and text', () => {
  expect(keys(typed('', 'a'))).toEqual(['a'])
  expect(keys(typed('ab', 'abc d'))).toEqual(['c d'])
  // While Hangul is being composed, the previous character changes.
  expect(keys(typed('ㅎ', '하'))).toEqual(['+Backspace/0', '-Backspace/0', '하'])
  expect(keys(typed('한', '하나'))).toEqual(['+Backspace/0', '-Backspace/0', '하나'])
  expect(keys(typed('abc', 'a'))).toEqual(['+Backspace/0', '-Backspace/0', '+Backspace/0', '-Backspace/0'])
  expect(keys(typed('a', 'a\nb'))).toEqual(['+Enter/0', '-Enter/0', 'b'])
  // One emoji is deleted only once.
  expect(keys(typed('😀', ''))).toEqual(['+Backspace/0', '-Backspace/0'])
  const long = typed('', 'x'.repeat(650))
  expect(long.map((i) => (i.type === 'text' ? i.text.length : 0))).toEqual([300, 300, 50])
  expect(typed('same', 'same')).toEqual([])
})

test('a key combination is pressed in order and released in reverse', () => {
  expect(keys(chord(['MetaLeft', 'Tab']))).toEqual(['+MetaLeft/8', '+Tab/8', '-Tab/8', '-MetaLeft/0'])
  expect(keys(withMods(['shift', 'cmd'], 'KeyZ'))).toEqual([
    '+ShiftLeft/1',
    '+MetaLeft/9',
    '+KeyZ/9',
    '-KeyZ/9',
    '-MetaLeft/1',
    '-ShiftLeft/0',
  ])
  expect(keys(withMods([], 'Escape'))).toEqual(['+Escape/0', '-Escape/0'])
  expect([codeOf('c'), codeOf('C'), codeOf('7'), codeOf(' '), codeOf('/'), codeOf('한')]).toEqual([
    'KeyC',
    'KeyC',
    'Digit7',
    'Space',
    'Slash',
    undefined,
  ])
})

type Fake = ScreenSocket & { sent: string[]; closed: boolean }
function rig(canWatch = false) {
  const sockets: Fake[] = []
  const page: ToPage[] = []
  const session = new ScreenSession({
    socket: () => {
      const s: Fake = {
        binaryType: '',
        onmessage: null,
        onclose: null,
        onerror: null,
        sent: [],
        closed: false,
        send: (d) => void s.sent.push(d),
        close: () => void (s.closed = true),
      }
      sockets.push(s)
      return s
    },
    toPage: (m) => void page.push(m),
    encode: (b) => `b64:${b.byteLength}`,
    canWatch: () => canWatch,
  })
  const last = () => sockets[sockets.length - 1]!
  const status = (s: object) => last().onmessage?.({ data: JSON.stringify({ type: 'status', ...s }) })
  const types = () => page.splice(0).map((m) => m.type)
  return { session, sockets, page, last, status, types }
}

test('attaches after the page loads, and can be controlled only after drawing an image and being live', () => {
  const { session, sockets, page, last, status, types } = rig()
  session.start()
  expect(sockets).toHaveLength(0)
  session.fromPage({ type: 'ready', h264: true })
  expect(sockets).toHaveLength(1)
  expect(last().binaryType).toBe('arraybuffer')
  expect(types()).toEqual(['open'])
  // A late frame count from the previous connection is not written to a connection that is not open yet.
  session.fromPage({ type: 'send', input: { type: 'ack', frames: 7 } })
  expect(last().sent).toEqual([])
  status({ state: 'live', width: 1920, height: 1080 })
  expect(session.view.state).toBe('starting')
  last().onmessage?.({ data: new ArrayBuffer(20) })
  expect(page.pop()).toEqual({ type: 'frame', data: 'b64:20' })
  // Before control is possible, finger input is not sent. The received frame count is.
  session.fromPage({ type: 'send', input: { type: 'pointer', x: 0, y: 0, buttons: 1, clicks: 1 } })
  session.fromPage({ type: 'send', input: { type: 'ack', frames: 1 } })
  expect(last().sent).toEqual(['{"type":"ack","frames":1}'])
  types()
  session.fromPage({ type: 'drawn', width: 1920, height: 1080 })
  expect(session.view).toMatchObject({ state: 'live', control: true, viewOnly: false })
  expect(types()).toEqual(['allow'])
  session.fromPage({ type: 'send', input: { type: 'wheel', dx: 0, dy: 5 } })
  session.send([{ type: 'text', text: 'a' }])
  expect(last().sent.slice(1)).toEqual(['{"type":"wheel","dx":0,"dy":5}', '{"type":"text","text":"a"}'])

  // When the screen stalls, release anything pressed and do not count leftover images.
  status({ state: 'error', code: 'no_screen_permission' })
  expect(session.view).toMatchObject({ state: 'no_screen_permission', control: false })
  expect(last().sent[last().sent.length - 1]).toBe('{"type":"release"}')
  expect(page.map((m) => m.type)).toEqual(['stale', 'status', 'allow'])
  expect(page[2]).toEqual({ type: 'allow', on: false })
  session.send([{ type: 'text', text: 'b' }])
  expect(last().sent[last().sent.length - 1]).toBe('{"type":"release"}')
})

test('a screen that is view only', () => {
  const { session, status } = rig()
  session.start()
  session.fromPage({ type: 'ready', h264: true })
  status({ state: 'live', canControl: false })
  session.fromPage({ type: 'drawn', width: 10, height: 10 })
  expect(session.view).toMatchObject({ state: 'live', control: false, viewOnly: true })
})

test('reconnects with growing intervals after a disconnect, and stops when covered', () => {
  const { session, sockets, last } = rig()
  session.start()
  session.fromPage({ type: 'ready', h264: true })
  last().onclose?.({ code: SCREEN_CLOSE.retry })
  expect(session.view.state).toBe('reconnecting')
  vi.advanceTimersByTime(499)
  expect(sockets).toHaveLength(1)
  vi.advanceTimersByTime(1)
  expect(sockets).toHaveLength(2)
  last().onclose?.({ code: 1006 })
  vi.advanceTimersByTime(1000)
  expect(sockets).toHaveLength(3)
  // It also reconnects when the page reports silence. The connection it held is closed.
  session.fromPage({ type: 'lost', why: 'silent' })
  expect(last().closed).toBe(true)
  session.stop()
  vi.advanceTimersByTime(60_000)
  expect(sockets).toHaveLength(3)
  session.start()
  expect(sockets).toHaveLength(4)
  expect(session.view.state).toBe('starting')
})

test('a screen that is off, a removed registration and a screen that cannot be drawn stop and wait for reopen', () => {
  const a = rig()
  a.session.start()
  a.session.fromPage({ type: 'ready', h264: true })
  a.last().onclose?.({ code: SCREEN_CLOSE.disabled })
  expect(a.session.view.state).toBe('disabled')
  vi.advanceTimersByTime(60_000)
  expect(a.sockets).toHaveLength(1)
  a.session.reopen()
  expect(a.sockets).toHaveLength(2)
  a.last().onclose?.({ code: 4401 })
  expect(a.session.view.state).toBe('disconnected')

  // If the list says it can be viewed, reconnect right away just once.
  const b = rig(true)
  b.session.start()
  b.session.fromPage({ type: 'ready', h264: true })
  b.last().onclose?.({ code: SCREEN_CLOSE.unavailable })
  vi.advanceTimersByTime(0)
  expect(b.sockets).toHaveLength(2)
  b.last().onclose?.({ code: SCREEN_CLOSE.unavailable })
  expect(b.session.view.state).toBe('unavailable')

  const c = rig()
  c.session.start()
  c.session.fromPage({ type: 'ready', h264: true })
  for (let i = 0; i < 3; i++) {
    c.session.fromPage({ type: 'lost', why: 'decode_failed' })
    vi.advanceTimersByTime(5000)
  }
  expect(c.session.view.state).toBe('decode_failed')

  const d = rig()
  d.session.start()
  d.session.fromPage({ type: 'ready', h264: false })
  expect(d.session.view.state).toBe('unsupported')
  expect(d.sockets).toHaveLength(0)
})

test('computers whose screens can be viewed', () => {
  const host = { id: 'h', name: 'mini', isLocal: false, state: 'connected' } as const
  expect(canWatchScreen(undefined)).toBe(false)
  expect(canWatchScreen(host)).toBe(false)
  expect(canWatchScreen({ ...host, daemon: { state: 'connected', screen: { enabled: false } } })).toBe(false)
  expect(canWatchScreen({ ...host, daemon: { state: 'disconnected', screen: { enabled: true } } })).toBe(false)
  expect(canWatchScreen({ ...host, daemon: { state: 'connected', screen: { enabled: true } } })).toBe(true)
})
