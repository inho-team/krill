import { DEFAULT_PERSONALITY, type Member, type Ticket } from '@krill/protocol'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/index.js'
import { KanbanDialog } from '../src/ticket/KanbanDialog.js'
import { TicketDialog } from '../src/ticket/TicketDialog.js'
import { TicketsPanel } from '../src/ticket/TicketsPanel.js'
import { summary } from './fake-client.js'

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))
const member = (id: string, name: string, over: Partial<Member> = {}): Member => ({
  id,
  name,
  color: '#D0694A',
  role: '',
  engine: 'claude',
  personality: DEFAULT_PERSONALITY,
  instructions: '',
  createdAt: 1,
  ...over,
})
const k = (number: number, status: Ticket['status'], over: Partial<Ticket> = {}): Ticket => ({
  id: `k${number}`,
  number,
  title: `Ticket ${number}`,
  body: '',
  tag: '',
  status,
  assigneeId: null,
  link: '',
  order: number,
  createdAt: 1,
  updatedAt: 1,
  ...over,
})
const members = [
  member('m1', '서하'),
  member('m5', '도윤', { engine: 'codex', session: { hostId: 'h1', worktreeId: 'w', sessionId: 's5' } }),
]
const agents = { h1: [summary({ sessionId: 's5', status: 'attention' })] }
const tickets = [
  k(40, 'progress', { tag: 'Release', assigneeId: 'm1' }),
  k(44, 'progress', { tag: 'Windows', assigneeId: 'm5' }),
  k(41, 'todo', { tag: 'GUI' }),
  k(43, 'review', { link: 'PR #52', assigneeId: 'm1' }),
  k(37, 'done'),
]

test('tickets panel groups In progress, To do, Review, Done with key, tag and assignee', () => {
  const onOpen = vi.fn()
  render(
    <I18nProvider lang="en">
      <TicketsPanel tickets={tickets} members={members} agents={agents} onOpen={onOpen} />
    </I18nProvider>,
  )
  const heads = screen.getAllByRole('heading').map((h) => h.textContent)
  expect(heads).toEqual(['In progress 2', 'To do 1', 'Review 1', 'Done 1'])
  const row = screen.getByRole('button', { name: /Ticket 44/ })
  expect(within(row).getByText('KRL-44')).toBeTruthy()
  expect(within(row).getByText('Windows')).toBeTruthy()
  expect(within(row).getByText('도윤')).toBeTruthy()
  expect(within(screen.getByRole('button', { name: /Ticket 41/ })).getByText('Unassigned')).toBeTruthy()
  fireEvent.click(row)
  expect(onOpen).toHaveBeenCalledWith('k44')
})

test('kanban has four columns, a Needs you filter and moves cards by drag and drop', () => {
  const onMove = vi.fn()
  const onOpen = vi.fn()
  render(
    <I18nProvider lang="en">
      <KanbanDialog
        tickets={tickets}
        members={members}
        agents={agents}
        onMove={onMove}
        onOpen={onOpen}
        onNew={() => {}}
        onClose={() => {}}
      />
    </I18nProvider>,
  )
  const cols = ['To do', 'In progress', 'Review', 'Done'].map((n) => screen.getByRole('group', { name: n }))
  expect(within(cols[1]!).getByText('Needs you')).toBeTruthy()
  expect(within(cols[2]!).getByText('PR #52')).toBeTruthy()
  expect(within(cols[0]!).getByText('Unassigned')).toBeTruthy()
  const card = within(cols[0]!).getByRole('button', { name: /Ticket 41/ })
  fireEvent.dragStart(card)
  fireEvent.dragOver(cols[2]!)
  fireEvent.drop(cols[2]!)
  expect(onMove).toHaveBeenCalledWith('k41', 'review', 44)
  fireEvent.click(screen.getByRole('button', { name: 'Needs you' }))
  expect(screen.queryByRole('button', { name: /Ticket 40/ })).toBeNull()
  expect(screen.getByRole('button', { name: /Ticket 44/ })).toBeTruthy()
})

test('new ticket dialog creates; Start saves then starts the assignee', async () => {
  const onSave = vi.fn(async () => {})
  const onStart = vi.fn()
  const { unmount } = render(
    <I18nProvider lang="en">
      <TicketDialog members={members} onSave={onSave} onDelete={async () => {}} onStart={onStart} onClose={() => {}} />
    </I18nProvider>,
  )
  const create = screen.getByRole('button', { name: 'Create ticket' }) as HTMLButtonElement
  expect(create.disabled).toBe(true)
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Check Windows' } })
  fireEvent.change(screen.getByLabelText('Tag'), { target: { value: 'Windows' } })
  fireEvent.change(screen.getByLabelText('Assignee'), { target: { value: 'm5' } })
  fireEvent.click(create)
  await flush()
  expect(onSave).toHaveBeenCalledWith({
    title: 'Check Windows',
    body: '',
    tag: 'Windows',
    assigneeId: 'm5',
    status: 'todo',
    link: '',
  })
  unmount()
  render(
    <I18nProvider lang="en">
      <TicketDialog
        ticket={tickets[0]!}
        members={members}
        onSave={onSave}
        onDelete={async () => {}}
        onStart={onStart}
        onClose={() => {}}
      />
    </I18nProvider>,
  )
  expect(screen.getByRole('dialog', { name: 'KRL-40' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Start with 서하' }))
  await flush()
  expect(onSave).toHaveBeenCalledTimes(2)
  expect(onStart).toHaveBeenCalled()
})

test('a ticket deleted elsewhere shows a notice and cannot be saved', () => {
  render(
    <I18nProvider lang="en">
      <TicketDialog
        gone
        members={members}
        onSave={async () => {}}
        onDelete={async () => {}}
        onStart={() => {}}
        onClose={() => {}}
      />
    </I18nProvider>,
  )
  expect(screen.getByText('This ticket was deleted on another screen.')).toBeTruthy()
  expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true)
  expect(screen.queryByRole('button', { name: 'Create ticket' })).toBeNull()
})

test('dropping a card on itself does not move it', () => {
  const onMove = vi.fn()
  render(
    <I18nProvider lang="en">
      <KanbanDialog
        tickets={tickets}
        members={members}
        agents={agents}
        onMove={onMove}
        onOpen={() => {}}
        onNew={() => {}}
        onClose={() => {}}
      />
    </I18nProvider>,
  )
  const card = screen.getByRole('button', { name: /Ticket 44/ })
  fireEvent.dragStart(card)
  fireEvent.drop(card)
  expect(onMove).not.toHaveBeenCalled()
})
