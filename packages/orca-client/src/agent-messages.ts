import * as z from 'zod'
import { AGENT_CLIENT_CAPABILITIES } from './agent-session.js'
import { SendOutcomeUnknown, SendRefused, transportError } from './errors.js'
import { expectShape } from './expect-shape.js'
import type { RuntimeRpcError } from './orca-runtime.js'
import { callOrcaRaw, resultOf, type OrcaConnection } from './rpc.js'

// 다른 에이전트와 주고받기(orca agent.send·wait·read). 채팅형에만 보낼 수 있고 읽기는 둘 다 된다.

/** orca가 접수했다는 뜻이다. 상대가 읽거나 답했다는 뜻은 아니다. */
export type SendReceipt = { sessionId: string; delivery: 'queued' | 'submitted' }

export type WaitResult =
  /** shared: 다른 메시지와 같은 차례에 처리됐다. */
  | { status: 'done'; outcome: 'success' | 'failure' | 'cancellation'; shared: boolean }
  | {
      status: 'timed_out'
      stage: 'queued' | 'submitted' | 'turn_running'
      /** 이 글을 받은 차례가 멈춘 이유. queued에는 없다(앞 차례가 멈춰도 orca가 알리지 않는다). */
      blockedOn?: 'question' | 'permission'
      /** 글을 받은 세션. agent.list의 ID와 같다. */
      sessionId?: string
    }
  | { status: 'unproven' | 'fenced' | 'refused'; reason: string }

/** shortened: orca가 글을 줄였다. */
export type ReadEntry =
  | { kind: 'message'; role: string; text: string; shortened: boolean }
  | { kind: 'tool'; name: string; state: string | null; shortened: boolean }
  | { kind: 'approval' | 'question'; text: string; pending: boolean; shortened: boolean }
  | { kind: 'error'; text: string; shortened: boolean }

export type ReadResult = { kind: 'chat' | 'terminal'; entries: ReadEntry[]; limited: boolean }

const DELIVERY = { admitted_queued: 'queued', admitted_submitted: 'submitted' } as const

const SendShape = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('accepted'),
    receipt: z.object({ orcaSessionId: z.string(), delivery: z.enum(['admitted_queued', 'admitted_submitted']) }),
  }),
  z.object({ status: z.literal('refused'), code: z.string(), message: z.string() }),
])

const WaitShape = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('done'),
    turn: z.enum(['own', 'shared']),
    outcome: z.enum(['success', 'failure', 'cancellation']),
  }),
  z.object({
    status: z.literal('timed_out'),
    stage: z.enum(['queued', 'submitted', 'turn_running']),
    blockedOn: z.enum(['question', 'permission']).optional(),
    orcaSessionId: z.string().optional(),
  }),
  z.object({ status: z.enum(['unproven', 'fenced']), reason: z.string() }),
  z.object({ status: z.literal('refused'), reason: z.string(), message: z.string().optional() }),
])

const tool = { name: z.string(), state: z.string().optional() }
const shortened = z.boolean().optional()
const ReadShape = z.object({
  kind: z.enum(['chat', 'terminal']),
  limited: z.boolean(),
  entries: z.array(
    z.discriminatedUnion('kind', [
      z.object({
        kind: z.literal('message'),
        role: z.string(),
        text: z.string(),
        tools: z.array(z.object(tool)).optional(),
        shortened,
      }),
      z.object({ kind: z.literal('tool'), ...tool, shortened }),
      z.object({ kind: z.enum(['approval', 'question']), text: z.string(), pending: z.boolean(), shortened }),
      z.object({ kind: z.literal('error'), text: z.string(), shortened }),
    ]),
  ),
})

const capabilities = AGENT_CLIENT_CAPABILITIES

/** 보내기 전에 거부했다는 것이 확실한가. 나머지는 닿았을 수 있다고 본다. */
function notSent({ code, data }: RuntimeRpcError): boolean {
  const refusal = (data as { refusal?: { code?: unknown } } | undefined)?.refusal?.code
  return (
    code.startsWith('agent_') ||
    ['request_mismatch', 'invalid_argument', 'method_not_found'].includes(code) ||
    refusal === 'structured_agent_session_unsupported'
  )
}

/** 메시지 하나를 보낸다. 같은 requestId와 같은 글로 다시 부르면 두 번 보내지 않는다. */
export async function sendToAgent(
  conn: OrcaConnection,
  a: { id: string; text: string; requestId: string },
): Promise<SendReceipt> {
  const method = 'agent.send'
  const params = { id: a.id, text: a.text }
  const opts = { requestId: a.requestId, timeoutMs: 30_000, capabilities }
  const response = await callOrcaRaw(conn, method, params, opts).catch((e: unknown) => {
    throw transportError(method, e)
  })
  if (!response.ok && !notSent(response.error)) throw new SendOutcomeUnknown(method, response.error)
  const r = expectShape(method, resultOf(method, response), SendShape)
  if (r.status === 'refused') throw new SendRefused(method, r.code, r.message)
  return { sessionId: r.receipt.orcaSessionId, delivery: DELIVERY[r.receipt.delivery] }
}

/** 그 요청을 받은 차례가 끝나기를 기다린다. 보낼 때와 같은 페어링으로 불러야 한다. */
export async function waitForAgent(
  conn: OrcaConnection,
  a: { requestId: string; timeoutMs: number },
): Promise<WaitResult> {
  const method = 'agent.wait'
  const params = { requestId: a.requestId, timeoutMs: a.timeoutMs }
  const response = await callOrcaRaw(conn, method, params, { timeoutMs: a.timeoutMs + 15_000, capabilities })
  const r = expectShape(method, resultOf(method, response), WaitShape)
  switch (r.status) {
    case 'done':
      return { status: r.status, outcome: r.outcome, shared: r.turn === 'shared' }
    case 'timed_out':
      return {
        status: r.status,
        stage: r.stage,
        ...(r.blockedOn ? { blockedOn: r.blockedOn } : {}),
        ...(r.orcaSessionId ? { sessionId: r.orcaSessionId } : {}),
      }
    case 'refused':
      return { status: r.status, reason: r.message ? `${r.reason}: ${r.message}` : r.reason }
    default:
      return { status: r.status, reason: r.reason }
  }
}

/** 최근 대화를 오래된 것부터 읽는다. */
export async function readAgent(
  conn: OrcaConnection,
  a: { id: string; limit: number; terminalOnly?: boolean },
): Promise<ReadResult> {
  const method = 'agent.read'
  const response = await callOrcaRaw(conn, method, { id: a.id, limit: a.limit }, { capabilities })
  const raw = resultOf(method, response)
  if (a.terminalOnly)
    expectShape(
      method,
      raw,
      z.object({ kind: z.literal('terminal'), source: z.literal('transcript'), orcaSessionId: z.literal(a.id) }),
    )
  const r = expectShape(method, raw, ReadShape)
  return {
    kind: r.kind,
    limited: r.limited,
    entries: r.entries.flatMap((e): ReadEntry[] => {
      const cut = e.shortened === true
      switch (e.kind) {
        case 'message': {
          const tools = (e.tools ?? []).map((t) => ({
            kind: 'tool' as const,
            name: t.name,
            state: t.state ?? null,
            shortened: false,
          }))
          // 도구만 부른 글은 빈 글 대신 도구만 낸다.
          if (!e.text && tools.length) return tools
          return [{ kind: e.kind, role: e.role, text: e.text, shortened: cut }, ...tools]
        }
        case 'tool':
          return [{ kind: e.kind, name: e.name, state: e.state ?? null, shortened: cut }]
        case 'error':
          return [{ kind: e.kind, text: e.text, shortened: cut }]
        default:
          return [{ kind: e.kind, text: e.text, pending: e.pending, shortened: cut }]
      }
    }),
  }
}
