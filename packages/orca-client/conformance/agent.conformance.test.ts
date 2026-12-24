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

// 실제 orca 에이전트(Claude Code)로 세션 생성·이어 보내기·정지·승인·모델 목록을 확인한다.
// 사용자 계정 토큰을 쓰므로 답이 짧게 끝나는 프롬프트만 쓴다. 만든 세션은 끝나면 모두 닫는다.

const hostName = process.env.PITTER_CONFORMANCE_HOST
if (!hostName) throw new Error('PITTER_CONFORMANCE_HOST로 기기 이름을 정한다(예: macbook).')

// 기기에 따라 로그인한 에이전트가 다르다(파일서버는 Claude 미로그인). 기본은 claude.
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

/** 세션 구독을 열어 항목을 itemId마다 가장 큰 revision으로 모은다. */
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
              `${what}: ${ms}ms 안에 오지 않았다. 항목: ${JSON.stringify(list().map((i) => [i.kind, i.label ?? '', (i.text ?? i.tool?.name ?? '').slice(0, 80)]))}`,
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
          reject(new Error(`${what}: 구독이 끝났다 ${JSON.stringify(ended)}`))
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
  // 에이전트가 쓸 수 없는 상태(미로그인 등)면 orca가 상태 줄을 보낸다. 기다리지 않고 그 문구로 끝낸다.
  const blocked = list.find((i) => i.kind === 'status' && /sign|log ?in|auth|not installed/i.test(i.text ?? ''))
  if (blocked) throw new Error(`에이전트를 쓸 수 없다: ${blocked.text}`)
  return list.some((i) => i.kind === 'assistant' && (i.text ?? '').toUpperCase().includes(word))
}

test('agentSession.agents에 시험 에이전트가 있다', async () => {
  expect(await listAgents(conn)).toContain(AGENT)
})

test('첫 메시지로 세션을 만들고 답을 받는다, 이어 보내기도 된다', { timeout: 300_000 }, async () => {
  const { sessionId, fence } = await createAgentSession(conn, {
    worktreeId,
    agent: AGENT,
    text: 'Reply with exactly the word: PONG',
  })
  sessions.push(sessionId)
  expect(fence).toBeGreaterThanOrEqual(0)
  const w = await watch(sessionId)
  try {
    await w.until(() => answered(w.list(), 'PONG'), '첫 답')
    expect(w.list().some((i) => i.kind === 'user')).toBe(true)
    await w.until(() => !w.working(), '첫 turn 끝')
    await sendAgentMessage(conn, sessionId, w.fence(), 'Reply with exactly the word: PING')
    await w.until(() => answered(w.list(), 'PING'), '이어 보낸 답')
    const opts = await agentOptions(conn, sessionId)
    expect(opts.models.length).toBeGreaterThan(0)
    expect(opts.models[0]).toMatchObject({ id: expect.any(String), label: expect.any(String) })
  } finally {
    w.close()
  }
})

test('대화를 비운 뒤에도 같은 세션에서 이어 간다, 일하는 중에는 거절한다', { timeout: 120_000 }, async () => {
  const { sessionId, fence } = await createAgentSession(conn, {
    worktreeId,
    agent: AGENT,
    text: 'The code word is MANGO. Reply with exactly the word: PONG',
  })
  sessions.push(sessionId)
  const w = await watch(sessionId)
  try {
    await expect(clearAgentSession(conn, sessionId, fence)).rejects.toBeInstanceOf(ClearBlocked)
    await w.until(() => answered(w.list(), 'PONG') && !w.working(), '첫 답', 60_000)
    const cleared = await clearAgentSession(conn, sessionId, w.fence())
    expect(w.working()).toBe(false)
    await sendAgentMessage(conn, sessionId, cleared.fence, 'What is the code word? If you do not know, reply: UNKNOWN')
    await w.until(() => answered(w.list(), 'UNKNOWN') && !w.working(), '비운 뒤의 답', 60_000)
  } finally {
    w.close()
  }
})

test('도는 turn을 정지한다', async () => {
  const { sessionId } = await createAgentSession(conn, {
    worktreeId,
    agent: AGENT,
    text: 'Count slowly from 1 to 200, one number per line, and do not use any tools.',
  })
  sessions.push(sessionId)
  const w = await watch(sessionId)
  try {
    await w.until(() => w.working(), '작업 시작')
    await stopAgent(conn, sessionId, w.fence(), {
      ...(w.turnId() ? { turnId: w.turnId()! } : {}),
      conversationStop: caps.includes('agent-session.conversation-stop.v1'),
    })
    await w.until(() => !w.working(), '정지 뒤 작업 끝', 60_000)
  } finally {
    w.close()
  }
})

test('도구 승인 카드가 오면 거절로 닫힌다', { timeout: 300_000 }, async () => {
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
      '승인 또는 도구 실행',
    )
    const card = pending()
    if (!card) {
      // 이 기기의 권한 설정이 Bash를 묻지 않고 허용한다. 승인 경로는 확인하지 못했다고 남긴다.
      console.warn(`[${hostName}] 승인 카드 없이 도구가 실행됐다(권한 설정). 승인 경로 미확인.`)
      return
    }
    const deny = card.approval!.options.find((o) => o.intent.startsWith('reject')) ?? card.approval!.options.at(-1)!
    await respondApproval(conn, sessionId, w.fence(), { itemId: card.id, revision: card.revision, optionId: deny.id })
    await w.until(
      () => w.list().find((i) => i.id === card.id)?.approval?.state === 'resolved',
      '승인 카드가 닫힘',
      60_000,
    )
  } finally {
    w.close()
  }
})

test('새 세션 전 모델 목록을 읽는다(모르면 빈 목록)', async () => {
  const models = await agentModelCatalog(conn, AGENT, worktreeId)
  expect(Array.isArray(models)).toBe(true)
})
