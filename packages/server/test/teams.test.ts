import { composeFirstMessage, DEFAULT_ASSISTANT, type ServerMessage, type TeamsSnapshot } from '@pitter/protocol'
import { afterEach, expect, test } from 'vitest'
import WebSocket from 'ws'
import { TeamsService } from '../src/teams/teams.js'
import { startTestServer, TOKEN } from './helpers.js'
import { tempStore } from './temp-store.js'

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
    return { status: r.status, body: (await r.json()) as TeamsSnapshot & { code?: string } }
  }
  return { ...t, req }
}

test('teams and members CRUD keeps memberships consistent', async () => {
  const { req } = await rig()
  expect((await req('GET', '/api/v1/teams')).body).toEqual({
    teams: [],
    members: [DEFAULT_ASSISTANT],
    assistantBot: DEFAULT_ASSISTANT,
  })
  const named = await req('PATCH', '/api/v1/assistant', { name: 'Haru', effort: null })
  expect(named.body).toMatchObject({ members: [{ name: 'Haru' }], assistantBot: { name: 'Haru', engine: 'codex' } })
  expect((await req('PATCH', '/api/v1/assistant', { teamIds: [] })).status).toBe(400)
  expect((await req('POST', '/api/v1/assistant/new', {})).status).toBe(200)
  expect((await req('DELETE', '/api/v1/members/assistant')).status).toBe(400)
  const a = (await req('POST', '/api/v1/members', { name: 'Seoha', engine: 'claude', role: 'Release manager' })).body
  const seoha = a.members[0]!
  expect(seoha).toMatchObject({ name: 'Seoha', engine: 'claude', color: '#D0694A', role: 'Release manager' })
  expect(seoha.personality.workStyle).toBe(35)
  const b = await req('POST', '/api/v1/teams', {
    name: 'Release',
    color: 'purple',
    memberIds: [seoha.id],
    leadId: seoha.id,
  })
  const team = b.body.teams[0]!
  expect(team).toMatchObject({ name: 'Release', memberIds: [seoha.id], leadId: seoha.id, workflow: 'review' })
  // The second member is put into the team as it is created. The color is the next default.
  const c = (await req('POST', '/api/v1/members', { name: 'Doyun', engine: 'codex', teamIds: [team.id] })).body
  const doyun = c.members.find((m) => m.name === 'Doyun')!
  expect(doyun.color).toBe('#4B76D1')
  expect(c.teams[0]!.memberIds).toEqual([seoha.id, doyun.id])
  // Deleting a member also removes it from team members and leads.
  const d = (await req('DELETE', `/api/v1/members/${seoha.id}`)).body
  expect(d.teams[0]).toMatchObject({ memberIds: [doyun.id], leadId: null })
  // Edits and deletes a team. The members stay.
  expect((await req('PATCH', `/api/v1/teams/${team.id}`, { name: 'QA' })).body.teams[0]!.name).toBe('QA')
  const e = (await req('DELETE', `/api/v1/teams/${team.id}`)).body
  expect(e).toMatchObject({ teams: [], members: [{ name: 'Doyun' }, { id: 'assistant' }] })
  // The teams of a member are changed with teamIds.
  const f = (await req('POST', '/api/v1/teams', { name: 'Docs', color: 'green' })).body
  const docs = f.teams[0]!
  const g = (await req('PATCH', `/api/v1/members/${doyun.id}`, { teamIds: [docs.id], personality: { tone: 'casual' } }))
    .body
  expect(g.teams[0]!.memberIds).toEqual([doyun.id])
  expect(g.members[0]!.personality).toMatchObject({ tone: 'casual', reporting: 'brief' })
})

test('bad input is 400 and unknown ids are 404', async () => {
  const { req } = await rig()
  expect((await req('POST', '/api/v1/teams', { name: '', color: 'purple' })).status).toBe(400)
  expect((await req('POST', '/api/v1/members', { name: 'x', engine: 'gpt' })).status).toBe(400)
  expect((await req('PATCH', '/api/v1/teams/nope', { name: 'x' })).status).toBe(404)
  expect((await req('DELETE', '/api/v1/members/nope')).status).toBe(404)
  expect((await req('POST', '/api/v1/teams', { name: 'x', color: 'blue', memberIds: ['ghost'] })).status).toBe(400)
})

test('starting a member session prepends instructions, binds it and tells every screen', async () => {
  const t = await rig()
  const host = (await (
    await fetch(`${t.server.url}/api/v1/hosts`, {
      method: 'POST',
      headers: { ...t.auth, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'mini', pairingCode: 'orca://pair?x' }),
    })
  ).json()) as { id: string }
  const m = (
    await t.req('POST', '/api/v1/members', { name: 'Seoha', engine: 'claude', instructions: 'You are Seoha.' })
  ).body.members[0]!
  const ws = new WebSocket(`${t.server.url.replace('http', 'ws')}/api/v1/ws?token=${TOKEN}`, {
    headers: { origin: t.server.url },
  })
  const got: ServerMessage[] = []
  ws.on('message', (x) => got.push(JSON.parse(String(x)) as ServerMessage))
  await new Promise((r) => ws.once('open', r))
  ws.send(
    JSON.stringify({
      v: 1,
      type: 'agent.create',
      reqId: 'r1',
      hostId: host.id,
      worktreeId: 'wt-1',
      agent: 'claude',
      text: 'go ahead',
      memberId: m.id,
    }),
  )
  // Waits for the notice after the session was tied, not for the snapshot that comes on connecting.
  const bound = (x: ServerMessage) => x.type === 'teams.changed' && !!x.members[0]?.session
  for (let i = 0; i < 100 && !got.some(bound); i++) await new Promise((r) => setTimeout(r, 10))
  expect(t.fake.agentCalls.find((c) => c.method === 'create')?.args).toEqual([
    { worktreeId: 'wt-1', agent: 'claude', text: composeFirstMessage(m, 'go ahead') },
  ])
  const changed = got.find(bound)
  expect(changed && 'members' in changed && changed.members[0]!.session).toEqual({
    hostId: host.id,
    worktreeId: 'wt-1',
    sessionId: 'sess-new',
  })
  expect((await t.req('GET', '/api/v1/teams')).body.members[0]!.session?.sessionId).toBe('sess-new')
  ws.close()
})

test('handed-out work does not change the main conversation, and a changed main conversation stays with the work', () => {
  const store = tempStore()
  const teams = new TeamsService(store)
  const { id } = teams.createMember({ name: 'Seoha', engine: 'claude' }).members[0]!
  const at = (sessionId: string) => ({ hostId: 'h', worktreeId: 'w', sessionId })
  teams.bindSession(id, at('main'))
  teams.addWork(id, at('w1'))
  teams.addWork(id, at('w2'))
  teams.addWork(id, at('w1'))
  expect(teams.member(id)).toMatchObject({ session: at('main'), works: [at('w1'), at('w2')] })
  teams.bindSession(id, at('w2'))
  expect(new TeamsService(store).member(id)).toMatchObject({ session: at('w2'), works: [at('main'), at('w1')] })
  for (let i = 0; i < 30; i++) teams.addWork(id, at(`n${i}`))
  expect(teams.member(id).works).toHaveLength(20)
  expect(teams.member(id).session).toEqual(at('w2'))
})

test('a (re)connecting screen gets the current teams snapshot', async () => {
  const t = await rig()
  await t.req('POST', '/api/v1/teams', { name: 'Release', color: 'purple' })
  const ws = new WebSocket(`${t.server.url.replace('http', 'ws')}/api/v1/ws?token=${TOKEN}`, {
    headers: { origin: t.server.url },
  })
  const got: ServerMessage[] = []
  ws.on('message', (x) => got.push(JSON.parse(String(x)) as ServerMessage))
  await new Promise((r) => ws.once('open', r))
  for (let i = 0; i < 50 && !got.some((x) => x.type === 'teams.changed'); i++)
    await new Promise((r) => setTimeout(r, 10))
  const snap = got.find((x) => x.type === 'teams.changed')
  expect(snap && 'teams' in snap && snap.teams.map((x) => x.name)).toEqual(['Release'])
  ws.close()
})

test('기존 봇과 새 봇의 아이콘이 겹치지 않고 재시작 후에도 유지된다', () => {
  const store = tempStore()
  const old = { ...DEFAULT_ASSISTANT, id: 'old', name: '홍길동', role: '영상 제작' }
  store.members.save(old.id, old, 0)
  const teams = new TeamsService(store)
  const first = teams.member(old.id).iconId
  expect(first).toBeTypeOf('number')
  for (let i = 1; i <= 100; i++) teams.createMember({ name: String(i), engine: 'codex' })
  const members = teams.snapshot().members.slice(0, -1)
  expect(new Set(members.map((m) => m.iconId)).size).toBe(101)
  expect(members[100]!.iconId).toBeGreaterThanOrEqual(100)
  teams.deleteMember(old.id)
  const added = teams.createMember({ name: '새봇', engine: 'codex' }).members[100]!
  expect(added.iconId).toBe(first)
  teams.patchMember(added.id, { name: '수정' })
  expect(new TeamsService(store).member(added.id).iconId).toBe(first)
})
