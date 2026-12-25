import { tempStore } from './temp-store.js'
import {
  composeFirstMessage,
  type ServerMessage,
  type TeamsSnapshot,
  type WorkflowRun,
  type WorkflowsSnapshot,
} from '@pitter/protocol'
import { afterEach, expect, test } from 'vitest'
import WebSocket from 'ws'
import { WorkflowsService } from '../src/workflows/workflows.js'
import { startTestServer, TOKEN } from './helpers.js'

let close: (() => Promise<void>) | undefined
afterEach(async () => {
  await close?.()
  close = undefined
})

async function rig() {
  const t = await startTestServer()
  close = t.server.close
  const req = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(`${t.server.url}${path}`, {
      method,
      headers: { ...t.auth, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return { status: r.status, body: (await r.json()) as WorkflowsSnapshot & TeamsSnapshot & { message?: string } }
  }
  return { ...t, req }
}

test('ensure는 팀 틀로 하나만 만들고 팀원 이름을 채운다', async () => {
  const t = await rig()
  const m = (await t.req('POST', '/api/v1/members', { name: '서하', engine: 'claude' })).body.members[0]!
  const team = (
    await t.req('POST', '/api/v1/teams', { name: 'Rel', color: 'purple', memberIds: [m.id], workflow: 'release' })
  ).body.teams[0]!
  const one = (await t.req('POST', '/api/v1/workflows/ensure', { scope: 'team', ownerId: team.id })).body
  const two = (await t.req('POST', '/api/v1/workflows/ensure', { scope: 'team', ownerId: team.id })).body
  expect(one.workflows).toHaveLength(1)
  expect(two.workflows).toHaveLength(1)
  expect(two.workflows[0]).toMatchObject({ scope: 'team', ownerId: team.id, name: 'Release pipeline', on: false })
  expect(two.workflows[0]!.nodes.find((n) => n.id === 'n2')?.title).toBe('Assign to 서하')
})

test('팀 틀을 바꾸면 만들어 둔 워크플로우도 새 틀로 바뀌고 꺼진다', async () => {
  const t = await rig()
  const team = (await t.req('POST', '/api/v1/teams', { name: 'Rel', color: 'purple', workflow: 'blank' })).body
    .teams[0]!
  const wf = (await t.req('POST', '/api/v1/workflows/ensure', { scope: 'team', ownerId: team.id })).body.workflows[0]!
  await t.req('PATCH', `/api/v1/teams/${team.id}`, { name: 'Rel 2', workflow: 'blank' })
  const list = async () => (await t.req('GET', '/api/v1/workflows')).body.workflows
  expect(await list()).toEqual([wf])
  await t.req('PATCH', `/api/v1/teams/${team.id}`, { workflow: 'review' })
  expect(await list()).toMatchObject([{ id: wf.id, name: 'Ticket review', on: false }])
})

test('없는 주인은 404, 저장은 그래프를 바꾸고 잘못된 그래프는 400', async () => {
  const t = await rig()
  expect((await t.req('POST', '/api/v1/workflows/ensure', { scope: 'member', ownerId: 'nope' })).status).toBe(404)
  const m = (await t.req('POST', '/api/v1/members', { name: '서하', engine: 'claude' })).body.members[0]!
  const wf = (await t.req('POST', '/api/v1/workflows/ensure', { scope: 'member', ownerId: m.id })).body.workflows[0]!
  expect(wf.name).toBe('Personal routine')
  const saved = (
    await t.req('PUT', `/api/v1/workflows/${wf.id}`, { name: 'Mine', nodes: wf.nodes.slice(0, 1), edges: [] })
  ).body.workflows[0]!
  expect([saved.name, saved.nodes.length]).toEqual(['Mine', 1])
  const bad = await t.req('PUT', `/api/v1/workflows/${wf.id}`, {
    name: 'x',
    nodes: [],
    edges: [{ id: 'e', from: 'a', to: 'b' }],
  })
  expect(bad.status).toBe(400)
})

test('실행 못 하는 노드가 있으면 켜기를 거절하고 노드 id를 알린다', async () => {
  const t = await rig()
  const m = (await t.req('POST', '/api/v1/members', { name: '서하', engine: 'claude' })).body.members[0]!
  const wf = (await t.req('POST', '/api/v1/workflows/ensure', { scope: 'member', ownerId: m.id })).body.workflows[0]!
  expect((await t.req('POST', `/api/v1/workflows/${wf.id}/on`, { on: true })).body.workflows[0]!.on).toBe(true)
  const pr = { id: 'p1', kind: 'trigger.pr', title: 'PR', sub: '', x: 0, y: 0, config: {} }
  await t.req('PUT', `/api/v1/workflows/${wf.id}`, { name: wf.name, nodes: [...wf.nodes, pr], edges: wf.edges })
  // 실행 못 하는 노드를 넣어 저장하면 꺼진다.
  const after = (await t.req('GET', '/api/v1/workflows')).body.workflows[0]!
  expect(after.on).toBe(false)
  const r = await t.req('POST', `/api/v1/workflows/${wf.id}/on`, { on: true })
  expect(r.status).toBe(400)
  expect(r.body.message).toContain('p1')
})

test('팀이나 팀원을 지우면 그 워크플로우도 지운다', async () => {
  const t = await rig()
  const m = (await t.req('POST', '/api/v1/members', { name: '서하', engine: 'claude' })).body.members[0]!
  const team = (await t.req('POST', '/api/v1/teams', { name: 'Rel', color: 'purple' })).body.teams[0]!
  await t.req('POST', '/api/v1/workflows/ensure', { scope: 'team', ownerId: team.id })
  await t.req('POST', '/api/v1/workflows/ensure', { scope: 'member', ownerId: m.id })
  await t.req('DELETE', `/api/v1/teams/${team.id}`)
  await t.req('DELETE', `/api/v1/members/${m.id}`)
  expect((await t.req('GET', '/api/v1/workflows')).body.workflows).toEqual([])
})

test('실행 기록은 워크플로우마다 최근 20개만 남는다', () => {
  const store = tempStore()
  const s = new WorkflowsService(store, {
    team: () => ({ workflow: 'blank', memberIds: [] }),
    member: () => ({}),
    people: () => [],
  })
  const run = (i: number): WorkflowRun => ({
    id: `r${i}`,
    workflowId: 'w',
    number: i + 1,
    trigger: 'Manual run',
    ticketId: null,
    status: 'done',
    steps: {},
    startedAt: i,
  })
  for (let i = 0; i < 21; i++) s.putRun(run(i))
  expect(s.snapshot().runs.map((r) => r.id)).not.toContain('r0')
  expect(s.snapshot().runs).toHaveLength(20)
  expect(store.workflowRuns.list()).toHaveLength(20)
  expect(s.nextRunNumber('w')).toBe(22)
})

test('붙는 화면은 워크플로우 스냅샷을 받는다', async () => {
  const t = await rig()
  const team = (await t.req('POST', '/api/v1/teams', { name: 'Rel', color: 'purple' })).body.teams[0]!
  await t.req('POST', '/api/v1/workflows/ensure', { scope: 'team', ownerId: team.id })
  const ws = new WebSocket(`${t.server.url.replace('http', 'ws')}/api/v1/ws?token=${TOKEN}`, {
    headers: { origin: t.server.url },
  })
  const got: ServerMessage[] = []
  ws.on('message', (x) => got.push(JSON.parse(String(x)) as ServerMessage))
  await new Promise((r) => ws.once('open', r))
  for (let i = 0; i < 50 && !got.some((x) => x.type === 'workflows.changed'); i++)
    await new Promise((r) => setTimeout(r, 10))
  const snap = got.find((x) => x.type === 'workflows.changed')
  expect(snap && 'workflows' in snap && snap.workflows).toHaveLength(1)
  ws.close()
})

test('켜 둔 워크플로우: 티켓을 In progress로 옮기면 팀원 세션을 만들고, 일을 마치면 티켓을 Review로 옮긴다', async () => {
  const t = await rig()
  const host = (await (
    await fetch(`${t.server.url}/api/v1/hosts`, {
      method: 'POST',
      headers: { ...t.auth, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'mini', pairingCode: 'orca://pair?x' }),
    })
  ).json()) as { id: string }
  const m = (await t.req('POST', '/api/v1/members', { name: '서하', engine: 'claude', instructions: 'You are 서하.' }))
    .body.members[0]!
  const team = (
    await t.req('POST', '/api/v1/teams', {
      name: 'Rel',
      color: 'purple',
      memberIds: [m.id],
      defaultSpace: { hostId: host.id, worktreeId: 'wt-1' },
    })
  ).body.teams[0]!
  const wf = (await t.req('POST', '/api/v1/workflows/ensure', { scope: 'team', ownerId: team.id })).body.workflows[0]!
  const node = (id: string, kind: string, config: object) => ({ id, kind, title: id, sub: '', x: 0, y: 0, config })
  await t.req('PUT', `/api/v1/workflows/${wf.id}`, {
    name: 'Flow',
    nodes: [
      node('a', 'trigger.ticket', { event: 'status', status: 'progress' }),
      node('b', 'agent.assign', { who: 'assignee', instructions: '{{ticket.key}} · {{ticket.title}}' }),
      node('c', 'action.status', { status: 'review' }),
    ],
    edges: [
      { id: 'e1', from: 'a', to: 'b' },
      { id: 'e2', from: 'b', to: 'c' },
    ],
  })
  await t.req('POST', `/api/v1/workflows/${wf.id}/on`, { on: true })
  const tk = (await t.req('POST', '/api/v1/tickets', { title: 'Fix login', assigneeId: m.id, tag: 'rel' }))
    .body as unknown as {
    tickets: { id: string; status: string }[]
  }
  await t.req('PATCH', `/api/v1/tickets/${tk.tickets[0]!.id}`, { status: 'progress' })
  for (let i = 0; i < 100 && !t.fake.agentCalls.some((c) => c.method === 'create'); i++)
    await new Promise((r) => setTimeout(r, 10))
  expect(t.fake.agentCalls.find((c) => c.method === 'create')?.args).toEqual([
    { worktreeId: 'wt-1', agent: 'claude', text: composeFirstMessage(m, 'KRL-1 · Fix login') },
  ])
  for (let i = 0; i < 100 && t.fake.statusSubs.length === 0; i++) await new Promise((r) => setTimeout(r, 10))
  const sink = t.fake.statusSubs[0]!.sink
  const sum = (status: 'working' | 'idle') => ({
    hostId: host.id,
    sessionId: 'sess-new',
    worktreeId: 'wt-1',
    agent: 'claude',
    status,
    title: 'x',
    updatedAt: Date.now(),
  })
  sink.onStatus(sum('working'))
  sink.onStatus(sum('idle'))
  const after = async () => (await t.req('GET', '/api/v1/tickets')).body as unknown as { tickets: { status: string }[] }
  for (let i = 0; i < 100 && (await after()).tickets[0]!.status !== 'review'; i++)
    await new Promise((r) => setTimeout(r, 10))
  expect((await after()).tickets[0]!.status).toBe('review')
  const runs = (await t.req('GET', '/api/v1/workflows')).body.runs
  expect(runs.map((r) => [r.status, r.trigger])).toEqual([['done', 'KRL-1 · status']])
})

test('Test run과 사람 결정 REST', async () => {
  const t = await rig()
  const team = (await t.req('POST', '/api/v1/teams', { name: 'Rel', color: 'purple' })).body.teams[0]!
  const wf = (await t.req('POST', '/api/v1/workflows/ensure', { scope: 'team', ownerId: team.id })).body.workflows[0]!
  const node = (id: string, kind: string) => ({ id, kind, title: id, sub: '', x: 0, y: 0, config: {} })
  await t.req('PUT', `/api/v1/workflows/${wf.id}`, {
    name: 'Flow',
    nodes: [node('a', 'trigger.manual'), node('h', 'human.check')],
    edges: [{ id: 'e1', from: 'a', to: 'h' }],
  })
  const run = (await t.req('POST', `/api/v1/workflows/${wf.id}/run`)).body.runs[0]!
  expect(run.status).toBe('waiting')
  expect((await t.req('POST', `/api/v1/runs/${run.id}/decide`, { option: 'Nope' })).status).toBe(400)
  const done = (await t.req('POST', `/api/v1/runs/${run.id}/decide`, { option: 'Approve' })).body.runs[0]!
  expect(done.status).toBe('done')
  expect((await t.req('POST', '/api/v1/runs/nope/cancel')).status).toBe(404)
})

test('리뷰 5: 보관 개수를 넘겨도 돌거나 기다리는 실행은 지우지 않는다', () => {
  const store = tempStore()
  const s = new WorkflowsService(store, {
    team: () => ({ workflow: 'blank', memberIds: [] }),
    member: () => ({}),
    people: () => [],
  })
  const run = (i: number, status: WorkflowRun['status']): WorkflowRun => ({
    id: `r${i}`,
    workflowId: 'w',
    number: i + 1,
    trigger: 'Manual run',
    ticketId: null,
    status,
    steps: {},
    startedAt: i,
  })
  s.putRun(run(0, 'waiting'))
  for (let i = 1; i < 25; i++) s.putRun(run(i, 'done'))
  const ids = s.snapshot().runs.map((r) => r.id)
  expect(ids).toContain('r0')
  expect(ids).not.toContain('r1')
  expect(ids).toContain('r24')
  s.putRun({ ...run(0, 'done') })
  expect(s.snapshot().runs.map((r) => r.id)[0]).toBe('r0')
})

test('고치기 시작한 뒤에 다른 기기가 바꿨으면 저장하지 않는다', async () => {
  const t = await rig()
  const m = (await t.req('POST', '/api/v1/members', { name: '서하', engine: 'claude' })).body.members[0]!
  const made = (await t.req('POST', '/api/v1/workflows/ensure', { scope: 'member', ownerId: m.id })).body.workflows[0]!
  const at = `/api/v1/workflows/${made.id}`
  const input = (name: string) => ({ name, nodes: made.nodes, edges: made.edges })
  const first = await t.req('PUT', `${at}?base=${made.updatedAt}`, input('먼저'))
  expect(first.status).toBe(200)
  const late = await t.req('PUT', `${at}?base=${made.updatedAt}`, input('늦게'))
  expect(late.status).toBe(409)
  expect(late.body).toMatchObject({ code: 'conflict' })
  expect((await t.req('PUT', `${at}?base=x`, input('늦게'))).status).toBe(400)
  const now = (await t.req('GET', '/api/v1/workflows')).body.workflows[0]!
  expect(now.name).toBe('먼저')
  // base를 보내지 않는 화면은 예전처럼 나중 저장이 이긴다.
  expect((await t.req('PUT', at, input('그냥'))).body.workflows[0]!.name).toBe('그냥')
})
