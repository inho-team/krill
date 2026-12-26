import { Duplex } from 'node:stream'
import { orca, type OrcaTunnelClient, type RemoteRuntimeTransportSubscription } from './orca-runtime.js'
import { expectShape } from './expect-shape.js'
import type { OrcaConnection } from './rpc.js'
import type * as z from 'zod'

const METHOD = 'network.portForward'
const READY_TIMEOUT_MS = 15_000

/** Client capabilities announced to the host when opening a tunnel. */
export const TUNNEL_CAPABILITIES = ['network.portForward.v1', 'network.browserTunnel.window.v2'] as const
const WINDOW_V2 = 'network.browserTunnel.window.v2'

/** The host refused to open the destination. code is the value orca gave (destination_blocked, destination_error and so on). */
export class TunnelOpenError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'TunnelOpenError'
  }
}

export type OrcaTunnel = {
  generation: number
  windowV2: boolean
  /** Opens a stream to a port on the host itself. host accepts only localhost (also tries ::1), 127.0.0.1 (default) and ::1. */
  open(port: number, host?: string): Promise<Duplex>
  close(): void
  readonly closed: boolean
}

export type TunnelSubscribe = typeof orca.subscribeRemoteRuntimeTransport

export type OpenTunnelOptions = {
  windowV2?: boolean
  onClosed?(error: Error): void
  /** Injection for tests. Defaults to subscribeRemoteRuntimeTransport from the orca bundle. */
  subscribe?: TunnelSubscribe
}

/** Wraps a stream orca opened in a Node Duplex. Bytes the parser received count as consumed as soon as they are read, and the window is refilled. */
function wrapStream(upstream: Duplex & { settleRead?(bytes: number): void }): Duplex {
  const wrapped = new Duplex({
    allowHalfOpen: true,
    read: () => upstream.resume(),
    write: (chunk: Buffer, _enc, cb) => {
      upstream.write(chunk, cb)
    },
    final: (cb) => {
      upstream.end(cb)
    },
    destroy: (err, cb) => {
      upstream.destroy(err ?? undefined)
      cb(null)
    },
  })
  upstream.on('data', (chunk: Buffer) => {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    const room = wrapped.push(bytes)
    upstream.settleRead?.(bytes.byteLength)
    if (!room) upstream.pause()
  })
  upstream.once('end', () => wrapped.push(null))
  upstream.once('error', (e) => wrapped.destroy(e))
  upstream.once('close', () => {
    if (!wrapped.destroyed) wrapped.destroy()
  })
  return wrapped
}

/** Opens an orca network.portForward tunnel over a pairing connection. Failure before ready rejects; a later disconnect is reported through onClosed. */
export function openTunnel(conn: OrcaConnection, opts: OpenTunnelOptions = {}): Promise<OrcaTunnel> {
  const wantV2 = opts.windowV2 ?? true
  const subscribe = opts.subscribe ?? orca.subscribeRemoteRuntimeTransport
  return new Promise<OrcaTunnel>((resolve, reject) => {
    let sub: RemoteRuntimeTransportSubscription | null = null
    let client: OrcaTunnelClient | null = null
    let tunnel: OrcaTunnel | null = null
    let settled = false
    let closed = false
    let timer: ReturnType<typeof setTimeout> | undefined

    const finish = (error: Error) => {
      if (closed) return
      closed = true
      clearTimeout(timer)
      client?.close(error)
      try {
        sub?.close()
      } catch {
        // A subscription that is already closed
      }
      if (!settled) {
        settled = true
        reject(error)
      } else {
        opts.onClosed?.(error)
      }
    }

    const onResponse = (r: { ok: boolean; result?: unknown; error?: { code: string; message: string } }) => {
      if (!r.ok)
        return finish(
          new TunnelOpenError(r.error?.code ?? 'unknown', `${METHOD}: ${r.error?.code}: ${r.error?.message}`),
        )
      let ev:
        | { type: 'ready'; tunnelGeneration: number; capabilities?: string[] }
        | { type: 'closed'; tunnelGeneration: number }
      try {
        ev = expectShape(METHOD, r.result, orca.BrowserNetworkTunnelEvent as unknown as z.ZodType<typeof ev>)
      } catch (e) {
        return finish(e as Error)
      }
      if (ev.type === 'closed')
        return finish(new Error(`${METHOD}: the host closed the tunnel (generation ${ev.tunnelGeneration})`))
      if (client) return // Ignore a duplicate ready for the same tunnel
      const windowV2 = ev.capabilities?.includes(WINDOW_V2) === true
      const c = new orca.BrowserNetworkTunnelClient({
        tunnelGeneration: ev.tunnelGeneration,
        sendBinary: (b) => sub?.sendBinary?.(b) ?? false,
        flowControl: windowV2
          ? orca.BROWSER_NETWORK_TUNNEL_WINDOW_V2_FLOW_CONTROL
          : orca.BROWSER_NETWORK_TUNNEL_LEGACY_FLOW_CONTROL,
        onClosed: (e) => finish(e),
      })
      client = c
      tunnel = {
        generation: ev.tunnelGeneration,
        windowV2,
        get closed() {
          return closed
        },
        async open(port, host = '127.0.0.1') {
          if (closed) throw new Error('The tunnel is closed')
          try {
            return wrapStream(await c.open({ host, port }))
          } catch (e) {
            // orca puts the refusal reason at the end of the error message ("Browser tunnel destination failed: <code>").
            const message = (e as Error).message
            const code = /destination failed: (\S+)/.exec(message)?.[1] ?? 'open_failed'
            throw new TunnelOpenError(code, message)
          }
        },
        close() {
          finish(new Error('The tunnel was closed'))
        },
      }
      clearTimeout(timer)
      settled = true
      resolve(tunnel)
    }

    subscribe(
      conn,
      METHOD,
      {},
      READY_TIMEOUT_MS,
      {
        onResponse: (r) => onResponse(r as Parameters<typeof onResponse>[0]),
        onBinary: (b) => {
          if (!client) return finish(new Error(`${METHOD}: received binary before ready`))
          client.handleBinary(b)
        },
        onError: (e) => finish(new Error(`${METHOD}: ${e.code}: ${e.message}`)),
        onClose: (code, reason) => finish(new Error(`${METHOD}: socket closed ${code ?? ''} ${reason ?? ''}`.trim())),
      },
      { perMessageDeflate: false, clientCapabilities: wantV2 ? TUNNEL_CAPABILITIES : [TUNNEL_CAPABILITIES[0]] },
    ).then(
      (s) => {
        sub = s
        if (closed) s.close()
        else if (!settled)
          timer = setTimeout(() => finish(new Error(`${METHOD}: timed out waiting for ready`)), READY_TIMEOUT_MS)
      },
      (e: Error) => finish(e),
    )
  })
}
