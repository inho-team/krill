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

test('묶은 화면 페이지가 소스와 같다', async () => {
  const same = readFileSync(OUT, 'utf8').replaceAll('\r\n', '\n') === (await screenPage())
  expect(same, 'pnpm --filter @pitter/mobile build:screen을 다시 실행한다').toBe(true)
})

const STAGE = { width: 400, height: 300 }
const at = (id: number, x: number, y: number) => ({ id, x, y })
const pointers = (acts: Act[]) => acts.flatMap((a) => (a.kind === 'pointer' ? [[a.x, a.y, a.buttons, a.count]] : []))

test('한 손가락: 누르면 클릭, 잇달아 누르면 두 번 클릭, 끌면 끌기', () => {
  const g = new Gestures(STAGE)
  expect(g.touch([at(1, 100, 100)], 0)).toEqual([])
  // 조금 흔들려도 누르기다.
  expect(g.touch([at(1, 103, 102)], 50)).toEqual([])
  expect(pointers(g.touch([], 80))).toEqual([
    [100, 100, 0, 1],
    [100, 100, 1, 1],
    [100, 100, 0, 1],
  ])
  g.touch([at(2, 110, 105)], 200)
  expect(pointers(g.touch([], 260)).map((p) => p[3])).toEqual([2, 2, 2])
  // 멀리 떨어진 곳은 다시 한 번부터 센다.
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

test('길게 누르면 오른쪽 클릭이고, 그 뒤의 움직임은 끌기가 아니다', () => {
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
  // 움직이기 시작하면 길게 누르기가 아니다.
  g.touch([at(2, 100, 100)], 1000)
  g.touch([at(2, 150, 100)], 1100)
  expect(g.longAt).toBeUndefined()
  expect(g.tick(2000)).toEqual([])
})

test('두 손가락: 나란히 밀면 스크롤, 함께 톡 치면 오른쪽 클릭', () => {
  const g = new Gestures(STAGE)
  g.touch([at(1, 100, 100)], 0)
  expect(g.touch([at(1, 100, 100), at(2, 200, 100)], 10)).toEqual([])
  // 정해지기 전의 작은 움직임은 넘기지 않는다.
  expect(g.touch([at(1, 100, 95), at(2, 200, 95)], 20)).toEqual([])
  expect(g.touch([at(1, 100, 80), at(2, 200, 80)], 30)).toEqual([])
  // 손가락을 위로 밀면 내용이 위로 간다.
  expect(g.touch([at(1, 100, 60), at(2, 200, 60)], 40)).toEqual([{ kind: 'wheel', dx: 0, dy: 50 }])
  // 한 손가락만 남아도 끌기가 되지 않는다.
  expect(g.touch([at(1, 100, 10)], 50)).toEqual([])
  expect(g.touch([], 60)).toEqual([])

  g.touch([at(1, 100, 100), at(2, 140, 100)], 1000)
  expect(pointers(g.touch([], 1100))).toEqual([
    [120, 100, 0, 1],
    [120, 100, 2, 1],
    [120, 100, 0, 1],
  ])
})

test('두 손가락을 벌리면 그 자리를 중심으로 확대하고, 맞춤으로 되돌린다', () => {
  const g = new Gestures(STAGE)
  g.touch([at(1, 90, 150), at(2, 110, 150)], 0)
  const [act] = g.touch([at(1, 60, 150), at(2, 140, 150)], 20)
  expect(act).toMatchObject({ kind: 'view', view: { scale: 4 } })
  // 두 손가락 사이(100,150)에 있던 곳이 그대로 그 자리에 있다: 가운데(200)에서 100 왼쪽이던 곳.
  const view = (act as Act & { kind: 'view' }).view
  expect(200 + view.x + (100 - 200) * view.scale).toBeCloseTo(100)
  expect(view.y).toBeCloseTo(0)
  g.touch([], 30)
  // 확대한 채 끌어도 자리 밖으로 나가지 않는다.
  expect(clampView({ scale: 2, x: 999, y: -999 }, STAGE)).toEqual({ scale: 2, x: 200, y: -150 })
  expect(clampView({ scale: 0.3, x: 5, y: 5 }, STAGE)).toEqual({ scale: 1, x: 0, y: 0 })
  expect(g.fit()).toEqual([{ kind: 'view', view: { scale: 1, x: 0, y: 0 } }])
  expect(g.fit()).toEqual([])
})

test('끌다가 그만두면 그 자리에서 뗀다', () => {
  const g = new Gestures(STAGE)
  g.touch([at(1, 50, 50)], 0)
  g.touch([at(1, 90, 50)], 10)
  expect(pointers(g.cancel())).toEqual([[90, 50, 0, 1]])
  expect(g.cancel()).toEqual([])
  // 끌던 중에 손가락이 더 닿아도 뗀다.
  g.touch([at(1, 50, 50)], 100)
  g.touch([at(1, 90, 50)], 110)
  expect(pointers(g.touch([at(1, 90, 50), at(2, 200, 50)], 120))).toEqual([[90, 50, 0, 1]])
})

const keys = (inputs: ScreenInput[]) =>
  inputs.map((i) =>
    i.type === 'key' ? `${i.down ? '+' : '-'}${i.code}/${i.mods}` : i.type === 'text' ? i.text : i.type,
  )

test('친 글을 지우기와 글로 바꾼다', () => {
  expect(keys(typed('', 'a'))).toEqual(['a'])
  expect(keys(typed('ab', 'abc d'))).toEqual(['c d'])
  // 한글은 조합하는 동안 앞 글자가 바뀐다.
  expect(keys(typed('ㅎ', '하'))).toEqual(['+Backspace/0', '-Backspace/0', '하'])
  expect(keys(typed('한', '하나'))).toEqual(['+Backspace/0', '-Backspace/0', '하나'])
  expect(keys(typed('abc', 'a'))).toEqual(['+Backspace/0', '-Backspace/0', '+Backspace/0', '-Backspace/0'])
  expect(keys(typed('a', 'a\nb'))).toEqual(['+Enter/0', '-Enter/0', 'b'])
  // 그림 글자 하나는 한 번만 지운다.
  expect(keys(typed('😀', ''))).toEqual(['+Backspace/0', '-Backspace/0'])
  const long = typed('', 'x'.repeat(650))
  expect(long.map((i) => (i.type === 'text' ? i.text.length : 0))).toEqual([300, 300, 50])
  expect(typed('same', 'same')).toEqual([])
})

test('조합키는 차례로 누르고 거꾸로 뗀다', () => {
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

test('페이지가 뜬 뒤에 붙고, 그림을 그리고 live여야 조작할 수 있다', () => {
  const { session, sockets, page, last, status, types } = rig()
  session.start()
  expect(sockets).toHaveLength(0)
  session.fromPage({ type: 'ready', h264: true })
  expect(sockets).toHaveLength(1)
  expect(last().binaryType).toBe('arraybuffer')
  expect(types()).toEqual(['open'])
  // 앞 연결의 프레임 수가 늦게 와도 아직 열리지 않은 연결에는 쓰지 않는다.
  session.fromPage({ type: 'send', input: { type: 'ack', frames: 7 } })
  expect(last().sent).toEqual([])
  status({ state: 'live', width: 1920, height: 1080 })
  expect(session.view.state).toBe('starting')
  last().onmessage?.({ data: new ArrayBuffer(20) })
  expect(page.pop()).toEqual({ type: 'frame', data: 'b64:20' })
  // 조작하기 전에는 손가락 입력을 보내지 않는다. 받은 프레임 수는 보낸다.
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

  // 화면이 멈추면 눌린 것을 떼고, 남은 그림은 세지 않는다.
  status({ state: 'error', code: 'no_screen_permission' })
  expect(session.view).toMatchObject({ state: 'no_screen_permission', control: false })
  expect(last().sent[last().sent.length - 1]).toBe('{"type":"release"}')
  expect(page.map((m) => m.type)).toEqual(['stale', 'status', 'allow'])
  expect(page[2]).toEqual({ type: 'allow', on: false })
  session.send([{ type: 'text', text: 'b' }])
  expect(last().sent[last().sent.length - 1]).toBe('{"type":"release"}')
})

test('볼 수만 있는 화면', () => {
  const { session, status } = rig()
  session.start()
  session.fromPage({ type: 'ready', h264: true })
  status({ state: 'live', canControl: false })
  session.fromPage({ type: 'drawn', width: 10, height: 10 })
  expect(session.view).toMatchObject({ state: 'live', control: false, viewOnly: true })
})

test('끊기면 간격을 늘려 다시 붙고, 가려지면 그만둔다', () => {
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
  // 페이지가 조용하다고 알려도 다시 붙는다. 쥐고 있던 연결은 닫는다.
  session.fromPage({ type: 'lost', why: 'silent' })
  expect(last().closed).toBe(true)
  session.stop()
  vi.advanceTimersByTime(60_000)
  expect(sockets).toHaveLength(3)
  session.start()
  expect(sockets).toHaveLength(4)
  expect(session.view.state).toBe('starting')
})

test('꺼진 화면, 풀린 등록, 그리지 못하는 화면은 멈추고 다시 열기를 기다린다', () => {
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

  // 목록이 볼 수 있다고 하면 한 번만 바로 다시 붙는다.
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

test('화면을 볼 수 있는 컴퓨터', () => {
  const host = { id: 'h', name: 'mini', isLocal: false, state: 'connected' } as const
  expect(canWatchScreen(undefined)).toBe(false)
  expect(canWatchScreen(host)).toBe(false)
  expect(canWatchScreen({ ...host, daemon: { state: 'connected', screen: { enabled: false } } })).toBe(false)
  expect(canWatchScreen({ ...host, daemon: { state: 'disconnected', screen: { enabled: true } } })).toBe(false)
  expect(canWatchScreen({ ...host, daemon: { state: 'connected', screen: { enabled: true } } })).toBe(true)
})
