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

// 데스크톱 구독(JSON) 프레임. B0에서 관찰한 형식(docs/analysis/10 확정 2).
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

/** orca 구독 콜백을 sink 호출로 바꾼다. 끝(end·닫힘·오류·모르는 프레임)은 한 번만 알린다. */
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
        end({ error: `${METHOD}: 모르는 프레임: ${JSON.stringify(response.result).slice(0, 300)}` })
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
      // 데스크톱 구독은 JSON만 받는다. 바이너리는 오면 무시하지 않고 끝낸다.
      end({ error: `${METHOD}: 데스크톱 구독에 바이너리 프레임이 왔다` })
    },
    onError: (error) => end({ error: `${METHOD}: ${error.code}: ${error.message}` }),
    onClose: (code, reason) => end({ ...(code !== undefined ? { code } : {}), reason: reason ?? '' }),
  }
}

export type TerminalStreamOptions = { clientId: string; cols: number; rows: number }

/** 데스크톱 클라이언트로 터미널을 구독한다. viewport가 PTY 크기를 정한다. */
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
