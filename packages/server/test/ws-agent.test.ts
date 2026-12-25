import { SendOutcomeUnknown } from '@pitter/orca-client'
import { withoutCalls, type ServerMessage, type TeamsSnapshot } from '@pitter/protocol'
import { afterEach, expect, test } from 'vitest'
import WebSocket from 'ws'
import { startTestServer, TOKEN } from './helpers.js'

let close: (() => Promise<void>) | undefined
afterEach(async () => {
  await close?.()
  close = undefined
})

async function open() {
  const t = await startTestServer()
  close = t.server.close
  const res = await fetch(`${t.server.url}/api/v1/hosts`, {
    method: 'POST',
    headers: { ...t.auth, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'mini', pairingCode: 'orca://pair?x' }),
  })
  const hostId = ((await res.json()) as { id: string }).id
  const ws = new WebSocket(`${t.server.url.replace('http', 'ws')}/api/v1/ws?token=${TOKEN}`, {
    headers: { origin: t.server.url },
  })
  const got: ServerMessage[] = []
  ws.on('message', (m) => got.push(JSON.parse(String(m)) as ServerMessage))
  await new Promise((r) => ws.once('open', r))
  const until = async (pred: (m: ServerMessage) => boolean) => {
    for (let i = 0; i < 100; i++) {
      const m = got.find(pred)
      if (m) return m
      await new Promise((r) => setTimeout(r, 10))
    }
    throw new Error(`메시지가 오지 않았다: ${JSON.stringify(got.map((m) => m.type))}`)
  }
  return { ...t, ws, got, until, hostId, send: (m: object) => ws.send(JSON.stringify({ v: 1, ...m })) }
}

test('agent.create replies created', async () => {
  const t = await open()
  t.send({ type: 'agent.create', reqId: 'r1', hostId: t.hostId, worktreeId: 'wt-1', agent: 'claude', text: 'hi' })
  expect(await t.until((m) => m.type === 'agent.created')).toEqual({
    v: 1,
    type: 'agent.created',
    reqId: 'r1',
    hostId: t.hostId,
    sessionId: 'sess-new',
  })
  expect(t.fake.agentCalls.find((c) => c.method === 'create')?.args).toEqual([
    { worktreeId: 'wt-1', agent: 'claude', text: 'hi' },
  ])
  t.ws.close()
})

test('agents.changed reaches new screen with available agents', async () => {
  const t = await open()
  await t.until(() => t.fake.statusSubs.length > 0)
  t.fake.statusSubs[0]!.sink.onSnapshot([
    {
      hostId: t.hostId,
      sessionId: 's1',
      worktreeId: 'wt-1',
      agent: 'claude',
      status: 'attention',
      title: 'x',
      updatedAt: 1,
    },
  ])
  const m = await t.until((x) => x.type === 'agents.changed' && x.sessions.length === 1)
  expect(m).toMatchObject({ hostId: t.hostId, available: ['claude', 'codex', 'pi'] })
  t.ws.close()
})

test('agent.approve and stop reach orca with relay fence', async () => {
  const t = await open()
  t.send({ type: 'agent.attach', reqId: 'r2', hostId: t.hostId, sessionId: 's1' })
  await t.until(() => t.fake.agentStreams.length > 0)
  t.fake.agentStreams[0]!.sink.onPage({ items: [], fence: 7, working: true, turnId: 't1' })
  await t.until((m) => m.type === 'agent.snapshot')
  t.send({
    type: 'agent.approve',
    reqId: 'approval-1',
    hostId: t.hostId,
    sessionId: 's1',
    itemId: 'i',
    revision: 2,
    optionId: 'deny',
  })
  t.send({ type: 'agent.stop', hostId: t.hostId, sessionId: 's1' })
  await t.until(() => t.fake.agentCalls.some((c) => c.method === 'stop'))
  await t.until((m) => m.type === 'agent.done' && m.reqId === 'approval-1')
  expect(t.fake.agentCalls.find((c) => c.method === 'approve')?.args).toEqual([
    's1',
    7,
    { itemId: 'i', revision: 2, optionId: 'deny' },
  ])
  expect(t.fake.agentCalls.find((c) => c.method === 'stop')?.args).toEqual([
    's1',
    7,
    { turnId: 't1', conversationStop: false },
  ])
  t.ws.close()
})

const answer = { itemId: 'i', revision: 2, answers: [{ questionId: 'q1', optionIds: ['a'] }] }
test('agent.answer는 relay의 fence와 기기 기능으로 답하고, 받으면 agent.done이다', async () => {
  const t = await open()
  t.send({ type: 'agent.attach', reqId: 'r2', hostId: t.hostId, sessionId: 's1' })
  await t.until(() => t.fake.agentStreams.length > 0)
  t.fake.agentStreams[0]!.sink.onPage({ items: [], fence: 7, working: true })
  await t.until((m) => m.type === 'agent.snapshot')
  t.send({ type: 'agent.answer', reqId: 'r4', hostId: t.hostId, sessionId: 's1', ...answer })
  expect(await t.until((m) => m.type === 'agent.done')).toMatchObject({ reqId: 'r4' })
  expect(t.fake.agentCalls.find((c) => c.method === 'answer')?.args).toEqual(['s1', 7, answer, { structured: false }])
  t.ws.close()
})

test('답이 닿았는지 모르면 outcome_unknown으로 알리고 다시 보내지 않는다', async () => {
  const t = await open()
  let calls = 0
  t.fake.deps.respondQuestion = async () => {
    calls++
    throw new SendOutcomeUnknown('agentSession.respondToQuestion', new Error('closed'))
  }
  t.send({ type: 'agent.answer', reqId: 'r5', hostId: t.hostId, sessionId: 's1', ...answer })
  expect(await t.until((m) => m.type === 'error')).toMatchObject({ reqId: 'r5', code: 'outcome_unknown' })
  expect(calls).toBe(1)
  t.ws.close()
})

test('agent.terminal opens a resume terminal in the session worktree', async () => {
  const t = await open()
  await t.until(() => t.fake.statusSubs.length > 0)
  t.fake.statusSubs[0]!.sink.onSnapshot([
    {
      hostId: t.hostId,
      sessionId: 's1',
      worktreeId: 'wt-1',
      agent: 'claude',
      status: 'idle',
      title: 'x',
      updatedAt: 1,
    },
  ])
  t.send({ type: 'agent.terminal', reqId: 'r3', hostId: t.hostId, sessionId: 's1' })
  expect(await t.until((m) => m.type === 'agent.terminalOpened')).toMatchObject({ reqId: 'r3', terminalId: 'term-new' })
  expect(t.fake.agentCalls.find((c) => c.method === 'createTerminal')?.args).toEqual([
    'wt-1',
    'claude',
    'claude --resume prov-1',
  ])
  t.ws.close()
})

test('보낸 알림은 화면에도 alert로 간다(원격 데스크톱 OS 알림)', async () => {
  const t = await open()
  await t.until(() => t.fake.statusSubs.length > 0)
  const s = (status: 'working' | 'attention') => ({
    hostId: t.hostId,
    sessionId: 's1',
    worktreeId: 'wt-1',
    agent: 'claude',
    status,
    title: 'Fix login',
    updatedAt: 1,
  })
  const sink = t.fake.statusSubs[0]!.sink
  sink.onSnapshot([s('working')])
  sink.onStatus(s('attention'))
  expect(await t.until((m) => m.type === 'alert')).toEqual({
    v: 1,
    type: 'alert',
    alert: {
      kind: 'needsYou',
      name: 'Fix login',
      session: { hostId: t.hostId, sessionId: 's1' },
      tag: `session-${t.hostId}-s1`,
    },
  })
  t.ws.close()
})

test('비서 세션은 로컬 전용 공간에 하나만 만들며 일반 닫기로 종료할 수 없다', async () => {
  const t = await open()
  t.send({ type: 'agent.assistant', reqId: 'bad', hostId: t.hostId, text: 'hi' })
  await t.until((m) => m.type === 'error' && m.reqId === 'bad')
  expect(t.fake.agentCalls.some((c) => c.method === 'create')).toBe(false)
  const res = await fetch(t.server.url + '/api/v1/hosts/local', {
    method: 'POST',
    headers: { ...t.auth, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'local' }),
  })
  const hostId = ((await res.json()) as { id: string }).id
  const msg = { type: 'agent.assistant', hostId, text: '상태를 알려줘' }
  t.send({ ...msg, reqId: 'one' })
  t.send({ ...msg, reqId: 'two' })
  await t.until((m) => m.type === 'agent.created')
  await t.until((m) => m.type === 'error' && m.reqId === 'two')
  const created = t.fake.agentCalls.filter((c) => c.method === 'create')
  expect(created).toHaveLength(1)
  expect(created[0]?.args[0]).toMatchObject({
    worktreeId: 'private',
    agent: 'codex',
    text: expect.stringContaining('pitter-agents'),
  })
  const snapshot = await t.until((m) => m.type === 'teams.changed' && !!m.assistant)
  expect(snapshot).toMatchObject({ assistant: { hostId, sessionId: 'sess-new', worktreeId: 'private' } })
  t.send({ type: 'agent.close', hostId, sessionId: 'sess-new' })
  await t.until((m) => m.type === 'error' && m.message.includes('비서'))
  expect(t.fake.agentCalls.some((c) => c.method === 'close')).toBe(false)
  t.ws.close()
})

test('asks.watch는 채팅에 붙지 않아도 기다리는 승인을 주고, 그 승인에 답하면 agent.done이다', async () => {
  const t = await open()
  t.send({ type: 'asks.watch', on: true })
  await t.until((m) => m.type === 'asks.changed')
  await t.until(() => t.fake.statusSubs.length > 0)
  const s = { hostId: t.hostId, sessionId: 's1', worktreeId: 'wt-1', agent: 'claude', title: 'x', updatedAt: 1 }
  t.fake.statusSubs[0]!.sink.onSnapshot([{ ...s, status: 'attention' }])
  await t.until(() => t.fake.agentStreams.length > 0)
  const options = [{ id: 'ok', label: '허용', intent: 'allow' }]
  t.fake.agentStreams[0]!.sink.onPage({
    items: [{ id: 'i', revision: 2, kind: 'approval', approval: { title: 'push', options, state: 'pending' } }],
    fence: 5,
    working: true,
  })
  const m = await t.until((x) => x.type === 'asks.changed' && x.asks.length === 1)
  expect(m).toMatchObject({ asks: [{ hostId: t.hostId, sessionId: 's1', item: { id: 'i', revision: 2 } }] })
  expect(t.got.some((x) => x.type === 'agent.snapshot')).toBe(false)
  const reply = { hostId: t.hostId, sessionId: 's1', itemId: 'i', revision: 2, optionId: 'ok' }
  t.send({ type: 'agent.approve', reqId: 'a1', ...reply })
  await t.until((x) => x.type === 'agent.done' && x.reqId === 'a1')
  expect(t.fake.agentCalls.find((c) => c.method === 'approve')?.args[1]).toBe(5)
  t.ws.close()
  for (let i = 0; i < 100 && !t.fake.agentStreams[0]!.closed; i++) await new Promise((r) => setTimeout(r, 10))
  expect(t.fake.agentStreams[0]!.closed).toBe(true)
})

test('터미널 작업 넘기기는 사용 가능한 에이전트만 새 터미널로 연다', async () => {
  const t = await open()
  try {
    await t.until((m) => m.type === 'agents.changed' && m.available.includes('claude'))
    const req = {
      type: 'agent.launchTerminal',
      hostId: t.hostId,
      worktreeId: 'wt-1',
      text: '내용',
      model: 'opus',
      effort: 'high',
    }
    t.send({ ...req, reqId: 'missing', agent: 'gemini' })
    await t.until((m) => m.type === 'error' && m.reqId === 'missing')
    t.send({ ...req, reqId: 'ok', agent: 'claude' })
    expect(await t.until((m) => m.type === 'agent.terminalLaunched')).toMatchObject({
      reqId: 'ok',
      terminalId: 'new-agent-term',
      delivered: true,
    })
    expect(t.fake.agentCalls.filter((c) => c.method === 'launchTerminalAgent')).toMatchObject([
      { args: [[], { ...req, agent: 'claude' }] },
    ])
    expect(t.fake.sent).toEqual([])
  } finally {
    t.ws.close()
  }
})

test('@로 부른 팀원의 정보를 보내는 글에 붙이고, 화면에 보일 글은 그대로 둔다', async () => {
  const t = await open()
  const made = await fetch(`${t.server.url}/api/v1/members`, {
    method: 'POST',
    headers: { ...t.auth, 'content-type': 'application/json' },
    body: JSON.stringify({ name: '민수', engine: 'codex' }),
  })
  const { members } = (await made.json()) as TeamsSnapshot
  t.send({
    type: 'agent.create',
    reqId: 'r1',
    hostId: t.hostId,
    worktreeId: 'wt-1',
    agent: 'claude',
    text: '@민수 확인',
  })
  await t.until((m) => m.type === 'agent.created')
  const [sent] = t.fake.agentCalls.find((c) => c.method === 'create')!.args as [{ text: string }]
  expect(withoutCalls(sent.text)).toBe('@민수 확인')
  expect(sent.text).toContain(`"id":"${members[0]!.id}"`)
  expect(sent.text).toContain(`"worktree":{"host":"${t.hostId}","id":"wt-1"}`)
  t.ws.close()
})
