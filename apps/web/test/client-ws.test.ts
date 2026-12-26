import { afterEach, expect, test, vi } from 'vitest'
import { createHttpClient } from '../src/api/client.js'

// Imitates a socket to check the behavior per close code.
class FakeSocket {
  static all: FakeSocket[] = []
  onopen?: () => void
  static readonly OPEN = 1
  readyState = 0
  sent: string[] = []
  onmessage?: (e: { data: string | ArrayBuffer }) => void
  onclose?: ((e: { code: number }) => void) | null
  constructor(readonly url: string) {
    FakeSocket.all.push(this)
  }
  send(text: string) {
    this.sent.push(text)
  }
  close() {}
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  FakeSocket.all = []
})

test('when closed because the device was unregistered (4401), calls onRevoked instead of reconnecting', () => {
  vi.useFakeTimers()
  vi.stubGlobal('WebSocket', FakeSocket)
  const revoked = vi.fn()
  createHttpClient('https://mac.ts.net:47843', '', { onRevoked: revoked })
  expect(FakeSocket.all).toHaveLength(1)
  FakeSocket.all[0]!.onclose?.({ code: 4401 })
  vi.advanceTimersByTime(10_000)
  expect(FakeSocket.all).toHaveLength(1)
  expect(revoked).toHaveBeenCalledOnce()
})

test('reconnects when closed for other reasons', () => {
  vi.useFakeTimers()
  vi.stubGlobal('WebSocket', FakeSocket)
  const revoked = vi.fn()
  createHttpClient('https://mac.ts.net:47843', '', { onRevoked: revoked })
  FakeSocket.all[0]!.onclose?.({ code: 1006 })
  vi.advanceTimersByTime(1000)
  expect(FakeSocket.all).toHaveLength(2)
  expect(revoked).not.toHaveBeenCalled()
})

test('opens the screen connection with a device id and token, and separates state, frames and close', () => {
  vi.stubGlobal('WebSocket', FakeSocket)
  const client = createHttpClient('https://mac.ts.net:47843', 'a b')
  const h = { status: vi.fn(), frame: vi.fn(), closed: vi.fn() }
  const conn = client.screen.connect('m/1', h)
  const sock = FakeSocket.all[1]!
  expect(sock.url).toBe('wss://mac.ts.net:47843/api/v1/screen-ws?host=m%2F1&token=a+b')
  // Input before opening is dropped.
  conn.send({ type: 'release' })
  sock.readyState = FakeSocket.OPEN
  conn.send({ type: 'ack', frames: 3 })
  expect(sock.sent).toEqual(['{"type":"ack","frames":3}'])
  sock.onmessage?.({ data: '{"type":"status","state":"live"}' })
  expect(h.status).toHaveBeenCalledWith({ type: 'status', state: 'live' })
  const bytes = new ArrayBuffer(16)
  sock.onmessage?.({ data: bytes })
  expect(h.frame).toHaveBeenCalledWith(bytes)
  sock.onclose?.({ code: 4403 })
  expect(h.closed).toHaveBeenCalledWith(4403)
  // Closing it oneself is not reported.
  conn.close()
  expect(sock.onclose).toBeNull()
})
test('does not replay offline input after a socket closes', () => {
  vi.useFakeTimers()
  vi.stubGlobal('WebSocket', FakeSocket)
  const client = createHttpClient('https://example.test', '')
  const lost = vi.fn()
  client.onDisconnect?.(lost)
  const first = FakeSocket.all[0]!
  first.onopen?.()
  first.onclose?.({ code: 1006 })
  client.send({ v: 1, type: 'agent.send', hostId: 'h', sessionId: 's', text: 'late' })
  vi.advanceTimersByTime(300)
  const next = FakeSocket.all[1]!
  const sent = vi.spyOn(next, 'send')
  next.onopen?.()
  expect(lost).toHaveBeenCalledOnce()
  expect(sent).not.toHaveBeenCalled()
})

test('delivers the initial session snapshot even when React subscribes late', () => {
  vi.stubGlobal('WebSocket', FakeSocket)
  const client = createHttpClient('https://example.test', '')
  const message = { v: 1, type: 'agents.changed', hostId: 'h', sessions: [], available: [] }
  FakeSocket.all[0]!.onmessage?.({ data: JSON.stringify(message) })
  const receive = vi.fn()
  client.onMessage(receive)
  expect(receive).toHaveBeenCalledWith(message)
})

test('the simulator and browser screens state what they can do in the address', () => {
  vi.stubGlobal('WebSocket', FakeSocket)
  const client = createHttpClient('https://mac.ts.net:47843', '')
  client.devices.connect('s1', { status: vi.fn(), frame: vi.fn(), closed: vi.fn() })
  client.browser.watch('sp_a-p1', { opened: vi.fn(), message: vi.fn(), frame: vi.fn(), closed: vi.fn() })
  expect(FakeSocket.all.slice(1).map((x) => x.url.split('/api/v1/')[1])).toEqual([
    'device-ws?session=s1&h264=1',
    'browser-ws?page=sp_a-p1&cursor=1',
  ])
})
