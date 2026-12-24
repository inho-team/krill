import type { AgentItem } from '@pitter/protocol'
import { afterAll, beforeAll, expect, test } from 'vitest'
import {
  callOrca,
  closeAgentSession,
  createAgentSession,
  openAgentStream,
  OrcaStatusShape,
  QuestionGone,
  respondQuestion,
  type OrcaConnection,
} from '../src/index.js'
import { loadDevHost, prepareDevHome } from './dev-hosts.js'
import { destroyScratchWorktrees, prepareScratchWorktree } from './scratch.js'

// 에이전트의 질문을 받고 답해, 그 답이 에이전트에게 전달되는지 본다. 만든 세션은 끝나면 닫는다.
const hostName = process.env.PITTER_CONFORMANCE_HOST
if (!hostName) throw new Error('PITTER_CONFORMANCE_HOST로 기기 이름을 정한다(예: macbook).')
const AGENT = process.env.PITTER_CONFORMANCE_AGENT ?? 'claude'
let conn: OrcaConnection
let worktreeId: string
let structured = false
const sessions: string[] = []

beforeAll(async () => {
  prepareDevHome()
  conn = loadDevHost(hostName)
  worktreeId = (await prepareScratchWorktree(conn)).id
  const status = await callOrca(conn, 'status.get', undefined, OrcaStatusShape)
  structured = !!status.capabilities?.includes('agent-session.question-answers.v1')
})
afterAll(async () => {
  for (const id of sessions) await closeAgentSession(conn, id).catch(() => undefined)
  if (conn) await destroyScratchWorktrees(conn)
})

async function start(text: string) {
  const { sessionId, fence } = await createAgentSession(conn, { worktreeId, agent: AGENT, text })
  sessions.push(sessionId)
  const items = new Map<string, AgentItem>()
  const at = { fence, working: true }
  const stream = await openAgentStream(conn, sessionId, {
    onPage: (p) => {
      p.items.forEach((i) => items.set(i.id, i))
      at.fence = Math.max(at.fence, p.fence)
      at.working = p.working || !p.items.some((i) => i.kind === 'assistant')
    },
    onBatch: (b) => {
      b.items.forEach((i) => items.set(i.id, i))
      if (b.working !== undefined) at.working = b.working
      if (b.fence !== undefined) at.fence = Math.max(at.fence, b.fence)
    },
    onEnd: () => undefined,
  })
  const asked = () => [...items.values()].find((i) => i.kind === 'question')
  const said = () => [...items.values()].filter((i) => i.kind === 'assistant').map((i) => i.text ?? '')
  const poll = (read: () => unknown) => expect.poll(read, { timeout: 90_000, interval: 300 })
  // 질문 대신 글로 답하고 끝나면 기다리지 않고 그 글을 보인다.
  await poll(() => !!asked() || (!at.working && said().join(' '))).not.toBe(false)
  if (!asked()) throw new Error(`질문하지 않고 답했다: ${said().join(' ').slice(0, 300)}`)
  return { sessionId, at, asked: () => asked()!, said, poll, stream }
}

test('질문 하나를 받아 고르면 에이전트가 그 답으로 이어 간다', { timeout: 200_000 }, async () => {
  const s = await start(
    'Use your ask-the-user question tool to ask me exactly one single-choice question with two options labeled APPLE-17 and MANGO-23. ' +
      'After I answer, reply with only: PICKED <the label>.',
  )
  try {
    const { id, revision, ask } = s.asked()
    const q = ask!.questions[0]!
    console.log(
      `[${hostName} ${AGENT}] 질문 ${ask!.questions.length}개, 직접 쓰기 ${!!q.free}, structured ${structured}`,
    )
    const mango = q.options.find((o) => o.label.includes('MANGO-23'))!
    const a = { itemId: id, revision, answers: [{ questionId: q.id, optionIds: [mango.id] }] }
    await respondQuestion(conn, s.sessionId, s.at.fence, a, { structured })
    await s.poll(() => s.asked().ask!.state).toBe('resolved')
    expect(s.asked().ask!.answers).toEqual([expect.objectContaining({ optionIds: [mango.id] })])
    await s.poll(() => s.said().some((t) => /PICKED.*MANGO-23/.test(t))).toBe(true)
    // 같은 답을 다시 보내면 성공이고, 늦게 온 다른 답은 받아들여지지 않는다.
    await respondQuestion(conn, s.sessionId, s.at.fence, a, { structured })
    const other = [{ questionId: q.id, optionIds: [q.options.find((o) => o !== mango)!.id] }]
    const late = respondQuestion(conn, s.sessionId, s.at.fence, { ...a, answers: other }, { structured })
    await expect(late).rejects.toBeInstanceOf(QuestionGone)
    expect(s.asked().ask!.answers).toEqual([expect.objectContaining({ optionIds: [mango.id] })])
  } finally {
    s.stream.close()
  }
})

test('여러 개를 고르는 질문과 직접 쓴 답을 함께 보낸다', { timeout: 200_000 }, async (ctx) => {
  if (!structured) return ctx.skip()
  const s = await start(
    'Use your ask-the-user question tool once to ask me two questions together. First: multi-select, "Which colors?", options RED, GREEN, BLUE. ' +
      'Second: single choice, "Which name?", options ALPHA, BETA. After I answer, reply with only: GOT <every answer, comma separated>.',
  )
  try {
    const { id, revision, ask } = s.asked()
    const [colors, name] = ask!.questions
    expect(ask!.questions).toHaveLength(2)
    console.log(`[${hostName} ${AGENT}] 여러 개 ${colors!.multi}, 직접 쓰기 ${!!name!.free}`)
    const ids = colors!.options.filter((o) => /RED|BLUE/.test(o.label)).map((o) => o.id)
    const answers = [
      { questionId: colors!.id, optionIds: colors!.multi ? ids : ids.slice(0, 1) },
      name!.free
        ? { questionId: name!.id, optionIds: [], other: '감마-9' }
        : { questionId: name!.id, optionIds: [name!.options[0]!.id] },
    ]
    await respondQuestion(conn, s.sessionId, s.at.fence, { itemId: id, revision, answers }, { structured })
    const want = name!.free ? /GOT.*감마-9/s : /GOT.*ALPHA/s
    await s.poll(() => s.said().some((t) => want.test(t) && /RED/.test(t))).toBe(true)
  } finally {
    s.stream.close()
  }
})
