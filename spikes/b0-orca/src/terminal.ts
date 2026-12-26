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

/** Sends while stating who is typing. Otherwise it may be refused, because the same device's phone subscription is seen as holding the input right. */
export async function sendLine(
  host: B0Host,
  handle: string,
  text: string,
  client: { id: string; type: 'desktop' | 'mobile' } = { id: 'krill-b0-desktop', type: 'desktop' }
): Promise<void> {
  const result = await call(host, 'terminal.send', { terminal: handle, text, enter: true, client }, SendShape)
  if (!result.send.accepted) throw new Error(`terminal.send: input was refused (${handle}): ${JSON.stringify(result.send)}`)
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
 * Subscription callbacks and stream state. If the socket closes or an error occurs, whatever was waiting (firstFrame, waitFor, waitForFrame)
 * fails with the cause (close code and reason, or the error code) included.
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
    ended = new Error(`terminal.subscribe ended: ${message}`)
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
      const timer = setTimeout(() => waiter.fail(new Error(`timed out after ${ms}ms`)), ms)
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
      if (result.type === 'end') end({ reason: 'end' }, 'the terminal closed (type: end)')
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
    onClose: (code, reason) => end({ code, reason }, `socket closed code=${code ?? '?'} reason=${reason ?? ''}`)
  }
  const stream: TerminalStream = {
    firstFrame,
    frames,
    output: () => output,
    waitFor: (text, ms) =>
      wait(() => (output.includes(text) ? true : undefined), `'${JSON.stringify(text)}' is not in the output`, ms).then(() => undefined),
    closed,
    waitForFrame: (match, ms) =>
      wait(
        () =>
          frames.find((f): f is Record<string, unknown> => Boolean(f) && typeof f === 'object' && match(f as Record<string, unknown>)),
        'no matching frame',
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

/** Snapshot text of the first frame (presumably xterm serialization). */
export function snapshotText(frame: unknown): string {
  const f = frame as { serialized?: string; lines?: string[] }
  if (typeof f.serialized === 'string') return f.serialized
  if (Array.isArray(f.lines)) return f.lines.join('\r\n')
  throw new Error('the first frame has no serialized or lines')
}

/** For observation records: keeps only keys, types and lengths instead of the text (prompts print personal information). */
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

/** Shrinks to phone size ('mobile-fit') or restores the original ('restore'). */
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
