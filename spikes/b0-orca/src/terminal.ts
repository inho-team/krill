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

type Waiter = { check: () => void; fail: (error: Error) => void }

export type TerminalStreamCallbacks = Parameters<typeof orca.subscribeRemoteRuntimeTransport>[4]

/**
 * 구독 콜백과 스트림 상태. 소켓이 닫히거나 오류가 나면 기다리던 것(firstFrame, waitFor, waitForFrame)을
 * 원인(close code·reason 또는 오류 코드)을 담아 실패시킨다.
 */
export function createTerminalStreamState(closeSubscription: () => void): {
  callbacks: TerminalStreamCallbacks
  stream: TerminalStream
} {
  let output = ''
  const frames: unknown[] = []
  const waiters = new Set<Waiter>()
  let ended: Error | null = null
  let resolveFirst!: (v: unknown) => void
  let rejectFirst!: (e: unknown) => void
  const firstFrame = new Promise<unknown>((res, rej) => {
    resolveFirst = res
    rejectFirst = rej
  })
  firstFrame.catch(() => undefined)
  let resolveClosed!: (v: { code?: number; reason?: string }) => void
  const closed = new Promise<{ code?: number; reason?: string }>((res) => (resolveClosed = res))
  const notify = () => {
    for (const w of [...waiters]) w.check()
  }
  const end = (why: { code?: number; reason?: string }, message: string) => {
    if (ended) return
    ended = new Error(`terminal.subscribe 끝남: ${message}`)
    resolveClosed(why)
    rejectFirst(ended)
    notify()
    for (const w of [...waiters]) w.fail(ended)
  }
  const wait = <T>(find: () => T | undefined, describe: string, ms: number) =>
    new Promise<T>((resolve, reject) => {
      const waiter: Waiter = {
        check: () => {
          const found = find()
          if (found !== undefined) {
            waiters.delete(waiter)
            clearTimeout(timer)
            resolve(found)
          }
        },
        fail: (error) => {
          waiters.delete(waiter)
          clearTimeout(timer)
          reject(new Error(`${describe}: ${error.message}`))
        }
      }
      const timer = setTimeout(() => waiter.fail(new Error(`${ms}ms 시간 초과`)), ms)
      waiters.add(waiter)
      waiter.check()
      if (waiters.has(waiter) && ended) waiter.fail(ended)
    })

  const callbacks: TerminalStreamCallbacks = {
    onResponse: (response) => {
      if (!response.ok) {
        frames.push({ error: response.error })
        end({ reason: `${response.error.code}: ${response.error.message}` }, `${response.error.code}: ${response.error.message}`)
        return
      }
      const result = response.result as { type?: string; chunk?: string }
      frames.push(result)
      if (frames.length === 1) resolveFirst(result)
      if (result.type && OUTPUT_TYPES.has(result.type) && typeof result.chunk === 'string') {
        output += result.chunk
      }
      notify()
      if (result.type === 'end') end({ reason: 'end' }, '터미널이 닫혔다(type: end)')
    },
    onBinary: (bytes) => {
      const frame = orca.decodeTerminalStreamFrame(bytes)
      const opcode = frame ? orca.TerminalStreamOpcode[frame.opcode] : 'undecodable'
      frames.push({ binary: bytes.length, opcode })
      if (frames.length === 1) resolveFirst({ binary: bytes, opcode })
      if (frame && frame.opcode === orca.TerminalStreamOpcode.Output) {
        output += orca.decodeTerminalStreamText(frame.payload)
      }
      notify()
    },
    onError: (error) => end({ reason: `error: ${error.code}: ${error.message}` }, `${error.code}: ${error.message}`),
    onClose: (code, reason) => end({ code, reason }, `소켓 닫힘 code=${code ?? '?'} reason=${reason ?? ''}`)
  }
  const stream: TerminalStream = {
    firstFrame,
    frames,
    output: () => output,
    waitFor: (text, ms) =>
      wait(() => (output.includes(text) ? true : undefined), `'${JSON.stringify(text)}'가 출력에 없다`, ms).then(() => undefined),
    closed,
    waitForFrame: (match, ms) =>
      wait(
        () =>
          frames.find((f): f is Record<string, unknown> => Boolean(f) && typeof f === 'object' && match(f as Record<string, unknown>)),
        '맞는 프레임이 없다',
        ms
      ),
    close: closeSubscription
  }
  return { callbacks, stream }
}

export async function openTerminalStream(
  host: B0Host,
  handle: string,
  opts: TerminalStreamOptions
): Promise<TerminalStream> {
  const params = {
    terminal: handle,
    client: { id: opts.clientId, type: opts.type },
    ...(opts.cols && opts.rows ? { viewport: { cols: opts.cols, rows: opts.rows } } : {}),
    ...(opts.capabilities ? { capabilities: opts.capabilities } : {})
  }
  let subscription: { close(): void } | undefined
  const { callbacks, stream } = createTerminalStreamState(() => subscription?.close())
  subscription = await orca.subscribeRemoteRuntimeTransport(host.connection, 'terminal.subscribe', params, 15_000, callbacks)
  return stream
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
