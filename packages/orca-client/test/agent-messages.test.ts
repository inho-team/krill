import { beforeEach, describe, expect, test, vi } from 'vitest'
import type { CallOptions } from '../src/rpc.js'

const calls: { method: string; params: Record<string, unknown>; opts: CallOptions }[] = []
let reply: () => unknown
vi.mock('../src/rpc.js', async (orig) => ({
  ...(await orig<typeof import('../src/rpc.js')>()),
  callOrcaRaw: async (_c: unknown, method: string, params: Record<string, unknown>, opts: CallOptions) => {
    calls.push({ method, params, opts })
    return reply()
  },
}))

const { readAgent, sendToAgent, waitForAgent } = await import('../src/agent-messages.js')
const { AGENT_CLIENT_CAPABILITIES: capabilities, createEmptyAgentSession } = await import('../src/agent-session.js')
const { OrcaRpcError, SendOutcomeUnknown, SendRefused } = await import('../src/errors.js')
const { UnexpectedOrcaResponse } = await import('../src/expect-shape.js')

const ID = '7d0e1c2a-0000-4000-8000-000000000001'
const ok = (result: unknown) => () => ({ id: 'x', ok: true, result })
const failed = (code: string) => () => ({ id: 'x', ok: false, error: { code, message: 'reason' } })
const thrown = (code: string, data?: unknown) => () => {
  throw Object.assign(new Error('ws://secret'), { code, data })
}
const accepted = (delivery: string) =>
  ok({
    status: 'accepted',
    receipt: { v: 1, kind: 'chat', orcaSessionId: 's-1', requestId: ID, delivery, chat: {} },
  })
const send = () => sendToAgent({}, { id: 's-1', text: 'hello', requestId: ID })

beforeEach(() => {
  calls.length = 0
})

describe('sending', () => {
  test.each([
    ['admitted_queued', 'queued'],
    ['admitted_submitted', 'submitted'],
  ])('%s → %s, with the request ID', async (from, to) => {
    reply = accepted(from)
    expect(await send()).toEqual({ sessionId: 's-1', delivery: to })
    expect(calls).toEqual([
      {
        method: 'agent.send',
        params: { id: 's-1', text: 'hello' },
        opts: { requestId: ID, timeoutMs: 30_000, capabilities },
      },
    ])
  })

  test('a chat refusal and a certain orca refusal are errors with that code', async () => {
    reply = ok({ status: 'refused', code: 'agent_session_closed', message: 'closed' })
    await expect(send()).rejects.toMatchObject({ name: 'SendRefused', code: 'agent_session_closed' })
    for (const code of ['agent_unknown', 'request_mismatch', 'invalid_argument', 'method_not_found']) {
      reply = failed(code)
      const e = await send().catch((x: unknown) => x)
      expect(e).toBeInstanceOf(OrcaRpcError)
      expect(e).not.toBeInstanceOf(SendRefused)
      expect(e).toMatchObject({ code })
    }
  })

  test('the refusal that chat is not supported comes before sending', async () => {
    const code = 'structured_agent_session_unsupported'
    reply = () => ({ id: 'x', ok: false, error: { code: 'runtime_error', message: code, data: { refusal: { code } } } })
    expect(await send().catch((x: unknown) => x)).toBeInstanceOf(OrcaRpcError)
  })

  test('SendOutcomeUnknown if delivery is unknown, without the address', async () => {
    for (const r of [
      failed('operation_unknown'),
      failed('runtime_error'),
      thrown('runtime_timeout'),
      thrown('remote_runtime_unavailable'),
    ]) {
      reply = r
      const e = await send().catch((x: unknown) => x)
      expect(e).toBeInstanceOf(SendOutcomeUnknown)
      expect(String(e)).not.toContain('secret')
    }
  })

  test('an unknown delivery kind fails and names the method', async () => {
    reply = accepted('later')
    await expect(send()).rejects.toThrow(UnexpectedOrcaResponse)
    await expect(send()).rejects.toThrow(/agent\.send/)
  })

  test('if time ran out before sending, it is the original error', async () => {
    reply = thrown('runtime_timeout', { requestSent: false })
    expect(await send().catch((x: unknown) => x)).not.toBeInstanceOf(SendOutcomeUnknown)
  })
})

describe('waiting', () => {
  const wait = () => waitForAgent({}, { requestId: ID, timeoutMs: 1000 })

  test.each([
    [
      { status: 'done', turn: 'shared', outcome: 'success' },
      { status: 'done', outcome: 'success', shared: true },
    ],
    [
      { status: 'done', turn: 'own', outcome: 'failure' },
      { status: 'done', outcome: 'failure', shared: false },
    ],
    [
      { status: 'timed_out', stage: 'turn_running', blockedOn: 'permission' },
      { status: 'timed_out', stage: 'turn_running', blockedOn: 'permission', sessionId: 's-1' },
    ],
    [
      { status: 'timed_out', stage: 'queued' },
      { status: 'timed_out', stage: 'queued', sessionId: 's-1' },
    ],
    [
      { status: 'unproven', reason: 'receipt_unavailable' },
      { status: 'unproven', reason: 'receipt_unavailable' },
    ],
    [
      { status: 'fenced', reason: 'x' },
      { status: 'fenced', reason: 'x' },
    ],
    [
      { status: 'refused', reason: 'send_refused', message: 'closed' },
      { status: 'refused', reason: 'send_refused: closed' },
    ],
  ])('%j', async (from, to) => {
    reply = ok({ requestId: ID, orcaSessionId: 's-1', ...from })
    expect(await wait()).toEqual(to)
    expect(calls[0]).toEqual({
      method: 'agent.wait',
      params: { requestId: ID, timeoutMs: 1000 },
      opts: { timeoutMs: 16_000, capabilities },
    })
  })

  test('an unknown state fails and names the method', async () => {
    reply = ok({ requestId: ID, status: 'sleeping' })
    await expect(wait()).rejects.toThrow(UnexpectedOrcaResponse)
    await expect(wait()).rejects.toThrow(/agent\.wait/)
  })
})

describe('reading', () => {
  const read = () => readAgent({}, { id: 's-1', limit: 5 })
  const result = (entries: unknown[]) =>
    ok({ orcaSessionId: 's-1', kind: 'terminal', agent: null, source: 'transcript', entries, limited: true })

  test('converts items, and puts tools folded into a text after that text', async () => {
    reply = result([
      { kind: 'message', role: 'user', text: 'question', shortened: true },
      { kind: 'message', role: 'assistant', text: 'answer', tools: [{ name: 'Bash', state: 'completed' }] },
      { kind: 'message', role: 'assistant', text: '', tools: [{ name: 'Read' }] },
      { kind: 'tool', name: 'Edit', state: 'running' },
      { kind: 'approval', text: 'run?', pending: true },
      { kind: 'error', text: 'disconnected' },
    ])
    expect(await read()).toEqual({
      kind: 'terminal',
      limited: true,
      entries: [
        { kind: 'message', role: 'user', text: 'question', shortened: true },
        { kind: 'message', role: 'assistant', text: 'answer', shortened: false },
        { kind: 'tool', name: 'Bash', state: 'completed', shortened: false },
        { kind: 'tool', name: 'Read', state: null, shortened: false },
        { kind: 'tool', name: 'Edit', state: 'running', shortened: false },
        { kind: 'approval', text: 'run?', pending: true, shortened: false },
        { kind: 'error', text: 'disconnected', shortened: false },
      ],
    })
    expect(calls[0]).toMatchObject({ method: 'agent.read', params: { id: 's-1', limit: 5 }, opts: { capabilities } })
  })

  test('an unknown item fails and names the method', async () => {
    reply = result([{ kind: 'video', text: 'x' }])
    await expect(read()).rejects.toThrow(/agent\.read/)
  })
})

describe('empty chat', () => {
  const create = () => createEmptyAgentSession({}, { sessionId: `krill-${ID}`, worktreeId: 'r::/p', agent: 'claude' })

  test('creates it with the given ID and no first message', async () => {
    reply = ok({ ok: true, fence: 1, value: { sessionId: `krill-${ID}` } })
    await create()
    const { method, params } = calls[0]!
    expect(method).toBe('agentSession.create')
    expect(params).toMatchObject({ envelope: { sessionId: `krill-${ID}` }, worktree: 'id:r::/p', agent: 'claude' })
    expect(params).not.toHaveProperty('firstMessage')
  })

  test('SendOutcomeUnknown if the response is lost, and the code if refused', async () => {
    reply = thrown('runtime_timeout')
    await expect(create()).rejects.toThrow(SendOutcomeUnknown)
    reply = ok({ ok: false, refusal: { code: 'agent_not_installed', message: 'x' } })
    await expect(create()).rejects.toMatchObject({ code: 'agent_not_installed' })
  })
})
