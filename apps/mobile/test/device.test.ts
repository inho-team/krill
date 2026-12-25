import type { DeviceStatus } from '@pitter/protocol'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { DEVICE_OUT, devicePage } from '../scripts/build-screen.mts'
import { readFileSync } from 'node:fs'
import type { ToPage } from '../src/device/bridge'
import { DeviceSession, deviceTyped } from '../src/state/device'
import type { ScreenSocket } from '../src/state/screen'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

test('묶은 기기 화면 페이지가 소스와 같다', async () => {
  vi.useRealTimers()
  const same = readFileSync(DEVICE_OUT, 'utf8').replaceAll('\r\n', '\n') === (await devicePage())
  expect(same, 'pnpm --filter @pitter/mobile build:screen을 다시 실행한다').toBe(true)
}, 30_000)

type Sock = ScreenSocket & { sent: string[]; closed: boolean }
function rig(over: { needsH264?: boolean; open?: () => Promise<string> } = {}) {
  const sockets: Sock[] = []
  const toPage: ToPage[] = []
  const opened: string[] = []
  const session = new DeviceSession({
    open: over.open ?? (async () => 's1'),
    socket: (id) => {
      opened.push(id)
      const s: Sock = {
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
    toPage: (m) => void toPage.push(m),
    encode: () => 'b64',
    needsH264: over.needsH264 ?? false,
  })
  const status = (state: DeviceStatus['state'], code?: string): DeviceStatus => ({
    type: 'status',
    state,
    ...(code ? { code } : {}),
  })
  /** 서버가 보낸 상태가 페이지를 거쳐 돌아온다. */
  const hear = (s: DeviceStatus) => {
    sockets.at(-1)!.onmessage!({ data: JSON.stringify(s) })
    expect(toPage.at(-1)).toEqual({ type: 'status', status: s })
    session.fromPage({ type: 'status', status: s })
  }
  const settle = () => vi.advanceTimersByTimeAsync(0)
  return { session, sockets, toPage, opened, status, hear, settle }
}

test('영상 부탁은 그림이 나오기 전에도 보낸다', async () => {
  const r = rig()
  r.session.start()
  r.session.fromPage({ type: 'ready', h264: false })
  await r.settle()
  r.session.fromPage({ type: 'send', input: { type: 'rotate' } })
  r.session.fromPage({ type: 'send', input: { type: 'video', want: 'jpeg' } })
  expect(r.sockets[0]!.sent).toEqual([JSON.stringify({ type: 'video', want: 'jpeg' })])
})

test('세션을 열어 붙고, 서버가 live라고 하고 그림까지 그려야 live다', async () => {
  const r = rig()
  r.session.start()
  expect(r.sockets.length).toBe(0)
  r.session.fromPage({ type: 'ready', h264: true })
  await r.settle()
  expect(r.opened).toEqual(['s1'])
  expect(r.toPage).toEqual([{ type: 'open', jpeg: true }])

  r.hear(r.status('live'))
  expect(r.session.view.state).toBe('starting')
  r.session.send([{ type: 'rotate' }])
  expect(r.sockets[0]!.sent).toEqual([])

  r.sockets[0]!.onmessage!({ data: new ArrayBuffer(3) })
  expect(r.toPage.at(-1)).toEqual({ type: 'frame', data: 'b64' })
  r.session.fromPage({ type: 'drawn' })
  expect(r.session.view.state).toBe('live')
  expect(r.toPage.at(-1)).toEqual({ type: 'allow', on: true })

  r.session.fromPage({ type: 'send', input: { type: 'touch', phase: 'begin', x: 0.5, y: 0.5 } })
  r.session.send([{ type: 'button', name: 'home' }])
  expect(r.sockets[0]!.sent.map((s) => (JSON.parse(s) as { type: string }).type)).toEqual(['touch', 'button'])
})

test('끊기면 간격을 두고 세션을 다시 열어 붙고, 등록이 풀렸으면 그만둔다', async () => {
  const r = rig()
  r.session.fromPage({ type: 'ready', h264: true })
  r.session.start()
  await r.settle()
  r.sockets[0]!.onclose!({ code: 1006 })
  expect(r.session.view.state).toBe('reconnecting')
  await vi.advanceTimersByTimeAsync(500)
  expect(r.opened.length).toBe(2)

  r.sockets[1]!.onclose!({ code: 4401 })
  expect(r.session.view.state).toBe('disconnected')
  await vi.advanceTimersByTimeAsync(10_000)
  expect(r.opened.length).toBe(2)
})

test('열지 못하면 까닭을 보이고, 다시 열기를 누르면 다시 연다', async () => {
  let fail = true
  const r = rig({
    open: async () => {
      if (fail) throw new Error('기기를 켜지 못했다')
      return 's2'
    },
  })
  r.session.fromPage({ type: 'ready', h264: true })
  r.session.start()
  await r.settle()
  expect(r.session.view).toMatchObject({ state: 'error', code: 'open_failed', message: '기기를 켜지 못했다' })
  fail = false
  r.session.reopen()
  await r.settle()
  expect(r.opened).toEqual(['s2'])
  expect(r.session.view.state).toBe('starting')
})

test('서버의 오류와 그리지 못한 것을 보이고, 가려지면 끊는다', async () => {
  const r = rig()
  r.session.fromPage({ type: 'ready', h264: true })
  r.session.start()
  await r.settle()
  r.hear(r.status('error', 'boot_timeout'))
  expect(r.session.view).toMatchObject({ state: 'error', code: 'boot_timeout' })
  r.session.fromPage({ type: 'notice', code: 'input_failed' })
  expect(r.session.view.notice).toBe('input_failed')

  r.session.stop()
  expect(r.sockets[0]!.closed).toBe(true)
  expect(r.toPage.at(-1)).toEqual({ type: 'close' })
})

test('H.264를 풀지 못하는 폰은 Android 화면을 열지 않는다', async () => {
  const r = rig({ needsH264: true })
  r.session.start()
  r.session.fromPage({ type: 'ready', h264: false })
  await r.settle()
  expect(r.session.view.state).toBe('unsupported')
  expect(r.opened).toEqual([])
})

test('친 글은 달라진 곳부터 지우고 다시 쓴다', () => {
  expect(deviceTyped('', 'hi')).toEqual([{ type: 'text', text: 'hi' }])
  expect(deviceTyped('ㄹ', '러')).toEqual([
    { type: 'key', key: 'backspace' },
    { type: 'text', text: '러' },
  ])
  expect(deviceTyped('a', 'a\nb')).toEqual([
    { type: 'key', key: 'enter' },
    { type: 'text', text: 'b' },
  ])
  expect(deviceTyped('ab', 'a')).toEqual([{ type: 'key', key: 'backspace' }])
})
