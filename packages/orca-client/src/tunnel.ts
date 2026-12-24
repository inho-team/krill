import { Duplex } from 'node:stream'
import { orca, type OrcaTunnelClient, type RemoteRuntimeTransportSubscription } from './orca-runtime.js'
import { expectShape } from './expect-shape.js'
import type { OrcaConnection } from './rpc.js'
import type * as z from 'zod'

const METHOD = 'network.portForward'
const READY_TIMEOUT_MS = 15_000

/** 터널을 열 때 호스트에 알리는 client capability. */
export const TUNNEL_CAPABILITIES = ['network.portForward.v1', 'network.browserTunnel.window.v2'] as const
const WINDOW_V2 = 'network.browserTunnel.window.v2'

/** 호스트가 목적지 열기를 거절했을 때. code는 orca가 준 값(destination_blocked, destination_error 등). */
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
  /** 호스트 자신의 포트로 스트림을 연다. host는 localhost(::1도 본다), 127.0.0.1(기본), ::1만 받는다. */
  open(port: number, host?: string): Promise<Duplex>
  close(): void
  readonly closed: boolean
}

export type TunnelSubscribe = typeof orca.subscribeRemoteRuntimeTransport

export type OpenTunnelOptions = {
  windowV2?: boolean
  onClosed?(error: Error): void
  /** 시험용 주입. 기본은 orca 묶음의 subscribeRemoteRuntimeTransport. */
  subscribe?: TunnelSubscribe
}

/** orca가 열어 준 스트림을 Node Duplex로 감싼다. 파서가 받은 바이트는 읽힌 즉시 소비한 것으로 보고 창을 보충한다. */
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

/** 페어링 연결로 orca network.portForward 터널을 연다. ready 전 실패는 거절, 뒤의 끊김은 onClosed로 알린다. */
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
        // 이미 닫힌 구독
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
        return finish(new Error(`${METHOD}: 호스트가 터널을 닫았다(세대 ${ev.tunnelGeneration})`))
      if (client) return // 같은 터널의 중복 ready는 무시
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
          if (closed) throw new Error('터널이 닫혔다')
          try {
            return wrapStream(await c.open({ host, port }))
          } catch (e) {
            // orca는 거절 사유를 오류 문구 끝에 담는다("Browser tunnel destination failed: <code>").
            const message = (e as Error).message
            const code = /destination failed: (\S+)/.exec(message)?.[1] ?? 'open_failed'
            throw new TunnelOpenError(code, message)
          }
        },
        close() {
          finish(new Error('터널을 닫았다'))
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
          if (!client) return finish(new Error(`${METHOD}: ready 전에 바이너리를 받았다`))
          client.handleBinary(b)
        },
        onError: (e) => finish(new Error(`${METHOD}: ${e.code}: ${e.message}`)),
        onClose: (code, reason) => finish(new Error(`${METHOD}: 소켓 닫힘 ${code ?? ''} ${reason ?? ''}`.trim())),
      },
      { perMessageDeflate: false, clientCapabilities: wantV2 ? TUNNEL_CAPABILITIES : [TUNNEL_CAPABILITIES[0]] },
    ).then(
      (s) => {
        sub = s
        if (closed) s.close()
        else if (!settled) timer = setTimeout(() => finish(new Error(`${METHOD}: ready 시간 초과`)), READY_TIMEOUT_MS)
      },
      (e: Error) => finish(e),
    )
  })
}
