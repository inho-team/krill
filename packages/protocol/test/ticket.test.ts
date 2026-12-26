import { expect, test } from 'vitest'
import {
  DEFAULT_PERSONALITY,
  TicketInput,
  TicketPatch,
  sortTickets,
  ticketKey,
  ticketNote,
  ticketPrompt,
  type Member,
  type Ticket,
} from '../src/index.js'

const ticket = (over: Partial<Ticket> = {}): Ticket => ({
  id: 't1',
  number: 40,
  title: 'Record 0.3.1 release notes',
  body: '',
  tag: 'Release',
  status: 'progress',
  assigneeId: null,
  link: '',
  order: 0,
  createdAt: 1,
  updatedAt: 1,
  ...over,
})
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

test('ticket input trims, rejects empty or long titles and unknown fields', () => {
  expect(TicketInput.parse({ title: '  Fix  ' })).toMatchObject({ title: 'Fix' })
  expect(TicketInput.safeParse({ title: ' ' }).success).toBe(false)
  expect(TicketInput.safeParse({ title: 'x'.repeat(201) }).success).toBe(false)
  expect(TicketInput.safeParse({ title: 'a', body: 'x'.repeat(8001) }).success).toBe(false)
  expect(TicketInput.safeParse({ title: 'a', number: 3 }).success).toBe(false)
  expect(TicketInput.safeParse({ title: 'a', status: 'blocked' }).success).toBe(false)
  expect(TicketPatch.parse({ status: 'review', order: 2, assigneeId: null })).toEqual({
    status: 'review',
    order: 2,
    assigneeId: null,
  })
})

test('key, prompt and sort', () => {
  expect(ticketKey(ticket())).toBe('PIT-40')
  expect(ticketPrompt(ticket({ body: 'Write the notes.' }))).toBe(
    'PIT-40 · Record 0.3.1 release notes\n\nWrite the notes.',
  )
  expect(ticketPrompt(ticket())).toBe('PIT-40 · Record 0.3.1 release notes')
  const list = sortTickets([
    ticket({ id: 'b', order: 1, number: 2 }),
    ticket({ id: 'a', order: 1, number: 1 }),
    ticket({ id: 'c', order: 0, number: 9 }),
  ])
  expect(list.map((t) => t.id)).toEqual(['c', 'a', 'b'])
})

test('note: needs you from the assignee first, else the link', () => {
  const m = member({ session: { hostId: 'h1', worktreeId: 'w', sessionId: 's1' } })
  const sessions = { h1: [{ hostId: 'h1', sessionId: 's1', status: 'attention' }] } as never
  expect(ticketNote(ticket({ assigneeId: 'm1', link: 'PR #52' }), [m], sessions)).toBe('need')
  expect(ticketNote(ticket({ assigneeId: 'm1', link: 'PR #52' }), [m], {})).toBe('PR #52')
  expect(ticketNote(ticket(), [m], sessions)).toBeUndefined()
})
