import type { DeviceStatus } from '@pitter/protocol'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { DEVICE_OUT, devicePage } from '../scripts/build-screen.mts'
import { readFileSync } from 'node:fs'
import type { ToPage } from '../src/device/bridge'
import { DeviceSession, deviceTyped } from '../src/state/device'
import type { ScreenSocket } from '../src/state/screen'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

test('the bundled device screen page matches the source', async () => {
  vi.useRealTimers()
  const same = readFileSync(DEVICE_OUT, 'utf8').replaceAll('\r\n', '\n') === (await devicePage())
  expect(same, 'run pnpm --filter @pitter/mobile build:screen again').toBe(true)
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
  /** The state sent by the server comes back through the page. */
  const hear = (s: DeviceStatus) => {
    sockets.at(-1)!.onmessage!({ data: JSON.stringify(s) })
    expect(toPage.at(-1)).toEqual({ type: 'status', status: s })
    session.fromPage({ type: 'status', status: s })
  }
  const settle = () => vi.advanceTimersByTimeAsync(0)
  return { session, sockets, toPage, opened, status, hear, settle }
}

test('a video request is sent even before an image appears', async () => {
  const r = rig()
  r.session.start()
  r.session.fromPage({ type: 'ready', h264: false })
  await r.settle()
  r.session.fromPage({ type: 'send', input: { type: 'rotate' } })
  r.session.fromPage({ type: 'send', input: { type: 'video', want: 'jpeg' } })
  expect(r.sockets[0]!.sent).toEqual([JSON.stringify({ type: 'video', want: 'jpeg' })])
})

test('opens a session and attaches, and is live only once the server says live and an image is drawn', async () => {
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

test('reopens the session and reattaches at intervals after a disconnect, and stops if the registration was removed', async () => {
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

test('shows the reason when opening fails, and opens again when reopen is pressed', async () => {
  let fail = true
  const r = rig({
    open: async () => {
      if (fail) throw new Error('Could not boot the device')
      return 's2'
    },
  })
  r.session.fromPage({ type: 'ready', h264: true })
  r.session.start()
  await r.settle()
  expect(r.session.view).toMatchObject({ state: 'error', code: 'open_failed', message: 'Could not boot the device' })
  fail = false
  r.session.reopen()
  await r.settle()
  expect(r.opened).toEqual(['s2'])
  expect(r.session.view.state).toBe('starting')
})

test('shows server errors and failures to draw, and disconnects when covered', async () => {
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

test('a phone that cannot decode H.264 does not open Android screens', async () => {
  const r = rig({ needsH264: true })
  r.session.start()
  r.session.fromPage({ type: 'ready', h264: false })
  await r.settle()
  expect(r.session.view.state).toBe('unsupported')
  expect(r.opened).toEqual([])
})

test('typed text is deleted from the first difference and written again', () => {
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
