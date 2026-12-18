import { randomUUID } from 'node:crypto'
import * as z from 'zod'
import { call, callRaw, OrcaRpcError } from './connect.js'
import type { B0Host } from './hosts.js'
import { orca } from './orca-runtime.js'

/** 구조화 세션을 쓰는 client가 밝혀야 하는 capability(orca CLI의 AGENT_READ_CLIENT_CAPABILITIES와 같은 묶음 중 세션 쪽). */
export const CHAT_CLIENT_CAPABILITIES = [
  'agent-session.structured.v1',
  'agent-session.structured.claude.v1',
  'agent-session.structured.registered-agents.v1'
] as const

const CreateShape = z.object({}).passthrough()

/** 세션을 만들고 첫 메시지를 함께 보낸다. 세션 ID를 돌려준다. */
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

/** role이 'user'가 아닌 메시지(assistant 등) 아래의 글만 모은다. */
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

export async function openChatStream(host: B0Host, sessionId: string): Promise<ChatStream> {
  const events: unknown[] = []
  let text = ''
  const waiters = new Set<() => void>()
  let resolveFirst!: (v: unknown) => void
  let rejectFirst!: (e: unknown) => void
  const firstEvent = new Promise<unknown>((res, rej) => {
    resolveFirst = res
    rejectFirst = rej
  })
  const subscription = await orca.subscribeRemoteRuntimeTransport(
    host.connection,
    'agentSession.subscribe',
    { sessionId },
    30_000,
    {
      onResponse: (response) => {
        if (!response.ok) {
          rejectFirst(new OrcaRpcError('agentSession.subscribe', response.error.code, response.error.message))
          return
        }
        events.push(response.result)
        if (events.length === 1) resolveFirst(response.result)
        text += assistantStrings(response.result).join('\n')
        for (const w of waiters) w()
      },
      onError: (error) => rejectFirst(error)
    },
    { clientCapabilities: CHAT_CLIENT_CAPABILITIES as never }
  )
  return {
    firstEvent,
    waitForAssistantText: (needle, ms) =>
      new Promise<void>((resolve, reject) => {
        const check = () => {
          if (text.includes(needle)) {
            waiters.delete(check)
            clearTimeout(timer)
            resolve()
          }
        }
        const timer = setTimeout(() => {
          waiters.delete(check)
          reject(new Error(`${ms}ms 안에 '${needle}'가 대화에 없다(이벤트 ${events.length}개)`))
        }, ms)
        waiters.add(check)
        check()
      }),
    kinds: () =>
      events.map((e) => {
        const o = e as { type?: string; kind?: string }
        return o.type ?? o.kind ?? '?'
      }),
    shapes: () => events.map((e) => shape(e)),
    close: () => subscription.close()
  }
}

export async function closeChat(host: B0Host, sessionId: string): Promise<void> {
  const response = await callRaw(host.connection, 'agentSession.close', { sessionId }, 15_000, CHAT_CLIENT_CAPABILITIES)
  if (!response.ok) throw new OrcaRpcError('agentSession.close', response.error.code, response.error.message)
}
