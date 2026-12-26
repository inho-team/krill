import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, test } from 'vitest'
import {
  agentRoot,
  closeAgentSession,
  createEmptyAgentSession,
  listOpenAgents,
  readAgent,
  sendToAgent,
  waitForAgent,
  type OrcaConnection,
} from '../src/index.js'
import { loadDevHost, prepareDevHome } from './dev-hosts.js'
import { destroyScratchWorktrees, prepareScratchWorktree } from './scratch.js'

// Calls used by pitter session start, send, wait and read. Sends only to sessions created in the test worktree.
// Uses the user's account tokens, so only prompts with short answers are used.
const hostName = process.env.PITTER_CONFORMANCE_HOST
if (!hostName) throw new Error('Set the device name with PITTER_CONFORMANCE_HOST (for example macbook).')
const AGENT = process.env.PITTER_CONFORMANCE_AGENT ?? 'claude'

let conn: OrcaConnection
let worktreeId: string
const sessions: string[] = []

beforeAll(async () => {
  prepareDevHome()
  conn = loadDevHost(hostName)
  worktreeId = (await prepareScratchWorktree(conn)).id
})

afterAll(async () => {
  for (const id of sessions) await closeAgentSession(conn, id).catch(() => undefined)
  if (conn) await destroyScratchWorktrees(conn)
})

test('sends to an empty chat, waits, reads, and one request arrives only once', { timeout: 300_000 }, async () => {
  const requestId = randomUUID()
  const sessionId = `krill-${requestId}`
  await expect(agentRoot(conn, sessionId)).rejects.toMatchObject({ code: 'agent_unknown' })
  await createEmptyAgentSession(conn, { sessionId, worktreeId, agent: AGENT })
  sessions.push(sessionId)
  expect(await agentRoot(conn, sessionId)).toBe(sessionId)
  const msg = { id: sessionId, text: 'Reply with exactly the word: PONG', requestId }
  const first = await sendToAgent(conn, msg)
  expect(first.sessionId).toBe(sessionId)
  expect(await sendToAgent(conn, msg)).toEqual(first)
  await expect(sendToAgent(conn, { ...msg, text: 'other' })).rejects.toMatchObject({ code: 'request_mismatch' })
  expect(await waitForAgent(conn, { requestId, timeoutMs: 120_000 })).toEqual({
    status: 'done',
    outcome: 'success',
    shared: false,
  })
  const { entries } = await readAgent(conn, { id: sessionId, limit: 20 })
  expect(entries.filter((e) => e.kind === 'message' && e.role === 'user')).toHaveLength(1)
  expect(entries.some((e) => e.kind === 'message' && e.role === 'assistant' && e.text.includes('PONG'))).toBe(true)
  expect((await listOpenAgents(conn)).agents.some((a) => a.sessionId === sessionId)).toBe(true)
})

test('an unknown request ID gives receipt_unavailable', async () => {
  expect(await waitForAgent(conn, { requestId: randomUUID(), timeoutMs: 1000 })).toEqual({
    status: 'unproven',
    reason: 'receipt_unavailable',
  })
})
