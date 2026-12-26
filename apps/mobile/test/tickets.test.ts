import type { Ticket } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { EMPTY } from '../src/state/lists'
import { formOf, formProblem, inputOf, patchOf, ticketView } from '../src/state/tickets'

const ticket: Ticket = {
  id: 't1',
  number: 40,
  title: 'Release notes',
  body: 'Write down what changed',
  tag: 'docs',
  status: 'progress',
  assigneeId: 'seoha',
  link: 'PR #52',
  order: 1,
  createdAt: 0,
  updatedAt: 0,
}

test('reports an empty title and fields over the limit', () => {
  expect(formProblem({ title: '  ', body: '', tag: '', link: '' })).toEqual({ field: 'title', why: 'empty' })
  expect(formProblem({ title: 'a', body: '', tag: 'x'.repeat(25), link: '' })).toEqual({ field: 'tag', why: 'long' })
  expect(formProblem({ title: 'a', body: 'x'.repeat(8001), tag: '', link: '' })).toEqual({
    field: 'body',
    why: 'long',
  })
  // The label is counted after trimming spaces on both ends.
  expect(formProblem({ title: 'a', body: '', tag: ` ${'x'.repeat(24)} `, link: '' })).toBeUndefined()
})

test('sends only filled fields for a new ticket', () => {
  expect(inputOf({ title: ' New task ', body: '', tag: ' ', link: '' })).toEqual({ title: 'New task' })
  expect(inputOf({ title: 'New task', body: 'Description\n', tag: 'ui', link: 'PR #1' })).toEqual({
    title: 'New task',
    body: 'Description\n',
    tag: 'ui',
    link: 'PR #1',
  })
})

test('sends only changed fields when editing, and nothing if nothing changed', () => {
  expect(patchOf(ticket, formOf(ticket))).toBeUndefined()
  expect(patchOf(ticket, { ...formOf(ticket), title: 'Release notes ' })).toBeUndefined()
  expect(patchOf(ticket, { ...formOf(ticket), body: '', tag: 'release' })).toEqual({ body: '', tag: 'release' })
})

test("returns the ticket's key, assigned Bot and handoff message, with no name for a deleted Bot", () => {
  const lists = { ...EMPTY, tickets: [ticket] }
  const view = ticketView(lists, 't1')
  expect(view?.key).toBe('PIT-40')
  expect(view?.assignee).toBeUndefined()
  expect(view?.prompt).toBe('PIT-40 · Release notes\n\nWrite down what changed')
  expect(ticketView(lists, 'gone')).toBeUndefined()
})
