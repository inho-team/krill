import * as z from 'zod'
import { AGENT_CLIENT_CAPABILITIES } from './agent-session.js'
import { SendOutcomeUnknown, SendRefused, transportError } from './errors.js'
import { expectShape } from './expect-shape.js'
import type { RuntimeRpcError } from './orca-runtime.js'
import { callOrcaRaw, resultOf, type OrcaConnection } from './rpc.js'

// Exchanging messages with other agents (orca agent.send, wait, read). Sending works only for chat agents; reading works for both kinds.

/** Means that orca accepted it, not that the other side read or answered it. */
export type SendReceipt = { sessionId: string; delivery: 'queued' | 'submitted' }

export type WaitResult =
  /** shared: handled in the same turn as another message. */
  | { status: 'done'; outcome: 'success' | 'failure' | 'cancellation'; shared: boolean }
  | {
      status: 'timed_out'
      stage: 'queued' | 'submitted' | 'turn_running'
      /** Why the turn that received this text stopped. Absent for queued (orca does not tell when the earlier turn stops). */
      blockedOn?: 'question' | 'permission'
      /** The session that received the text. Same as the ID in agent.list. */
      sessionId?: string
    }
  | { status: 'unproven' | 'fenced' | 'refused'; reason: string }

/** shortened: orca shortened the text. */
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

/** Whether it was certainly refused before sending. Everything else is treated as possibly delivered. */
function notSent({ code, data }: RuntimeRpcError): boolean {
  const refusal = (data as { refusal?: { code?: unknown } } | undefined)?.refusal?.code
  return (
    code.startsWith('agent_') ||
    ['request_mismatch', 'invalid_argument', 'method_not_found'].includes(code) ||
    refusal === 'structured_agent_session_unsupported'
  )
}

/** Sends one message. Calling again with the same requestId and text does not send it twice. */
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

/** Waits for the turn that received the request to end. Must be called with the same pairing used for sending. */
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

/** Reads the recent conversation, oldest first. */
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
          // A message that only called tools yields just the tools instead of an empty text.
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
