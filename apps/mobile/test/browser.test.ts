import type { BrowserPage, BrowserSpaceView, ServerMessage } from '@pitter/protocol'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { ToPage } from '../src/device/bridge'
import { BrowserSession, follow, hostOf, pageLabel, type Track } from '../src/state/browser'
import { applyMessage, BadMessage, EMPTY } from '../src/state/lists'
import { pickerAnswer, pickerPage } from '../src/state/picker'
import type { ScreenSocket } from '../src/state/screen'
import { doing, needsOf, sortSpaces, spaceAsks, spacesOf } from '../src/state/spaces'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

type Sock = ScreenSocket & { sent: unknown[]; closed: boolean }
function rig() {
  const sockets: Sock[] = []
  const toPage: ToPage[] = []
  const s = new BrowserSession()
  s.use({
    socket: () => {
      const sock: Sock = {
        binaryType: '',
        onopen: null,
        onmessage: null,
        onclose: null,
        onerror: null,
        sent: [],
        closed: false,
        send: (d) => void sock.sent.push(JSON.parse(d)),
        close: () => void (sock.closed = true),
      }
      sockets.push(sock)
      return sock
    },
    toPage: (m) => void toPage.push(m),
    encode: () => 'b64',
  })
  const now = () => sockets.at(-1)!
  const live = () => {
    s.start()
    s.fromPage({ type: 'ready', h264: true })
    now().onopen!()
    now().onmessage!({ data: new ArrayBuffer(4) })
    s.fromPage({ type: 'drawn' })
  }
  return { s, sockets, toPage, now, live }
}
const tap = { type: 'touch', phase: 'begin', x: 0.5, y: 0.5 } as const

test('파일을 고르느라 끊겨도 물음을 두고, 다시 이으면 서버가 알려 준 것을 따른다', () => {
  const r = rig()
  r.s.mark(true, undefined)
  r.live()
  const say = (prompt: unknown) => r.now().onmessage!({ data: JSON.stringify({ type: 'prompt', prompt }) })
  const file = { id: 'q1', kind: 'file', multiple: false }
  say(file)
  r.s.stop()
  expect(r.s.view.prompt).toEqual(file)
  r.s.start()
  say(null)
  expect(r.s.view.prompt).toBeNull()
  // 다른 물음은 끊기면 바로 거둔다.
  say({ id: 'q2', kind: 'dialog', dialog: 'alert', message: '가' })
  r.s.stop()
  expect(r.s.view.prompt).toBeNull()
})

test('요소를 고르는 동안 누른 자리만 받고 페이지에는 보내지 않는다', () => {
  const r = rig()
  const got: unknown[] = []
  const touch = (phase: 'begin' | 'end', cancelled?: true) =>
    r.s.fromPage({ type: 'send', input: { ...tap, phase }, ...(cancelled ? { cancelled } : {}) })
  r.s.mark(true, undefined)
  r.live()
  r.s.pick((at) => void got.push(at))
  touch('begin')
  touch('end', true)
  expect(got).toEqual([])
  touch('begin')
  touch('end')
  expect(got).toEqual([{ x: 0.5, y: 0.5 }])
  expect(r.now().sent).toEqual([])
  r.s.pick(undefined)
  touch('begin')
  expect(r.now().sent).toEqual([tap])
})

test('보기만 하는 폰은 크기도 입력도 보내지 않는다', () => {
  const r = rig()
  r.s.resize(390, 600)
  r.live()
  vi.advanceTimersByTime(1000)
  r.s.fromPage({ type: 'send', input: tap })
  r.s.send([{ type: 'text', text: '가' }])
  r.s.answer('q1', true)
  expect(r.s.view.state).toBe('live')
  expect(r.now().sent).toEqual([])
  expect(r.toPage).toContainEqual({ type: 'allow', on: false })
})

test('이어받으면 크기를 먼저 알리고 입력을 보낸다. 같은 크기는 다시 보내지 않는다', () => {
  const r = rig()
  r.live()
  r.s.resize(390.4, 150)
  vi.advanceTimersByTime(200)
  r.s.mark(true, { x: 0.1, y: 0.2 })
  r.s.resize(390, 150)
  vi.advanceTimersByTime(200)
  r.s.fromPage({ type: 'send', input: tap })
  r.s.fromPage({ type: 'send', input: { ...tap, phase: 'end' }, cancelled: true })
  expect(r.now().sent).toEqual([{ type: 'size', width: 390, height: 200 }, tap, { ...tap, phase: 'cancel' }])
  // 내가 조작하는 동안에는 에이전트가 누른 자리를 지운다.
  expect(r.toPage.slice(-2)).toEqual([
    { type: 'allow', on: true },
    { type: 'point', at: null },
  ])
  r.s.mark(false, undefined)
  r.s.mark(true, undefined)
  expect(r.now().sent.at(-1)).toEqual({ type: 'size', width: 390, height: 200 })
})

test('끊기면 다시 붙고 물음을 거둔다. 페이지가 없어졌으면 붙지 않는다', () => {
  const r = rig()
  r.live()
  const prompt = { id: 'q1', kind: 'dialog', dialog: 'confirm', message: '?' }
  r.now().onmessage!({ data: JSON.stringify({ type: 'prompt', prompt }) })
  r.now().onmessage!({ data: JSON.stringify({ type: 'notice', code: 'file' }) })
  expect(r.s.view).toEqual({ state: 'live', prompt, files: 1 })
  r.now().onclose!({ code: 1006 })
  expect(r.s.view).toMatchObject({ state: 'retrying', prompt: null })
  vi.advanceTimersByTime(1000)
  expect(r.sockets).toHaveLength(2)
  r.now().onclose!({ code: 4404 })
  expect(r.s.view.state).toBe('lost')
  vi.advanceTimersByTime(60_000)
  expect(r.sockets).toHaveLength(2)
  r.s.reopen()
  expect(r.sockets).toHaveLength(3)
  r.s.stop()
  expect(r.now().closed).toBe(true)
})

const page = (id: string, more: Partial<BrowserPage> = {}): BrowserPage => ({
  id,
  url: 'https://a.example/x',
  title: '',
  loading: false,
  canGoBack: false,
  ...more,
})

test('내가 조작하는 동안 열린 새 창은 앞으로 오고, 닫히면 연 페이지로 돌아간다', () => {
  const [p1, p2] = [page('s-p1'), page('s-p2')]
  const popup = page('s-p3', { openerId: 's-p1' })
  let t: Track = follow({ seen: [] }, [p1, p2], true, 's-p1')
  expect(t.shown).toBe('s-p1')
  expect(follow(t, [p1, p2], true, 's-p1')).toBe(t)
  t = follow(t, [p1, p2, popup], true, 's-p1')
  expect(t.shown).toBe('s-p3')
  t = follow(t, [p1, p2], true, 's-p2')
  expect(t.shown).toBe('s-p1')
  // 에이전트가 조작할 때와 뒤에서 연 창은 보던 것을 바꾸지 않는다.
  expect(follow(t, [p1, p2, popup], false, 's-p2').shown).toBe('s-p1')
  expect(follow(t, [p1, p2, { ...popup, background: true }], true, 's-p2').shown).toBe('s-p1')
  expect(follow(t, [], true, undefined).shown).toBeUndefined()
})

const space = (id: string, more: Partial<BrowserSpaceView> = {}): BrowserSpaceView => ({
  id,
  name: id,
  state: 'agent',
  running: false,
  pages: [],
  ...more,
})

test('답할 공간을 앞에 두고, 폰에서 조작하는 것만 내 것으로 본다', () => {
  const at = { hostId: 'h', sessionId: 's' }
  const ask = { id: 'k', kind: 'handoff', reason: '' } as const
  const spaces = [
    space('stopped', { state: 'interrupted' }),
    space('idle'),
    space('run', { running: true, session: at }),
    space('mac', { state: 'user' }),
    space('phone', { state: 'user', remote: true }),
    space('ask', { state: 'waiting', ask }),
  ]
  const l = applyMessage(EMPTY, { v: 1, type: 'browser.changed', available: true, pages: [], spaces })
  expect(sortSpaces(spaces).map((s) => s.id)).toEqual(['ask', 'mac', 'phone', 'run', 'idle', 'stopped'])
  expect(spaces.map(doing)).toEqual(['interrupted', 'idle', 'running', 'elsewhere', 'mine', 'waiting'])
  expect(needsOf(l)).toBe(1)
  expect(spaceAsks(l).map((s) => s.id)).toEqual(['ask'])
  expect(spacesOf(l, at).map((s) => s.id)).toEqual(['run'])
  const bad = { v: 1, type: 'browser.changed' } as unknown as ServerMessage
  expect(() => applyMessage(EMPTY, bad)).toThrow(BadMessage)
})

test('고르개 페이지는 온 값을 글자로만 넣는다', () => {
  const look = { background: '#000', text: '#fff', line: '#333' }
  const html = pickerPage({ kind: 'input', input: '"><script>', value: '"><b>', min: '2027-01-01' }, look)
  expect(html).toContain('type="text" value="&quot;&gt;&lt;b&gt;" min="2027-01-01"')
  expect(html.toLowerCase().split('<script>')).toHaveLength(2)
  expect(pickerAnswer('{"value":"2027-01-05"}')).toBe('2027-01-05')
  expect(pickerAnswer('{"value":3}')).toBeUndefined()
  expect(pickerAnswer('x')).toBeUndefined()
})

test('탭 이름과 주소의 호스트', () => {
  expect(pageLabel({ title: '', url: 'https://u:p@shop.example:8080/a?b' })).toBe('shop.example:8080')
  expect(hostOf('about:blank')).toBe('about:blank')
})
