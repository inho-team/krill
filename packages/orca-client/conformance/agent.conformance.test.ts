import type { AgentItem } from '@pitter/protocol'
import { afterAll, beforeAll, expect, test } from 'vitest'
import {
  agentModelCatalog,
  agentOptions,
  callOrca,
  ClearBlocked,
  clearAgentSession,
  closeAgentSession,
  createAgentSession,
  listAgents,
  openAgentStream,
  OrcaStatusShape,
  respondApproval,
  sendAgentMessage,
  stopAgent,
  type OrcaConnection,
  type TerminalEnd,
} from '../src/index.js'
import { loadDevHost, prepareDevHome } from './dev-hosts.js'
import { destroyScratchWorktrees, prepareScratchWorktree } from './scratch.js'

// Checks creating a session, sending again, stopping, approvals and the model list with a real orca agent (Claude Code).
// Uses the user's account tokens, so only prompts with short answers are used. Every session created is closed at the end.

const hostName = process.env.PITTER_CONFORMANCE_HOST
if (!hostName) throw new Error('Set the device name with PITTER_CONFORMANCE_HOST (for example macbook).')

// Which agents are logged in depends on the device (the Windows host is not logged in to Claude). Default is claude.
const AGENT = process.env.PITTER_CONFORMANCE_AGENT ?? 'claude'
let conn: OrcaConnection
let worktreeId: string
let caps: readonly string[] = []
const sessions: string[] = []

beforeAll(async () => {
  prepareDevHome()
  conn = loadDevHost(hostName)
  worktreeId = (await prepareScratchWorktree(conn)).id
  caps = (await callOrca(conn, 'status.get', undefined, OrcaStatusShape)).capabilities ?? []
})

afterAll(async () => {
  for (const id of sessions) await closeAgentSession(conn, id).catch(() => undefined)
  if (conn) await destroyScratchWorktrees(conn)
})

/** Opens a session subscription and collects items, keeping the highest revision per itemId. */
async function watch(sessionId: string) {
  const items = new Map<string, AgentItem>()
  let fence = 0
  let working = false
  let turnId: string | undefined
  let ended: TerminalEnd | undefined
  const waiters: (() => void)[] = []
  const poke = () => waiters.splice(0).forEach((w) => w())
  const put = (list: AgentItem[]) => {
    for (const i of list) if ((items.get(i.id)?.revision ?? -1) <= i.revision) items.set(i.id, i)
  }
  const stream = await openAgentStream(conn, sessionId, {
    onPage: (p) => {
      items.clear()
      put(p.items)
      fence = Math.max(fence, p.fence)
      working = p.working
      turnId = p.turnId ?? turnId
      poke()
    },
    onBatch: (b) => {
      put(b.items)
      for (const id of b.removed) items.delete(id)
      if (b.fence !== undefined) fence = Math.max(fence, b.fence)
      if (b.working !== undefined) working = b.working
      turnId = b.turnId ?? turnId
      poke()
    },
    onEnd: (e) => ((ended = e), poke()),
  })
  const list = () => [...items.values()]
  const until = (ok: () => boolean, what: string, ms = 120_000) =>
    new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () =>
          reject(
            new Error(
              `${what}: did not arrive within ${ms}ms. Items: ${JSON.stringify(list().map((i) => [i.kind, i.label ?? '', (i.text ?? i.tool?.name ?? '').slice(0, 80)]))}`,
            ),
          ),
        ms,
      )
      const check = () => {
        let done: boolean
        try {
          done = ok()
        } catch (e) {
          clearTimeout(timer)
          reject(e as Error)
          return
        }
        if (done) {
          clearTimeout(timer)
          resolve()
        } else if (ended) {
          clearTimeout(timer)
          reject(new Error(`${what}: the subscription ended ${JSON.stringify(ended)}`))
        } else waiters.push(check)
      }
      check()
    })
  return {
    list,
    until,
    fence: () => fence,
    working: () => working,
    turnId: () => turnId,
    close: () => stream.close(),
  }
}

const answered = (list: AgentItem[], word: string) => {
  // If the agent cannot be used (not logged in and so on), orca sends a status line. Ends with that message instead of waiting.
  const blocked = list.find((i) => i.kind === 'status' && /sign|log ?in|auth|not installed/i.test(i.text ?? ''))
  if (blocked) throw new Error(`The agent cannot be used: ${blocked.text}`)
  return list.some((i) => i.kind === 'assistant' && (i.text ?? '').toUpperCase().includes(word))
}

test('agentSession.agents includes the test agent', async () => {
  expect(await listAgents(conn)).toContain(AGENT)
})

test('creates a session with a first message, gets an answer and sends again', { timeout: 300_000 }, async () => {
  const { sessionId, fence } = await createAgentSession(conn, {
    worktreeId,
    agent: AGENT,
    text: 'Reply with exactly the word: PONG',
  })
  sessions.push(sessionId)
  expect(fence).toBeGreaterThanOrEqual(0)
  const w = await watch(sessionId)
  try {
    await w.until(() => answered(w.list(), 'PONG'), 'first answer')
    expect(w.list().some((i) => i.kind === 'user')).toBe(true)
    await w.until(() => !w.working(), 'end of the first turn')
    await sendAgentMessage(conn, sessionId, w.fence(), 'Reply with exactly the word: PING')
    await w.until(() => answered(w.list(), 'PING'), 'answer to the second message')
    const opts = await agentOptions(conn, sessionId)
    expect(opts.models.length).toBeGreaterThan(0)
    expect(opts.models[0]).toMatchObject({ id: expect.any(String), label: expect.any(String) })
  } finally {
    w.close()
  }
})

test('continues the same session after clearing, refuses to clear while working', { timeout: 120_000 }, async () => {
  const { sessionId, fence } = await createAgentSession(conn, {
    worktreeId,
    agent: AGENT,
    text: 'The code word is MANGO. Reply with exactly the word: PONG',
  })
  sessions.push(sessionId)
  const w = await watch(sessionId)
  try {
    await expect(clearAgentSession(conn, sessionId, fence)).rejects.toBeInstanceOf(ClearBlocked)
    await w.until(() => answered(w.list(), 'PONG') && !w.working(), 'first answer', 60_000)
    const cleared = await clearAgentSession(conn, sessionId, w.fence())
    expect(w.working()).toBe(false)
    await sendAgentMessage(conn, sessionId, cleared.fence, 'What is the code word? If you do not know, reply: UNKNOWN')
    await w.until(() => answered(w.list(), 'UNKNOWN') && !w.working(), 'answer after clearing', 60_000)
  } finally {
    w.close()
  }
})

test('stops a running turn', async () => {
  const { sessionId } = await createAgentSession(conn, {
    worktreeId,
    agent: AGENT,
    text: 'Count slowly from 1 to 200, one number per line, and do not use any tools.',
  })
  sessions.push(sessionId)
  const w = await watch(sessionId)
  try {
    await w.until(() => w.working(), 'work started')
    await stopAgent(conn, sessionId, w.fence(), {
      ...(w.turnId() ? { turnId: w.turnId()! } : {}),
      conversationStop: caps.includes('agent-session.conversation-stop.v1'),
    })
    await w.until(() => !w.working(), 'work ended after stopping', 60_000)
  } finally {
    w.close()
  }
})

test('a tool approval card closes when it is rejected', { timeout: 300_000 }, async () => {
  const { sessionId } = await createAgentSession(conn, {
    worktreeId,
    agent: AGENT,
    text: 'Use the Bash tool to run exactly: echo krill-approval. Do nothing else.',
  })
  sessions.push(sessionId)
  const w = await watch(sessionId)
  try {
    const pending = () => w.list().find((i) => i.kind === 'approval' && i.approval?.state === 'pending')
    await w.until(
      () =>
        answered(w.list(), '\u0000') ||
        pending() !== undefined ||
        (!w.working() && w.list().some((i) => i.kind === 'tool')),
      'approval or tool run',
    )
    const card = pending()
    if (!card) {
      // The permission settings on this device allow Bash without asking. Records that the approval path was not checked.
      console.warn(
        `[${hostName}] The tool ran without an approval card (permission settings). Approval path not checked.`,
      )
      return
    }
    const deny = card.approval!.options.find((o) => o.intent.startsWith('reject')) ?? card.approval!.options.at(-1)!
    await respondApproval(conn, sessionId, w.fence(), { itemId: card.id, revision: card.revision, optionId: deny.id })
    await w.until(
      () => w.list().find((i) => i.id === card.id)?.approval?.state === 'resolved',
      'approval card closed',
      60_000,
    )
  } finally {
    w.close()
  }
})

test('reads the model list before a new session (empty if unknown)', async () => {
  const models = await agentModelCatalog(conn, AGENT, worktreeId)
  expect(Array.isArray(models)).toBe(true)
})
