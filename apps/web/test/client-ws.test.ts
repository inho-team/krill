import { renderHook, waitFor } from '@testing-library/react'
import { StrictMode } from 'react'
import { createPitterStore } from '../src/api/store.js'
import { useBoot, type Boot } from '../src/api/use-boot.js'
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
  close = vi.fn()
}

afterEach(() => {
  vi.restoreAllMocks()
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
  window.dispatchEvent(new Event('online'))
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

test('bounds ordinary requests and keeps caller cancellation and longer interactive deadlines', async () => {
  vi.stubGlobal('WebSocket', FakeSocket)
  const signals: (AbortSignal | null | undefined)[] = []
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    signals.push(init.signal)
    return { ok: true, json: async () => ({ element: null }) }
  })
  const timeout = vi.spyOn(AbortSignal, 'timeout')
  const client = createHttpClient('https://example.test', '')
  await client.listHosts()
  expect(signals[0]).toBeInstanceOf(AbortSignal)
  expect(timeout).toHaveBeenLastCalledWith(30_000)
  const cancel = new AbortController()
  await client.browser.pick('page', cancel.signal)
  expect(timeout.mock.calls.at(-1)![0]).toBeGreaterThan(180_000)
  expect(signals[1]).not.toBe(cancel.signal)
  cancel.abort()
  expect(signals[1]?.aborted).toBe(true)
  client.dispose()
})

test('pauses retries offline, reconnects once online and cancels pending retries on disposal', () => {
  vi.useFakeTimers()
  vi.stubGlobal('WebSocket', FakeSocket)
  const client = createHttpClient('https://example.test', '')
  FakeSocket.all[0]!.onclose?.({ code: 1006 })
  window.dispatchEvent(new Event('offline'))
  vi.advanceTimersByTime(10_000)
  expect(FakeSocket.all).toHaveLength(1)
  window.dispatchEvent(new Event('online'))
  window.dispatchEvent(new Event('online'))
  expect(FakeSocket.all).toHaveLength(2)
  FakeSocket.all[1]!.onclose?.({ code: 1006 })
  expect(vi.getTimerCount()).toBe(1)
  client.dispose()
  expect(vi.getTimerCount()).toBe(0)
  window.dispatchEvent(new Event('online'))
  vi.advanceTimersByTime(10_000)
  expect(FakeSocket.all).toHaveLength(2)
})

test('jitter spreads retries within the backoff window and disposal closes the active socket', () => {
  vi.useFakeTimers()
  vi.stubGlobal('WebSocket', FakeSocket)
  vi.spyOn(Math, 'random').mockReturnValue(0)
  const client = createHttpClient('https://example.test', '')
  FakeSocket.all[0]!.onclose?.({ code: 1006 })
  vi.advanceTimersByTime(124)
  expect(FakeSocket.all).toHaveLength(1)
  vi.advanceTimersByTime(1)
  expect(FakeSocket.all).toHaveLength(2)
  const active = FakeSocket.all[1]!
  client.dispose()
  client.dispose()
  expect(active.close).toHaveBeenCalledOnce()
  expect(active.onclose).toBeNull()
})

test('the caller can stop a body read without AbortSignal.any and the listener is removed', async () => {
  vi.stubGlobal('WebSocket', FakeSocket)
  vi.stubGlobal('AbortSignal', { timeout: AbortSignal.timeout.bind(AbortSignal) })
  const cancel = new AbortController()
  const off = vi.spyOn(cancel.signal, 'removeEventListener')
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => ({
    ok: true,
    json: async () => {
      cancel.abort()
      init.signal!.throwIfAborted()
    },
  }))
  const client = createHttpClient('https://example.test', '')
  await expect(client.files.find('host', 'tree', 'query', cancel.signal)).rejects.toMatchObject({ name: 'AbortError' })
  expect(off).toHaveBeenCalledOnce()
  client.dispose()
})

test('mail sign-in and multipart reads outlast the IMAP idle timeout, while the inbox uses the default', async () => {
  vi.stubGlobal('WebSocket', FakeSocket)
  vi.stubGlobal('fetch', async () => Response.json({}))
  const timeout = vi.spyOn(AbortSignal, 'timeout')
  const client = createHttpClient('https://example.test', '')
  await client.mail.update('account', {})
  await client.mail.open('message', true)
  await client.mail.page({})
  expect(timeout.mock.calls.map(([ms]) => ms)).toEqual([600_000, 600_000, 30_000])
  client.dispose()
})

test('StrictMode disposes the discarded boot and unmount closes the surviving connection', async () => {
  vi.stubGlobal('WebSocket', FakeSocket)
  const load = async (): Promise<Boot> => ({
    kind: 'ready',
    store: createPitterStore(createHttpClient('https://example.test', '')),
    who: { kind: 'local' },
  })
  const { result, unmount } = renderHook(() => useBoot(load), { wrapper: StrictMode })
  await waitFor(() => expect(result.current.state.kind).toBe('ready'))
  expect(FakeSocket.all).toHaveLength(2)
  expect(FakeSocket.all[0]!.close).toHaveBeenCalledOnce()
  expect(FakeSocket.all[1]!.close).not.toHaveBeenCalled()
  unmount()
  expect(FakeSocket.all[1]!.close).toHaveBeenCalledOnce()
})

test('a deadline stops a stalled request even with a live caller signal and does not retry it', async () => {
  vi.stubGlobal('WebSocket', FakeSocket)
  const deadline = new AbortController()
  vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal)
  const fetch = vi.fn((_url: string, init: RequestInit) => {
    const signal = init.signal!
    return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
  })
  vi.stubGlobal('fetch', fetch)
  const client = createHttpClient('https://example.test', '')
  const caller = new AbortController()
  const result = client.linkPreview('host', 'https://example.test', caller.signal)
  deadline.abort(new DOMException('Timed out', 'TimeoutError'))
  await expect(result).rejects.toMatchObject({ name: 'TimeoutError' })
  expect(caller.signal.aborted).toBe(false)
  expect(fetch).toHaveBeenCalledOnce()
  client.dispose()
})
