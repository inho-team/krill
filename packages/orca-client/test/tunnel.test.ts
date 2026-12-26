import { describe, expect, test, vi } from 'vitest'
import { openTunnel, TUNNEL_CAPABILITIES, UnexpectedOrcaResponse, type TunnelSubscribe } from '../src/index.js'

type Cb = Parameters<TunnelSubscribe>[4]

// Fake subscription: the test drives the callbacks directly.
function fakeSubscribe() {
  const seen: { method?: string; options?: Parameters<TunnelSubscribe>[5]; cb?: Cb; closed: boolean } = {
    closed: false,
  }
  const subscribe: TunnelSubscribe = async (_conn, method, _params, _timeout, cb, options) => {
    seen.method = method
    seen.options = options
    seen.cb = cb
    return { close: () => void (seen.closed = true), sendBinary: () => true }
  }
  return { seen, subscribe }
}

const tick = () => new Promise((r) => setTimeout(r, 0))
const ok = (result: unknown) => ({ id: '1', ok: true as const, result })

describe('openTunnel', () => {
  test('opens with both capabilities', async () => {
    const { seen, subscribe } = fakeSubscribe()
    const p = openTunnel({}, { subscribe })
    await tick()
    expect(seen.method).toBe('network.portForward')
    expect(seen.options?.clientCapabilities).toEqual(['network.portForward.v1', 'network.browserTunnel.window.v2'])
    expect([...TUNNEL_CAPABILITIES]).toEqual([...(seen.options?.clientCapabilities ?? [])])
    seen.cb!.onResponse(ok({ type: 'ready', tunnelGeneration: 1 }))
    await p
  })

  test('ready event yields tunnel with generation and windowV2', async () => {
    const { seen, subscribe } = fakeSubscribe()
    const p = openTunnel({}, { subscribe })
    await tick()
    seen.cb!.onResponse(ok({ type: 'ready', tunnelGeneration: 3, capabilities: ['network.browserTunnel.window.v2'] }))
    const t = await p
    expect(t.generation).toBe(3)
    expect(t.windowV2).toBe(true)
    expect(t.closed).toBe(false)
    t.close()
    expect(t.closed).toBe(true)
    expect(seen.closed).toBe(true)
  })

  test('host without window capability yields windowV2 false', async () => {
    const { seen, subscribe } = fakeSubscribe()
    const p = openTunnel({}, { subscribe })
    await tick()
    seen.cb!.onResponse(ok({ type: 'ready', tunnelGeneration: 2 }))
    expect((await p).windowV2).toBe(false)
  })

  test('unknown response rejects with UnexpectedOrcaResponse', async () => {
    const { seen, subscribe } = fakeSubscribe()
    const p = openTunnel({}, { subscribe })
    await tick()
    seen.cb!.onResponse(ok({ type: 'weird' }))
    const err = await p.catch((e: unknown) => e)
    expect(err).toBeInstanceOf(UnexpectedOrcaResponse)
    expect((err as Error).message).toContain('network.portForward')
    expect(seen.closed).toBe(true)
  })

  test('closed event before ready rejects', async () => {
    const { seen, subscribe } = fakeSubscribe()
    const p = openTunnel({}, { subscribe })
    await tick()
    seen.cb!.onResponse(ok({ type: 'closed', tunnelGeneration: 1 }))
    await expect(p).rejects.toThrow(/tunnel/)
  })

  test('error response before ready rejects with code', async () => {
    const { seen, subscribe } = fakeSubscribe()
    const p = openTunnel({}, { subscribe })
    await tick()
    seen.cb!.onResponse({ id: '1', ok: false, error: { code: 'method_not_found', message: 'x' } })
    await expect(p).rejects.toThrow(/method_not_found/)
  })

  test('socket close after ready calls onClosed and marks closed', async () => {
    const { seen, subscribe } = fakeSubscribe()
    const closed: Error[] = []
    const p = openTunnel({}, { subscribe, onClosed: (e) => closed.push(e) })
    await tick()
    seen.cb!.onResponse(ok({ type: 'ready', tunnelGeneration: 1 }))
    const t = await p
    seen.cb!.onClose?.(1006, 'gone')
    expect(closed).toHaveLength(1)
    expect(t.closed).toBe(true)
    await expect(t.open(1234)).rejects.toThrow()
  })

  test('ready before subscribe resolves does not arm the ready timeout', async () => {
    vi.useFakeTimers()
    try {
      const closed: Error[] = []
      const subscribe: TunnelSubscribe = async (_c, _m, _p, _t, cb) => {
        cb.onResponse(ok({ type: 'ready', tunnelGeneration: 1 }))
        return { close: () => {}, sendBinary: () => true }
      }
      const t = await openTunnel({}, { subscribe, onClosed: (e) => closed.push(e) })
      await vi.advanceTimersByTimeAsync(20_000)
      expect(closed).toEqual([])
      expect(t.closed).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })
})
