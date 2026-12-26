import { resumeCommand } from '../src/app/ws.js'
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

test('fork commands reject option-shaped ids, shell syntax and unsupported engines', () => {
  expect(resumeCommand('codex', 'safe-1', true)).toBe('codex fork safe-1')
  expect(resumeCommand('grok', 'safe-2', true)).toBe('grok --resume safe-2 --fork-session')
  expect(resumeCommand('pi', 'safe-3', true)).toBeUndefined()
  for (const id of ['--last', 'a b', 'x;y', '$(x)']) expect(resumeCommand('claude', id, true)).toBeUndefined()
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
  t.send({ type: 'agent.forkTerminal', reqId: 'r4', hostId: t.hostId, sessionId: 's1' })
  expect(await t.until((m) => m.type === 'agent.terminalOpened' && m.reqId === 'r4')).toMatchObject({
    terminalId: 'term-new',
  })
  expect(t.fake.agentCalls.filter((c) => c.method === 'createTerminal').at(-1)?.args).toEqual([
    'wt-1',
    'claude',
    'claude --resume prov-1 --fork-session',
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

test('설정 저장이 열린 채팅의 추천 구독을 전환하고 추천만 든 갱신도 전달한다', async () => {
  const t = await open()
  try {
    Object.assign(t.fake.conns[0]!.state, {
      capabilities: ['agent-session.prompt-suggestions.v1', 'agent-session.subscribe-installs-host.v1'],
    })
    const save = async (nativeChatPromptSuggestions: boolean) => {
      const response = await fetch(t.server.url + '/api/v1/settings', {
        method: 'PATCH',
        headers: { ...t.auth, 'content-type': 'application/json' },
        body: JSON.stringify({ nativeChatPromptSuggestions }),
      })
      expect(response.ok).toBe(true)
    }
    await save(false)
    t.send({ type: 'agent.attach', reqId: 'r1', hostId: t.hostId, sessionId: 's1', promptSuggestions: true })
    await t.until(() => t.fake.agentStreams.length > 0)
    expect(t.fake.agentStreams[0]!.suggestions).toBe(false)
    await save(true)
    const stream = t.fake.agentStreams.at(-1)!
    expect(stream.suggestions).toBe(true)
    stream.sink.onPage({ items: [], working: false, fence: 2 })
    const promptSuggestion = { id: 'p', text: '다음 작업' }
    stream.sink.onBatch({ items: [], removed: [], promptSuggestion })
    expect(await t.until((m) => m.type === 'agent.items')).toMatchObject({ promptSuggestion })
    await save(false)
    expect(stream.closed).toBe(true)
    expect(t.fake.agentStreams.at(-1)?.suggestions).toBe(false)
  } finally {
    t.ws.close()
  }
})

test('터미널 실행 위치를 명시할 수 있는 기기에서만 설치된 에이전트를 실행한다', async () => {
  const t = await open()
  try {
    const launch = { type: 'agent.startTerminal', hostId: t.hostId, worktreeId: 'wt-1', agent: 'codex' }
    t.send({ ...launch, reqId: 'legacy' })
    await t.until((m) => m.type === 'error' && m.reqId === 'legacy')
    Object.assign(t.fake.conns[0]!.state, { capabilities: ['agent.launch.v2', 'agent.launch.surface.v1'] })
    t.send({ ...launch, agent: 'unsupported', reqId: 'missing' })
    await t.until((m) => m.type === 'error' && m.reqId === 'missing')
    t.send({ ...launch, reqId: 'run' })
    expect(await t.until((m) => m.type === 'agent.terminalOpened')).toMatchObject({
      reqId: 'run',
      terminalId: 'term-agent',
      warning: 'launch warning',
    })
    expect(t.fake.agentCalls.filter((c) => c.method === 'startTerminalAgent')).toEqual([
      { method: 'startTerminalAgent', args: ['wt-1', 'codex'] },
    ])
  } finally {
    t.ws.close()
  }
})

test('Codex에서 직접 고른 값은 허용한 뒤에만 저장하며 채팅과 설정 쓰기의 성공 여부를 구분한다', async () => {
  const t = await open()
  try {
    const create = {
      type: 'agent.create',
      hostId: t.hostId,
      worktreeId: 'wt-1',
      agent: 'codex',
      model: 'm',
      effort: 'high',
      text: 'first',
    }
    const writes = () => t.fake.agentCalls.filter((c) => c.method === 'rememberCodexPicks').map((c) => c.args)
    t.send({ ...create, reqId: 'off' })
    await t.until((m) => m.type === 'agent.created' && m.reqId === 'off')
    expect(writes()).toEqual([])
    const response = await fetch(t.server.url + '/api/v1/settings', {
      method: 'PATCH',
      headers: { ...t.auth, 'content-type': 'application/json' },
      body: JSON.stringify({ rememberCodexChatPicks: true }),
    })
    expect(response.ok).toBe(true)
    t.send({ ...create, reqId: 'on' })
    await t.until((m) => m.type === 'agent.created' && m.reqId === 'on')
    await expect.poll(writes).toEqual([['sess-new', 'm', 'high']])
    await t.until(() => t.fake.statusSubs.length > 0)
    t.fake.statusSubs[0]!.sink.onSnapshot([
      {
        hostId: t.hostId,
        sessionId: 's1',
        worktreeId: 'wt-1',
        agent: 'codex',
        status: 'idle',
        title: 'x',
        updatedAt: 1,
      },
    ])
    const set = { type: 'agent.setOption', hostId: t.hostId, sessionId: 's1' }
    t.send({ ...set, reqId: 'permission', key: 'permissionMode', value: 'ask' })
    await t.until((m) => m.type === 'agent.done' && m.reqId === 'permission')
    t.send({ ...set, reqId: 'model', key: 'model', value: 'next' })
    await t.until((m) => m.type === 'agent.done' && m.reqId === 'model')
    await expect.poll(writes).toEqual([
      ['sess-new', 'm', 'high'],
      ['s1', 'next', undefined],
    ])
    t.fake.deps.agentOptions = async () => ({ models: [], current: { model: 'next', effort: 'low' } })
    t.send({ ...set, reqId: 'level', key: 'effort', value: 'low' })
    await t.until((m) => m.type === 'agent.done' && m.reqId === 'level')
    await expect.poll(() => writes().at(-1)).toEqual(['s1', 'next', 'low'])
    t.fake.deps.rememberCodexPicks = async () => {
      throw new Error('unsupported')
    }
    t.send({ ...set, reqId: 'unsaved', key: 'model', value: 'another' })
    await t.until((m) => m.type === 'agent.done' && m.reqId === 'unsaved')
    await t.until((m) => m.type === 'error' && m.code === 'settings_write_failed')
    expect(t.fake.agentCalls.filter((c) => c.method === 'setOption' && c.args.at(-1) === 'another')).toHaveLength(1)
  } finally {
    t.ws.close()
  }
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

test('비서가 맡은 티켓과 단계는 메인 대화가 아니라 따로 연 세션에서 한다', async () => {
  const t = await open()
  const api = async <T>(method: string, path: string, body: object = {}) => {
    const r = await fetch(`${t.server.url}/api/v1/${path}`, {
      method,
      headers: { ...t.auth, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    expect(r.status).toBe(200)
    return (await r.json()) as T
  }
  const { id: hostId } = await api<{ id: string }>('POST', 'hosts/local', { name: 'local' })
  t.send({ type: 'agent.assistant', reqId: 'main', hostId, text: '안녕' })
  const main = { hostId, worktreeId: 'private', sessionId: 'sess-new' }
  await t.until((m) => m.type === 'teams.changed' && !!m.assistant)
  // 메인 세션이 살아 있어도 그 대화로 보내지 않는다.
  await t.until(() => t.fake.statusSubs.length > 1)
  for (const s of t.fake.statusSubs)
    s.sink.onSnapshot([{ ...main, agent: 'codex', status: 'idle', title: 'x', updatedAt: 1 }])
  const { teams } = await api<{ teams: { id: string }[] }>('POST', 'teams', {
    name: 'Rel',
    color: 'purple',
    memberIds: ['assistant'],
    leadId: 'assistant',
    defaultSpace: { hostId, worktreeId: 'wt-1' },
  })
  const { workflows } = await api<{ workflows: { id: string }[] }>('POST', 'workflows/ensure', {
    scope: 'team',
    ownerId: teams[0]!.id,
  })
  const node = (id: string, kind: string, config: object) => ({ id, kind, title: id, sub: '', x: 0, y: 0, config })
  await api('PUT', `workflows/${workflows[0]!.id}`, {
    name: 'Flow',
    nodes: [node('a', 'trigger.manual', {}), node('b', 'agent.assign', { who: 'lead', instructions: '정리해 줘' })],
    edges: [{ id: 'e', from: 'a', to: 'b' }],
  })
  await api('POST', `workflows/${workflows[0]!.id}/run`)
  const creates = () => t.fake.agentCalls.filter((c) => c.method === 'create')
  await t.until(() => creates().length === 2)
  expect(creates()[1]!.args[0]).toMatchObject({ worktreeId: 'wt-1', agent: 'codex', effort: 'high' })
  // 티켓 시작처럼 비서로 직접 여는 세션도 같다.
  t.send({
    type: 'agent.create',
    reqId: 'k',
    hostId,
    worktreeId: 'wt-1',
    agent: 'codex',
    text: 'x',
    memberId: 'assistant',
  })
  await t.until((m) => m.type === 'agent.created' && m.reqId === 'k')
  expect(t.fake.agentCalls.some((c) => c.method === 'send')).toBe(false)
  expect((await (await fetch(`${t.server.url}/api/v1/teams`, { headers: t.auth })).json()).assistant).toEqual(main)
  t.ws.close()
})

test('메인 대화가 열려 있으면 Bot으로 새로 연 세션은 맡은 일로 적는다', async () => {
  const t = await open()
  const { members } = (await (
    await fetch(t.server.url + '/api/v1/members', {
      method: 'POST',
      headers: { ...t.auth, 'content-type': 'application/json' },
      body: JSON.stringify({ name: '서하', engine: 'claude' }),
    })
  ).json()) as { members: { id: string }[] }
  const ask = { type: 'agent.create', hostId: t.hostId, agent: 'claude', text: 'x', memberId: members[0]!.id }
  t.send({ ...ask, reqId: 'one', worktreeId: 'wt-1' })
  const main = { hostId: t.hostId, worktreeId: 'wt-1', sessionId: 'sess-new' }
  await t.until((m) => m.type === 'teams.changed' && m.members[0]?.session?.sessionId === 'sess-new')
  await t.until(() => t.fake.statusSubs.length > 0)
  t.fake.statusSubs[0]!.sink.onSnapshot([{ ...main, agent: 'claude', status: 'idle', title: 'x', updatedAt: 1 }])
  t.fake.deps.createAgentSession = async () => ({ sessionId: 'sess-2', fence: 1 })
  t.send({ ...ask, reqId: 'two', worktreeId: 'wt-2' })
  const m = await t.until((x) => x.type === 'teams.changed' && !!x.members[0]?.works)
  expect(m).toMatchObject({
    members: [{ session: main, works: [{ hostId: t.hostId, worktreeId: 'wt-2', sessionId: 'sess-2' }] }, {}],
  })
  t.ws.close()
})

test('work.watch를 켠 동안에만 work.changed를 보낸다', async () => {
  const t = await open()
  await t.until(() => t.fake.statusSubs.length > 0)
  const s = { hostId: t.hostId, sessionId: 's1', worktreeId: 'wt-1', agent: 'claude', title: 'x', updatedAt: 1 }
  t.fake.statusSubs[0]!.sink.onSnapshot([{ ...s, status: 'working' }])
  await t.until((m) => m.type === 'agents.changed' && m.sessions.length === 1)
  expect(t.got.some((m) => m.type === 'work.changed')).toBe(false)
  t.send({ type: 'work.watch', on: true })
  const m = await t.until((x) => x.type === 'work.changed')
  expect(m).toMatchObject({ cards: [{ hostId: t.hostId, sessionId: 's1', state: 'working' }] })
  await t.until(() => t.fake.agentStreams.length > 0)
  t.send({ type: 'work.watch', on: false })
  await t.until(() => t.fake.agentStreams.every((x) => x.closed))
  t.ws.close()
})
