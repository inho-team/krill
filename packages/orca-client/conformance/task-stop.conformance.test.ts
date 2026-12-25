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

// pitter task stop·close·retry가 기대는 전제: 구독 없는 정지, 멈춘 뒤 이어 보내기, 닫은 채팅, 강도.
const hostName = process.env.PITTER_CONFORMANCE_HOST
if (!hostName) throw new Error('PITTER_CONFORMANCE_HOST로 기기 이름을 정한다(예: macbook).')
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
  note('대화 정지 지원', caps.includes('agent-session.conversation-stop.v1'))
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
  throw new Error(`${ms}ms 안에 ${want}가 되지 않았다. 지금: ${await statusOf(sessionId)}`)
}

/** 작업 경로와 같이 fence를 모르는 채로, 대상 차례 없이 멈춘다. */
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

test('구독 없이 보낸 정지가 차례를 멈추고, 이어 보낸 글이 실행된다', { timeout: 300_000 }, async () => {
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
  note('정지 뒤 쉬기까지(ms)', await until(sessionId, 'idle', 60_000))
  const turn = await waitForAgent(conn, { requestId: first, timeoutMs: 20_000 })
  note('멈춘 차례의 agent.wait', turn)
  expect(turn.status).toBe('done')

  // 쉬는 채팅에 다시 보내도 오류가 없어야 한다.
  const again = await stop(sessionId).then(
    () => 'ok',
    (e: { code?: string; message?: string }) => e.code ?? e.message,
  )
  note('쉬는 채팅에 정지', again)

  const next = randomUUID()
  const receipt = await sendToAgent(conn, {
    id: sessionId,
    requestId: next,
    text: 'Do not use any tools. Reply with only the word: RESUMED',
  })
  note('멈춘 뒤 보낸 글의 전달', receipt.delivery)
  let after = await waitForAgent(conn, { requestId: next, timeoutMs: 50_000 })
  for (let i = 0; i < 3 && after.status === 'timed_out'; i++)
    after = await waitForAgent(conn, { requestId: next, timeoutMs: 50_000 })
  note('멈춘 뒤 보낸 글의 agent.wait', after)
  expect(after).toMatchObject({ status: 'done', outcome: 'success' })
  expect(await lastAnswer(sessionId)).toContain('RESUMED')
})

test('대기 중인 글이 있을 때 멈추면 그 글은 실행되지 않고, 새 글은 실행된다', { timeout: 300_000 }, async () => {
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
  note('일하는 중에 보낸 글의 전달', held.delivery)
  await sleep(3000)
  note('멈추기 전 상태', await statusOf(sessionId))
  await stop(sessionId)
  // 멈춘 뒤의 상태를 20초 동안 적는다. 대기하던 글이 바로 실행되는지 본다.
  const seen: string[] = []
  for (let i = 0; i < 40; i++) {
    const now = (await statusOf(sessionId)) ?? '없음'
    if (seen.at(-1) !== now) seen.push(now)
    await sleep(500)
  }
  note('멈춘 뒤 20초 동안의 상태', seen)
  const shown = (await raw(conn, 'agent.show', { id: sessionId }).catch((e: Error) => e.message)) as {
    places?: unknown[]
  }
  note('멈춘 뒤 agent.show', shown)
  note('멈춘 뒤 대기하던 글의 agent.wait', await waitForAgent(conn, { requestId: queued, timeoutMs: 3000 }))
  note('멈추고 8초 뒤 상태', await statusOf(sessionId))

  const next = randomUUID()
  const receipt = await sendToAgent(conn, {
    id: sessionId,
    requestId: next,
    text: 'Do not use any tools. Reply with only the word: FRESH-TWO',
  })
  note('대기 글이 남은 채 보낸 새 글의 전달', receipt.delivery)
  let after = await waitForAgent(conn, { requestId: next, timeoutMs: 50_000 })
  note('새 글의 agent.wait', after)
  if (after.status === 'timed_out') after = await waitForAgent(conn, { requestId: next, timeoutMs: 50_000 })
  note('대기하던 글의 agent.wait(새 글 뒤)', await waitForAgent(conn, { requestId: queued, timeoutMs: 3000 }))
  note('마지막 답', (await lastAnswer(sessionId)).slice(0, 80))
})

test('일을 시작하자마자 멈춘 채팅은 쉬거나 목록에서 빠진다', { timeout: 300_000 }, async () => {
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
    const now = (await statusOf(sessionId)) ?? '없음'
    if (seen.at(-1) !== now) seen.push(now)
    await sleep(500)
  }
  note('바로 멈춘 뒤 10초 동안의 상태', seen)
  const places = await agentPlaces(conn, sessionId)
  note('바로 멈춘 뒤 열린 곳의 수', places)
  // 쉬는 것으로 보이거나, 열린 곳이 없어야 한다. 그 밖의 모습이면 멈춤을 확인할 방법을 다시 정한다.
  expect(seen.at(-1) === 'idle' || (seen.at(-1) === '없음' && places === 0)).toBe(true)
  note('바로 멈춘 차례의 agent.wait', await waitForAgent(conn, { requestId, timeoutMs: 10_000 }))
  const next = randomUUID()
  await sendToAgent(conn, { id: sessionId, requestId: next, text: 'Do not use any tools. Reply with only: BACK' })
  let after = await waitForAgent(conn, { requestId: next, timeoutMs: 50_000 })
  if (after.status === 'timed_out') after = await waitForAgent(conn, { requestId: next, timeoutMs: 50_000 })
  expect(after).toMatchObject({ status: 'done', outcome: 'success' })
  expect(await statusOf(sessionId)).toBe('idle')
})

test('사람을 기다리는 채팅을 멈춘다', { timeout: 300_000 }, async () => {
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
    // 묻지 않고 답했다. 이 갈래는 확인하지 못했다고 남긴다.
    console.warn(`[${hostName} ${AGENT}] 기다리는 상태가 되지 않았다. 지금: ${await statusOf(sessionId)}`)
    return
  }
  note('기다릴 때 agent.wait', await waitForAgent(conn, { requestId, timeoutMs: 3000 }))
  await stop(sessionId)
  const rested = await until(sessionId, 'idle', 30_000).catch(() => undefined)
  note('기다리는 채팅에 정지 뒤 쉬기까지(ms)', rested ?? `쉬지 않음(${await statusOf(sessionId)})`)
  note('기다리다 멈춘 차례의 agent.wait', await waitForAgent(conn, { requestId, timeoutMs: 5000 }))
  // Codex는 기다리는 동안 정지를 받지 않는다(맥북, 2026-12-25). task stop은 쉬는 것을 확인하지 못했다고 답한다.
  if (AGENT === 'claude') expect(rested).toBeDefined()
})

test('닫은 채팅에 보낸 글의 결과', { timeout: 120_000 }, async () => {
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
  note('닫은 채팅에 agent.send', sent)
  await sleep(3000)
  note('보낸 뒤 목록의 상태', (await statusOf(sessionId)) ?? '없음')
  // 이미 닫힌 채팅을 또 닫아도 오류가 없어야 close 명령을 다시 부를 수 있다.
  const twice = await closeAgentSession(conn, sessionId).then(
    () => 'ok',
    (e: { code?: string; message?: string }) => e.code ?? e.message,
  )
  note('닫힌 채팅을 다시 닫기', twice)
})

test('강도를 준 채팅이 그 값으로 시작하고, 모르는 값은 오류 없이 지나간다', { timeout: 120_000 }, async () => {
  note('새 채팅 전의 모델 목록 수', (await agentModelCatalog(conn, AGENT, worktreeId)).length)
  // 새 채팅 전의 목록은 비어 있을 수 있다. 열린 채팅의 선택지에는 모델과 강도가 있다.
  const { models } = await agentOptions(conn, await open())
  const model = models.find((m) => m.efforts.length > 1)
  if (!model) {
    console.warn(`[${hostName} ${AGENT}] 강도를 고를 수 있는 모델이 없다.`)
    return
  }
  note('고른 모델과 강도', [model.id, model.efforts.map((e) => e.value)])
  const effort = model.efforts.find((e) => e.value !== model.defaultEffort)!.value
  const sessionId = await open({ model: model.id, effort })
  expect((await agentOptions(conn, sessionId)).current).toMatchObject({ model: model.id, effort })

  // orca는 모르는 값을 거절하지 않는다. 버리는 기기와 그대로 두는 기기가 있어 Pitter가 선택지와 견줘야 한다.
  const bad = await open({ model: model.id, effort: 'krill-no-such-effort' })
  const after = await agentOptions(conn, bad)
  note('모르는 강도로 만든 채팅의 값', after.current)
  expect(after.models.find((m) => m.id === model.id)?.efforts.map((e) => e.value)).not.toContain('krill-no-such-effort')
})
