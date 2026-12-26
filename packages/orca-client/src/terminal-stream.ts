import * as z from 'zod'
import { orca, type RemoteRuntimeTransportCallbacks } from './orca-runtime.js'
import { ensureClientHome, type OrcaConnection } from './rpc.js'

export type TerminalSnapshot = { serialized: string; cols: number; rows: number; cwd?: string }
export type TerminalEnd = { code?: number; reason?: string; error?: string }

export type TerminalStreamSink = {
  onSnapshot(s: TerminalSnapshot): void
  onData(chunk: string): void
  onResize(r: { mode: string; cols: number; rows: number }): void
  onEnd(why: TerminalEnd): void
}

export type TerminalStreamHandle = { close(): void }

type Callbacks = RemoteRuntimeTransportCallbacks

const METHOD = 'terminal.subscribe'

// Desktop subscription (JSON) frames. The format observed in B0 (docs/analysis/10, decision 2).
const Frame = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('scrollback'),
      serialized: z.string(),
      cols: z.number(),
      rows: z.number(),
      cwd: z.string().nullish(),
    })
    .passthrough(),
  z.object({ type: z.literal('data'), chunk: z.string() }).passthrough(),
  z
    .object({ type: z.literal('fit-override-changed'), mode: z.string(), cols: z.number(), rows: z.number() })
    .passthrough(),
  z.object({ type: z.literal('end') }).passthrough(),
])

/** Turns orca subscription callbacks into sink calls. The end (end, close, error, unknown frame) is reported only once. */
export function createTerminalStreamCallbacks(sink: TerminalStreamSink): Callbacks {
  let ended = false
  const end = (why: TerminalEnd) => {
    if (ended) return
    ended = true
    sink.onEnd(why)
  }
  return {
    onResponse: (response) => {
      if (ended) return
      if (!response.ok) {
        end({ error: `${METHOD}: ${response.error.code}: ${response.error.message}` })
        return
      }
      const parsed = Frame.safeParse(response.result)
      if (!parsed.success) {
        end({ error: `${METHOD}: unknown frame: ${JSON.stringify(response.result).slice(0, 300)}` })
        return
      }
      const frame = parsed.data
      switch (frame.type) {
        case 'scrollback':
          sink.onSnapshot({
            serialized: frame.serialized,
            cols: frame.cols,
            rows: frame.rows,
            ...(frame.cwd ? { cwd: frame.cwd } : {}),
          })
          break
        case 'data':
          sink.onData(frame.chunk)
          break
        case 'fit-override-changed':
          sink.onResize({ mode: frame.mode, cols: frame.cols, rows: frame.rows })
          break
        case 'end':
          end({ reason: 'end' })
          break
      }
    },
    onBinary: () => {
      // Desktop subscriptions only accept JSON. Binary is not ignored but ends the subscription.
      end({ error: `${METHOD}: received a binary frame on a desktop subscription` })
    },
    onError: (error) => end({ error: `${METHOD}: ${error.code}: ${error.message}` }),
    onClose: (code, reason) => end({ ...(code !== undefined ? { code } : {}), reason: reason ?? '' }),
  }
}

export type TerminalStreamOptions = { clientId: string; cols: number; rows: number }

/** Subscribes to a terminal as a desktop client. viewport sets the PTY size. */
export async function openTerminalStream(
  conn: OrcaConnection,
  handle: string,
  opts: TerminalStreamOptions,
  sink: TerminalStreamSink,
): Promise<TerminalStreamHandle> {
  ensureClientHome()
  const params = {
    terminal: handle,
    client: { id: opts.clientId, type: 'desktop' },
    viewport: { cols: opts.cols, rows: opts.rows },
  }
  const subscription = await orca.subscribeRemoteRuntimeTransport(
    conn,
    METHOD,
    params,
    15_000,
    createTerminalStreamCallbacks(sink),
  )
  return { close: () => subscription.close() }
}
