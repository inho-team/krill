import { randomUUID } from 'node:crypto'
import * as z from 'zod'
import { call, callRaw, OrcaRpcError } from './connect.js'
import type { B0Host } from './hosts.js'
import { orca } from './orca-runtime.js'

/** Capabilities a client using structured sessions must declare (the session part of the same set as the orca CLI's AGENT_READ_CLIENT_CAPABILITIES). */
export const CHAT_CLIENT_CAPABILITIES = [
  'agent-session.structured.v1',
  'agent-session.structured.claude.v1',
  'agent-session.structured.registered-agents.v1'
] as const

const CreateShape = z.object({}).passthrough()

/** Creates a session and sends the first message with it. Returns the session ID. */
export async function createChat(
  host: B0Host,
  worktree: string,
  agent: 'claude' | 'codex',
  firstMessage: string
): Promise<string> {
  const sessionId = `krill-b0-${randomUUID()}`
  const params = orca.structuredAgentSessionCreateParams({
    sessionId,
    worktree: `id:${worktree}`,
    agent,
    firstMessage: {
      clientMessageId: randomUUID(),
      body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: firstMessage }] }
    },
    randomUuid: randomUUID
  })
  await call(host, 'agentSession.create', params, CreateShape, 60_000, CHAT_CLIENT_CAPABILITIES)
  return sessionId
}

export type ChatStream = {
  firstEvent: Promise<unknown>
  waitForAssistantText(text: string, ms: number): Promise<void>
  kinds(): string[]
  shapes(): unknown[]
  close(): void
}

function strings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') out.push(value)
  else if (Array.isArray(value)) for (const v of value) strings(v, out)
  else if (value && typeof value === 'object') for (const v of Object.values(value)) strings(v, out)
  return out
}

/** Collects only the text under messages whose role is not 'user' (assistant and so on). */
function assistantStrings(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) for (const v of value) assistantStrings(v, out)
  else if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>
    if (typeof o.role === 'string' && o.role !== 'user') strings(o, out)
    else for (const v of Object.values(o)) assistantStrings(v, out)
  }
  return out
}

function shape(value: unknown, depth = 0): unknown {
  if (depth > 4) return '…'
  if (Array.isArray(value)) return value.length ? [shape(value[0], depth + 1), `×${value.length}`] : []
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [
        k,
        typeof v === 'string' ? (['type', 'kind', 'role', 'status', 'state'].includes(k) ? v : `<string ${v.length}>`) : shape(v, depth + 1)
      ])
    )
  }
  return value
}

export type ChatStreamCallbacks = Parameters<typeof orca.subscribeRemoteRuntimeTransport>[4]

/** Subscription callbacks and conversation state. If the socket closes or an error occurs, whatever was waiting fails with the cause included. */
export function createChatStreamState(closeSubscription: () => void): {
  callbacks: ChatStreamCallbacks
  stream: ChatStream
} {
  const events: unknown[] = []
  let text = ''
  const waiters = new Set<{ check: () => void; fail: (e: Error) => void }>()
  let ended: Error | null = null
  let resolveFirst!: (v: unknown) => void
  let rejectFirst!: (e: unknown) => void
  const firstEvent = new Promise<unknown>((res, rej) => {
    resolveFirst = res
    rejectFirst = rej
  })
  firstEvent.catch(() => undefined)
  const end = (message: string) => {
    if (ended) return
    ended = new Error(`agentSession.subscribe ended: ${message}`)
    rejectFirst(ended)
    for (const w of [...waiters]) w.check()
    for (const w of [...waiters]) w.fail(ended)
  }
  const callbacks: ChatStreamCallbacks = {
    onResponse: (response) => {
      if (!response.ok) {
        end(`${response.error.code}: ${response.error.message}`)
        return
      }
      events.push(response.result)
      if (events.length === 1) resolveFirst(response.result)
      text += assistantStrings(response.result).join('\n')
      for (const w of [...waiters]) w.check()
    },
    onError: (error) => end(`${error.code}: ${error.message}`),
    onClose: (code, reason) => end(`socket closed code=${code ?? '?'} reason=${reason ?? ''}`)
  }
  const stream: ChatStream = {
    firstEvent,
    waitForAssistantText: (needle, ms) =>
      new Promise<void>((resolve, reject) => {
        const waiter = {
          check: () => {
            if (text.includes(needle)) {
              waiters.delete(waiter)
              clearTimeout(timer)
              resolve()
            }
          },
          fail: (error: Error) => {
            waiters.delete(waiter)
            clearTimeout(timer)
            reject(new Error(`'${needle}' is not in the assistant answer (${events.length} events): ${error.message}`))
          }
        }
        const timer = setTimeout(() => waiter.fail(new Error(`timed out after ${ms}ms`)), ms)
        waiters.add(waiter)
        waiter.check()
        if (waiters.has(waiter) && ended) waiter.fail(ended)
      }),
    kinds: () =>
      events.map((e) => {
        const o = e as { type?: string; kind?: string }
        return o.type ?? o.kind ?? '?'
      }),
    shapes: () => events.map((e) => shape(e)),
    close: closeSubscription
  }
  return { callbacks, stream }
}

export async function openChatStream(host: B0Host, sessionId: string): Promise<ChatStream> {
  let subscription: { close(): void } | undefined
  const { callbacks, stream } = createChatStreamState(() => subscription?.close())
  subscription = await orca.subscribeRemoteRuntimeTransport(
    host.connection,
    'agentSession.subscribe',
    { sessionId },
    30_000,
    callbacks,
    { clientCapabilities: CHAT_CLIENT_CAPABILITIES as never }
  )
  return stream
}

export async function closeChat(host: B0Host, sessionId: string): Promise<void> {
  const response = await callRaw(host.connection, 'agentSession.close', { sessionId }, 15_000, CHAT_CLIENT_CAPABILITIES)
  if (!response.ok) throw new OrcaRpcError('agentSession.close', response.error.code, response.error.message)
}
