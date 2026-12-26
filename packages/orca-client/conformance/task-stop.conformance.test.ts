import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, test } from 'vitest'
import {
  agentModelCatalog,
  agentPlaces,
  agentOptions,
  callOrca,
  closeAgentSession,
  createEmptyAgentSession,
  listOpenAgents,
  OrcaStatusShape,
  readAgent,
  sendToAgent,
  stopAgent,
  waitForAgent,
  type OrcaConnection,
} from '../src/index.js'
import { loadDevHost, prepareDevHome } from './dev-hosts.js'
import { raw } from './raw.js'
import { destroyScratchWorktrees, prepareScratchWorktree } from './scratch.js'

// Assumptions pitter task stop, close and retry rely on: stopping without a subscription, sending after a stop, closed chats, effort.
const hostName = process.env.PITTER_CONFORMANCE_HOST
if (!hostName) throw new Error('Set the device name with PITTER_CONFORMANCE_HOST (for example macbook).')
const AGENT = process.env.PITTER_CONFORMANCE_AGENT ?? 'claude'

let conn: OrcaConnection
let worktreeId: string
let caps: readonly string[] = []
const sessions: string[] = []
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const note = (what: string, value: unknown) => console.log(`[${hostName} ${AGENT}] ${what}: ${JSON.stringify(value)}`)

beforeAll(async () => {
  prepareDevHome()
  conn = loadDevHost(hostName)
  worktreeId = (await prepareScratchWorktree(conn)).id
  caps = (await callOrca(conn, 'status.get', undefined, OrcaStatusShape)).capabilities ?? []
  note('supports conversation stop', caps.includes('agent-session.conversation-stop.v1'))
})

afterAll(async () => {
  for (const id of sessions) await closeAgentSession(conn, id).catch(() => undefined)
  if (conn) await destroyScratchWorktrees(conn)
})

const statusOf = async (sessionId: string) =>
  (await listOpenAgents(conn)).agents.find((a) => a.sessionId === sessionId)?.status

async function until(sessionId: string, want: string, ms: number): Promise<number> {
  const from = Date.now()
  while (Date.now() - from < ms) {
    if ((await statusOf(sessionId)) === want) return Date.now() - from
    await sleep(300)
  }
  throw new Error(`Did not become ${want} within ${ms}ms. Now: ${await statusOf(sessionId)}`)
}

/** Stops without knowing the fence and without a target turn, like the task path. */
const stop = (sessionId: string) =>
  stopAgent(conn, sessionId, 0, { conversationStop: caps.includes('agent-session.conversation-stop.v1') })

async function open(more: { permissionMode?: 'ask'; model?: string; effort?: string } = {}): Promise<string> {
  const sessionId = `krill-${randomUUID()}`
  await createEmptyAgentSession(conn, { sessionId, worktreeId, agent: AGENT, ...more })
  sessions.push(sessionId)
  return sessionId
}

const lastAnswer = async (sessionId: string) => {
  const { entries } = await readAgent(conn, { id: sessionId, limit: 30 })
  const said = entries.findLast((e) => e.kind === 'message' && e.role === 'assistant')
  return said?.kind === 'message' ? said.text : ''
}

test('a stop without a subscription stops the turn, and text sent after it runs', { timeout: 300_000 }, async () => {
  const sessionId = await open()
  const first = randomUUID()
  await sendToAgent(conn, {
    id: sessionId,
    requestId: first,
    text: 'Do not use any tools. Count slowly from 1 to 3000, one number per line.',
  })
  await until(sessionId, 'working', 60_000)
  await sleep(3000)
  await stop(sessionId)
  note('time to idle after the stop (ms)', await until(sessionId, 'idle', 60_000))
  const turn = await waitForAgent(conn, { requestId: first, timeoutMs: 20_000 })
  note('agent.wait of the stopped turn', turn)
  expect(turn.status).toBe('done')

  // Sending it again to an idle chat must not raise an error.
  const again = await stop(sessionId).then(
    () => 'ok',
    (e: { code?: string; message?: string }) => e.code ?? e.message,
  )
  note('stop on an idle chat', again)

  const next = randomUUID()
  const receipt = await sendToAgent(conn, {
    id: sessionId,
    requestId: next,
    text: 'Do not use any tools. Reply with only the word: RESUMED',
  })
  note('delivery of text sent after the stop', receipt.delivery)
  let after = await waitForAgent(conn, { requestId: next, timeoutMs: 50_000 })
  for (let i = 0; i < 3 && after.status === 'timed_out'; i++)
    after = await waitForAgent(conn, { requestId: next, timeoutMs: 50_000 })
  note('agent.wait of text sent after the stop', after)
  expect(after).toMatchObject({ status: 'done', outcome: 'success' })
  expect(await lastAnswer(sessionId)).toContain('RESUMED')
})

test('when stopped with queued text, that text does not run and new text does', { timeout: 300_000 }, async () => {
  const sessionId = await open()
  await sendToAgent(conn, {
    id: sessionId,
    requestId: randomUUID(),
    text: 'Do not use any tools. Count slowly from 1 to 3000, one number per line.',
  })
  await until(sessionId, 'working', 60_000)
  const queued = randomUUID()
  const held = await sendToAgent(conn, {
    id: sessionId,
    requestId: queued,
    text: 'Do not use any tools. Reply with only the word: QUEUED-ONE',
  })
  note('delivery of text sent while working', held.delivery)
  await sleep(3000)
  note('state before the stop', await statusOf(sessionId))
  await stop(sessionId)
  // Records the state for 20 seconds after the stop, to see whether the queued text runs right away.
  const seen: string[] = []
  for (let i = 0; i < 40; i++) {
    const now = (await statusOf(sessionId)) ?? 'none'
    if (seen.at(-1) !== now) seen.push(now)
    await sleep(500)
  }
  note('states during 20 seconds after the stop', seen)
  const shown = (await raw(conn, 'agent.show', { id: sessionId }).catch((e: Error) => e.message)) as {
    places?: unknown[]
  }
  note('agent.show after the stop', shown)
  note('agent.wait of the queued text after the stop', await waitForAgent(conn, { requestId: queued, timeoutMs: 3000 }))
  note('state 8 seconds after the stop', await statusOf(sessionId))

  const next = randomUUID()
  const receipt = await sendToAgent(conn, {
    id: sessionId,
    requestId: next,
    text: 'Do not use any tools. Reply with only the word: FRESH-TWO',
  })
  note('delivery of new text sent while queued text remained', receipt.delivery)
  let after = await waitForAgent(conn, { requestId: next, timeoutMs: 50_000 })
  note('agent.wait of the new text', after)
  if (after.status === 'timed_out') after = await waitForAgent(conn, { requestId: next, timeoutMs: 50_000 })
  note(
    'agent.wait of the queued text (after the new text)',
    await waitForAgent(conn, { requestId: queued, timeoutMs: 3000 }),
  )
  note('last answer', (await lastAnswer(sessionId)).slice(0, 80))
})

test('a chat stopped right after starting work becomes idle or leaves the list', { timeout: 300_000 }, async () => {
  const sessionId = await open()
  const requestId = randomUUID()
  await sendToAgent(conn, {
    id: sessionId,
    requestId,
    text: 'Do not use any tools. Count slowly from 1 to 3000, one number per line.',
  })
  await until(sessionId, 'working', 60_000)
  await stop(sessionId)
  const seen: string[] = []
  for (let i = 0; i < 20; i++) {
    const now = (await statusOf(sessionId)) ?? 'none'
    if (seen.at(-1) !== now) seen.push(now)
    await sleep(500)
  }
  note('states during 10 seconds after the immediate stop', seen)
  const places = await agentPlaces(conn, sessionId)
  note('number of open places after the immediate stop', places)
  // It must appear idle or be open nowhere. If it looks like anything else, decide again how to confirm the stop.
  expect(seen.at(-1) === 'idle' || (seen.at(-1) === 'none' && places === 0)).toBe(true)
  note('agent.wait of the immediately stopped turn', await waitForAgent(conn, { requestId, timeoutMs: 10_000 }))
  const next = randomUUID()
  await sendToAgent(conn, { id: sessionId, requestId: next, text: 'Do not use any tools. Reply with only: BACK' })
  let after = await waitForAgent(conn, { requestId: next, timeoutMs: 50_000 })
  if (after.status === 'timed_out') after = await waitForAgent(conn, { requestId: next, timeoutMs: 50_000 })
  expect(after).toMatchObject({ status: 'done', outcome: 'success' })
  expect(await statusOf(sessionId)).toBe('idle')
})

test('stops a chat that is waiting for a person', { timeout: 300_000 }, async () => {
  const sessionId = await open({ permissionMode: 'ask' })
  const requestId = randomUUID()
  await sendToAgent(conn, {
    id: sessionId,
    requestId,
    text:
      'Use your ask-the-user question tool to ask me exactly one single-choice question with two options labeled APPLE-17 and MANGO-23. ' +
      'After I answer, reply with only: PICKED <the label>.',
  })
  const waited = await until(sessionId, 'attention', 90_000).catch(() => undefined)
  if (waited === undefined) {
    // It answered without asking. Records that this branch was not checked.
    console.warn(`[${hostName} ${AGENT}] Did not enter the waiting state. Now: ${await statusOf(sessionId)}`)
    return
  }
  note('agent.wait while waiting', await waitForAgent(conn, { requestId, timeoutMs: 3000 }))
  await stop(sessionId)
  const rested = await until(sessionId, 'idle', 30_000).catch(() => undefined)
  note('time to idle after stopping a waiting chat (ms)', rested ?? `not idle (${await statusOf(sessionId)})`)
  note('agent.wait of the turn stopped while waiting', await waitForAgent(conn, { requestId, timeoutMs: 5000 }))
  // Codex does not accept a stop while waiting (the local Mac, 2026-12-25). task stop answers that it could not confirm the chat became idle.
  if (AGENT === 'claude') expect(rested).toBeDefined()
})

test('result of sending text to a closed chat', { timeout: 120_000 }, async () => {
  const sessionId = await open()
  await closeAgentSession(conn, sessionId)
  for (let i = 0; i < 20 && (await statusOf(sessionId)) !== undefined; i++) await sleep(500)
  expect(await statusOf(sessionId)).toBeUndefined()
  const sent = await sendToAgent(conn, { id: sessionId, requestId: randomUUID(), text: 'Reply with only: HI' }).then(
    (r) => ({ delivered: r.delivery }),
    (e: { constructor: { name: string }; code?: string; message?: string }) => ({
      error: e.constructor.name,
      code: e.code,
    }),
  )
  note('agent.send to a closed chat', sent)
  await sleep(3000)
  note('state in the list after sending', (await statusOf(sessionId)) ?? 'none')
  // Closing an already closed chat must not raise an error, so that the close command can be called again.
  const twice = await closeAgentSession(conn, sessionId).then(
    () => 'ok',
    (e: { code?: string; message?: string }) => e.code ?? e.message,
  )
  note('closing a closed chat again', twice)
})

test('a chat starts with the given effort; an unknown value passes with no error', { timeout: 120_000 }, async () => {
  note('number of models listed before a new chat', (await agentModelCatalog(conn, AGENT, worktreeId)).length)
  // The list before a new chat may be empty. The choices of an open chat include models and efforts.
  const { models } = await agentOptions(conn, await open())
  const model = models.find((m) => m.efforts.length > 1)
  if (!model) {
    console.warn(`[${hostName} ${AGENT}] No model lets you choose the effort.`)
    return
  }
  note('chosen model and efforts', [model.id, model.efforts.map((e) => e.value)])
  const effort = model.efforts.find((e) => e.value !== model.defaultEffort)!.value
  const sessionId = await open({ model: model.id, effort })
  expect((await agentOptions(conn, sessionId)).current).toMatchObject({ model: model.id, effort })

  // orca does not refuse unknown values. Some devices drop them and some keep them, so Pitter must compare with the choices.
  const bad = await open({ model: model.id, effort: 'krill-no-such-effort' })
  const after = await agentOptions(conn, bad)
  note('values of a chat created with an unknown effort', after.current)
  expect(after.models.find((m) => m.id === model.id)?.efforts.map((e) => e.value)).not.toContain('krill-no-such-effort')
})
