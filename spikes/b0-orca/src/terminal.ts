import * as z from 'zod'
import { call, callRaw } from './connect.js'
import type { B0Host } from './hosts.js'
import { orca } from './orca-runtime.js'

const CreateShape = z.object({ terminal: z.object({ handle: z.string() }).passthrough() }).passthrough()
const SendShape = z.object({ send: z.object({ accepted: z.boolean() }).passthrough() }).passthrough()

export async function createScratchTerminal(host: B0Host, worktree: string): Promise<string> {
  const result = await call(host, 'terminal.create', { worktree: `id:${worktree}`, title: 'krill-b0' }, CreateShape)
  return result.terminal.handle
}

/** 입력 주체를 밝혀 보낸다. 밝히지 않으면 같은 기기의 폰 구독이 입력권을 쥔 것으로 보고 거절될 수 있다. */
export async function sendLine(
  host: B0Host,
  handle: string,
  text: string,
  client: { id: string; type: 'desktop' | 'mobile' } = { id: 'krill-b0-desktop', type: 'desktop' }
): Promise<void> {
  const result = await call(host, 'terminal.send', { terminal: handle, text, enter: true, client }, SendShape)
  if (!result.send.accepted) throw new Error(`terminal.send: 입력이 거절됐다(${handle}): ${JSON.stringify(result.send)}`)
}

export async function closeTerminal(host: B0Host, handle: string): Promise<void> {
  const response = await callRaw(host.connection, 'terminal.close', { terminal: handle })
  if (!response.ok) throw new Error(`terminal.close: ${response.error.code}: ${response.error.message}`)
}

export type TerminalStreamOptions = {
  clientId: string
  type: 'desktop' | 'mobile'
  cols?: number
  rows?: number
  capabilities?: Record<string, 1>
}

export type TerminalStream = {
  firstFrame: Promise<unknown>
  output(): string
  waitFor(text: string, ms: number): Promise<void>
  closed: Promise<{ code?: number; reason?: string }>
  frames: unknown[]
  waitForFrame(match: (frame: Record<string, unknown>) => boolean, ms: number): Promise<Record<string, unknown>>
  close(): void
}

const OUTPUT_TYPES = new Set(['data'])

export async function openTerminalStream(
  host: B0Host,
  handle: string,
  opts: TerminalStreamOptions
): Promise<TerminalStream> {
  let output = ''
  const frames: unknown[] = []
  const waiters = new Set<() => void>()
  let resolveFirst!: (v: unknown) => void
  let rejectFirst!: (e: unknown) => void
  const firstFrame = new Promise<unknown>((res, rej) => {
    resolveFirst = res
    rejectFirst = rej
  })
  let resolveClosed!: (v: { code?: number; reason?: string }) => void
  const closed = new Promise<{ code?: number; reason?: string }>((res) => (resolveClosed = res))
  const notify = () => {
    for (const w of waiters) w()
  }
  const params = {
    terminal: handle,
    client: { id: opts.clientId, type: opts.type },
    ...(opts.cols && opts.rows ? { viewport: { cols: opts.cols, rows: opts.rows } } : {}),
    ...(opts.capabilities ? { capabilities: opts.capabilities } : {})
  }
  const subscription = await orca.subscribeRemoteRuntimeTransport(host.connection, 'terminal.subscribe', params, 15_000, {
    onResponse: (response) => {
      if (!response.ok) {
        frames.push({ error: response.error })
        rejectFirst(new Error(`terminal.subscribe: ${response.error.code}: ${response.error.message}`))
        resolveClosed({ reason: `${response.error.code}: ${response.error.message}` })
        return
      }
      const result = response.result as { type?: string; chunk?: string }
      frames.push(result)
      if (frames.length === 1) resolveFirst(result)
      notify()
      if (result.type && OUTPUT_TYPES.has(result.type) && typeof result.chunk === 'string') {
        output += result.chunk
        notify()
      } else if (result.type && /end|exit|close/i.test(result.type)) {
        resolveClosed({ reason: result.type })
      }
    },
    onBinary: (bytes) => {
      const frame = orca.decodeTerminalStreamFrame(bytes)
      const opcode = frame ? orca.TerminalStreamOpcode[frame.opcode] : 'undecodable'
      frames.push({ binary: bytes.length, opcode })
      if (frames.length === 1) resolveFirst({ binary: bytes, opcode })
      if (frame && frame.opcode === orca.TerminalStreamOpcode.Output) {
        output += orca.decodeTerminalStreamText(frame.payload)
        notify()
      }
    },
    onError: (error) => {
      rejectFirst(error)
      resolveClosed({ reason: `error: ${error.code}: ${error.message}` })
    },
    onClose: (code, reason) => resolveClosed({ code, reason })
  })
  return {
    firstFrame,
    frames,
    output: () => output,
    waitFor: (text, ms) =>
      new Promise<void>((resolve, reject) => {
        const check = () => {
          if (output.includes(text)) {
            waiters.delete(check)
            clearTimeout(timer)
            resolve()
          }
        }
        const timer = setTimeout(() => {
          waiters.delete(check)
          reject(new Error(`${ms}ms 안에 '${JSON.stringify(text)}'가 출력에 없다`))
        }, ms)
        waiters.add(check)
        check()
      }),
    closed,
    waitForFrame: (match, ms) =>
      new Promise((resolve, reject) => {
        let seen = 0
        const check = () => {
          for (; seen < frames.length; seen++) {
            const f = frames[seen] as Record<string, unknown>
            if (f && typeof f === 'object' && match(f)) {
              waiters.delete(check)
              clearTimeout(timer)
              resolve(f)
              return
            }
          }
        }
        const timer = setTimeout(() => {
          waiters.delete(check)
          reject(new Error(`${ms}ms 안에 맞는 프레임이 없다`))
        }, ms)
        waiters.add(check)
        check()
      }),
    close: () => subscription.close()
  }
}

/** 첫 프레임의 스냅샷 글(xterm 직렬화로 추정). */
export function snapshotText(frame: unknown): string {
  const f = frame as { serialized?: string; lines?: string[] }
  if (typeof f.serialized === 'string') return f.serialized
  if (Array.isArray(f.lines)) return f.lines.join('\r\n')
  throw new Error('첫 프레임에 serialized·lines가 없다')
}

/** 관찰 기록용: 글 내용 대신 키, 형식, 길이만 남긴다(프롬프트에 개인정보가 찍힘). */
export function shapeOfFrame(frame: unknown): unknown {
  if (Array.isArray(frame)) return { array: frame.length, first: shapeOfFrame(frame[0]) }
  if (frame && typeof frame === 'object') {
    return Object.fromEntries(
      Object.entries(frame).map(([k, v]) => [
        k,
        typeof v === 'string'
          ? ['type', 'displayMode'].includes(k)
            ? v
            : `<string ${v.length}>`
          : typeof v === 'number' || typeof v === 'boolean' || v === null
            ? v
            : shapeOfFrame(v)
      ])
    )
  }
  return typeof frame
}

const ResizeShape = z.object({ terminal: z.object({ handle: z.string() }).passthrough() }).passthrough()

/** 폰 크기로 줄이거나('mobile-fit') 원래대로 되돌린다('restore'). */
export async function resizeForClient(
  host: B0Host,
  handle: string,
  clientId: string,
  size: { cols: number; rows: number } | 'restore'
): Promise<unknown> {
  const params =
    size === 'restore'
      ? { terminal: handle, mode: 'restore', clientId }
      : { terminal: handle, mode: 'mobile-fit', cols: size.cols, rows: size.rows, clientId }
  return await call(host, 'terminal.resizeForClient', params, ResizeShape)
}
