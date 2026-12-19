import type { ServerMessage, TeamsSnapshot, WorkflowRun, WorkflowsSnapshot } from '@krill/protocol'
import { afterEach, expect, test } from 'vitest'
import WebSocket from 'ws'
import { WorkflowsService } from '../src/workflows.js'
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
  const docs = new Map<string, unknown>()
  const store = {
    listDocs: (kind: string) => [...docs.entries()].filter(([k]) => k.startsWith(`${kind}:`)).map(([, v]) => v),
    saveDoc: (kind: string, id: string, v: unknown) => void docs.set(`${kind}:${id}`, v),
    deleteDoc: (kind: string, id: string) => void docs.delete(`${kind}:${id}`),
  }
  const s = new WorkflowsService(store, {
    team: () => ({ workflow: 'blank', memberIds: [] }),
    member: () => ({}),
    people: () => [],
  })
  const run = (i: number): WorkflowRun => ({
    id: `r${i}`,
    workflowId: 'w',
    trigger: 'Manual run',
    ticketId: null,
    status: 'done',
    steps: {},
    startedAt: i,
  })
  for (let i = 0; i < 21; i++) s.putRun(run(i))
  expect(s.snapshot().runs.map((r) => r.id)).not.toContain('r0')
  expect(s.snapshot().runs).toHaveLength(20)
  expect(store.listDocs('workflowRun')).toHaveLength(20)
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
