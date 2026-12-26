import { DEFAULT_PERSONALITY, type Member, type Team, type Ticket } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { createPitterStore } from '../src/api/store.js'
import { connectedHost, fakeClient, summary } from './fake-client.js'

const flush = () => new Promise((r) => setTimeout(r, 0))
const member = (over: Partial<Member> = {}): Member => ({
  id: 'm1',
  name: 'Seoha',
  color: '#D0694A',
  role: '',
  engine: 'claude',
  personality: DEFAULT_PERSONALITY,
  instructions: '',
  createdAt: 1,
  ...over,
})
const team: Team = {
  id: 't1',
  name: 'Release',
  color: 'purple',
  owns: '',
  memberIds: ['m1'],
  leadId: null,
  defaultSpace: { hostId: 'h1', worktreeId: 'wt-1' },
  pickUp: 'label',
  workflow: 'review',
  createdAt: 1,
}
const ticket = (over: Partial<Ticket> = {}): Ticket => ({
  id: 'k1',
  number: 40,
  title: 'Record release notes',
  body: 'Write them.',
  tag: 'Release',
  status: 'todo',
  assigneeId: 'm1',
  link: '',
  order: 0,
  createdAt: 1,
  updatedAt: 1,
  ...over,
})

async function setup(members: Member[] = [member()], tickets: Ticket[] = [ticket()]) {
  const fake = fakeClient({ hosts: [connectedHost()] })
  fake.teams.teams = [team]
  fake.teams.members = members
  fake.tickets.tickets = tickets
  const store = createPitterStore(fake.client)
  store.start()
  await flush()
  return { fake, store }
}

test('loads tickets at start and follows tickets.changed', async () => {
  const { fake, store } = await setup()
  expect(store.get().tickets.map((t) => t.number)).toEqual([40])
  fake.emit({ v: 1, type: 'tickets.changed', tickets: [] })
  expect(store.get().tickets).toEqual([])
})

test('startTicket opens a member draft tab, sends the ticket prompt and moves it to In progress', async () => {
  const { fake, store } = await setup()
  expect(store.startTicket('k1')).toBe('started')
  const tab = store.get().tabs[0]!
  expect(tab).toMatchObject({ kind: 'agent', memberId: 'm1', worktreeId: 'wt-1' })
  expect(fake.sent.at(-1)).toMatchObject({
    type: 'agent.create',
    memberId: 'm1',
    text: 'PIT-40 · Record release notes\n\nWrite them.',
  })
  await flush()
  expect(fake.ticketCalls).toEqual([`patchTicket:k1:${JSON.stringify({ status: 'progress' })}`])
})

test('startTicket sends into a live member session', async () => {
  const { fake, store } = await setup(
    [member({ session: { hostId: 'h1', worktreeId: 'wt-1', sessionId: 's1' } })],
    [ticket({ status: 'progress' })],
  )
  fake.emit({ v: 1, type: 'agents.changed', hostId: 'h1', sessions: [summary({ sessionId: 's1' })], available: [] })
  expect(store.startTicket('k1')).toBe('started')
  expect(fake.sent.at(-1)).toMatchObject({
    type: 'agent.send',
    sessionId: 's1',
    text: 'PIT-40 · Record release notes\n\nWrite them.',
  })
  // The status does not change if it is already In progress.
  expect(fake.ticketCalls).toEqual([])
})

test('startTicket without an assignee says so', async () => {
  const { store } = await setup([member()], [ticket({ assigneeId: null })])
  expect(store.startTicket('k1')).toBe('no-assignee')
  expect(store.get().tabs).toEqual([])
})

test('ticket mutations apply the returned snapshot', async () => {
  const { fake, store } = await setup()
  await store.createTicket({ title: 'New one' })
  expect(store.get().tickets.map((t) => t.title)).toEqual(['Record release notes', 'New one'])
  await store.patchTicket('k1', { status: 'done' })
  expect(store.get().tickets[0]!.status).toBe('done')
  await store.deleteTicket('k1')
  expect(store.get().tickets.map((t) => t.title)).toEqual(['New one'])
  expect(fake.ticketCalls).toHaveLength(3)
})

test('startTicket says busy when the member tab is still creating its session', async () => {
  const { fake, store } = await setup([member()], [ticket(), ticket({ id: 'k2', number: 41, status: 'todo' })])
  store.openMember('m1')
  store.sendAgent(store.get().activeTabId!, 'First message')
  const sent = fake.sent.length
  expect(store.startTicket('k2')).toBe('busy')
  expect(fake.sent.length).toBe(sent)
  await flush()
  expect(fake.ticketCalls).toEqual([])
})
