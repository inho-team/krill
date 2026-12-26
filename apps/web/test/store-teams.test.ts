import { DEFAULT_PERSONALITY, type Member, type Team } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { createPitterStore } from '../src/api/store.js'
import { connectedHost, fakeClient, summary } from './fake-client.js'

const flush = () => new Promise((r) => setTimeout(r, 0))
const member = (over: Partial<Member> = {}): Member => ({
  id: 'm1',
  name: 'Seoha',
  color: '#D0694A',
  role: 'Release manager',
  engine: 'claude',
  model: 'opus',
  personality: DEFAULT_PERSONALITY,
  instructions: '',
  createdAt: 1,
  ...over,
})
const team = (over: Partial<Team> = {}): Team => ({
  id: 't1',
  name: 'Release',
  color: 'purple',
  owns: '',
  memberIds: ['m1'],
  leadId: null,
  defaultSpace: null,
  pickUp: 'label',
  workflow: 'review',
  createdAt: 1,
  ...over,
})

async function setup(teams: Team[] = [team()], members: Member[] = [member()]) {
  const fake = fakeClient({ hosts: [connectedHost()] })
  fake.teams.teams = teams
  fake.teams.members = members
  const store = createPitterStore(fake.client)
  store.start()
  await flush()
  return { fake, store }
}

test('loads teams at start and follows teams.changed', async () => {
  const { fake, store } = await setup()
  expect(store.get().teams.map((t) => t.name)).toEqual(['Release'])
  fake.emit({ v: 1, type: 'teams.changed', teams: [team({ name: 'QA' })], members: [] })
  expect(store.get().teams[0]!.name).toBe('QA')
  expect(store.get().members).toEqual([])
})

test('openMember attaches the live session', async () => {
  const { fake, store } = await setup(
    [team()],
    [member({ session: { hostId: 'h1', worktreeId: 'w', sessionId: 's1' } })],
  )
  fake.emit({
    v: 1,
    type: 'agents.changed',
    hostId: 'h1',
    sessions: [summary({ sessionId: 's1' })],
    available: ['claude'],
  })
  store.openMember('m1')
  const tab = store.get().tabs[0]!
  expect(tab).toMatchObject({ kind: 'agent', sessionId: 's1', title: 'Seoha', memberId: 'm1' })
  // A member tab keeps the member's name even when the orca session title changes.
  fake.emit({
    v: 1,
    type: 'agents.changed',
    hostId: 'h1',
    sessions: [summary({ sessionId: 's1', title: 'Reply with exactly PONG' })],
    available: ['claude'],
  })
  expect(store.get().tabs[0]).toMatchObject({ title: 'Seoha' })
})

test('openMember without a session opens a member draft tab in the selected worktree, first send carries memberId', async () => {
  const { fake, store } = await setup()
  store.selectWorktree({ hostId: 'h1', worktreeId: 'wt-1' })
  store.openMember('m1')
  const tab = store.get().tabs[0]!
  expect(tab).toMatchObject({
    kind: 'agent',
    hostId: 'h1',
    worktreeId: 'wt-1',
    agent: 'claude',
    model: 'opus',
    title: 'Seoha',
    memberId: 'm1',
  })
  store.sendAgent(tab.id, 'Start')
  expect(fake.sent.at(-1)).toMatchObject({ type: 'agent.create', memberId: 'm1', text: 'Start', model: 'opus' })
})

test('openMember falls back to the team default space, else notifies', async () => {
  const { store } = await setup([team({ defaultSpace: { hostId: 'h1', worktreeId: 'wt-main' } })])
  store.openMember('m1')
  expect(store.get().tabs[0]).toMatchObject({ worktreeId: 'wt-main' })
  const other = await setup()
  expect(other.store.openMember('m1')).toBe('no-worktree')
  expect(other.store.get().tabs).toHaveLength(0)
})

test('mutations apply the returned snapshot', async () => {
  const { fake, store } = await setup([], [])
  await store.createTeam({ name: 'Docs', color: 'green' })
  expect(fake.teamCalls).toEqual(['createTeam:{"name":"Docs","color":"green"}'])
  expect(store.get().teams.map((t) => t.name)).toEqual(['Docs'])
})
