import { DEFAULT_PERSONALITY, type Member, type Ticket } from '@pitter/protocol'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { createPitterStore } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'
import { TicketSheet } from '../src/mobile/TicketSheet.js'
import { TicketsScreen } from '../src/mobile/TicketsScreen.js'
import { connectedHost, fakeClient } from './fake-client.js'

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))
const m1: Member = {
  id: 'm1',
  name: 'Seoha',
  color: '#D0694A',
  role: '',
  engine: 'claude',
  personality: DEFAULT_PERSONALITY,
  instructions: '',
  createdAt: 1,
}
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

async function setup() {
  const fake = fakeClient({ hosts: [connectedHost()] })
  fake.teams.members = [m1]
  fake.tickets.tickets = [
    k(40, 'progress', { tag: 'Release', assigneeId: 'm1' }),
    k(44, 'progress'),
    k(41, 'todo', { tag: 'GUI' }),
    k(37, 'done', { assigneeId: 'm1' }),
  ]
  const store = createPitterStore(fake.client)
  store.start()
  await flush()
  const onOpen = vi.fn()
  render(
    <I18nProvider lang="en">
      <TicketsScreen store={store} onOpen={onOpen} onSettings={() => {}} onTab={() => {}} />
    </I18nProvider>,
  )
  return { fake, store, onOpen }
}

test('tickets screen groups cards and filters', async () => {
  await setup()
  expect(screen.getByRole('heading', { name: 'Tickets' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Tickets' }).getAttribute('aria-current')).toBe('page')
  expect(screen.getByText('In progress · 2')).toBeTruthy()
  expect(screen.getByText('To do · 1')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'My bots' }))
  expect(screen.getByText('In progress · 1')).toBeTruthy()
  expect(screen.queryByText(/Ticket 41/)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Unassigned' }))
  expect([...document.querySelectorAll<HTMLElement>('[data-ticket]')].map((b) => b.dataset.ticket)).toEqual([
    'k44',
    'k41',
  ])
})

test('tapping a card opens a sheet that moves the ticket', async () => {
  const { fake } = await setup()
  fireEvent.click(screen.getByRole('button', { name: /Ticket 41/ }))
  const sheet = screen.getByRole('dialog', { name: 'PIT-41' })
  fireEvent.click(within(sheet).getByRole('button', { name: 'Review' }))
  fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
  await flush()
  expect(fake.ticketCalls.at(-1)).toMatch(/^patchTicket:k41:.*"status":"review"/)
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('board button opens the full-screen board with fixed-width columns', async () => {
  await setup()
  fireEvent.click(screen.getByRole('button', { name: 'Kanban board' }))
  const board = screen.getByRole('dialog', { name: 'Ticket board' })
  const todo = within(board).getByRole('group', { name: 'To do' })
  expect(todo.style.width).toBe('300px')
  expect(within(todo).getByText('GUI')).toBeTruthy()
  fireEvent.click(within(board).getByRole('button', { name: 'Close' }))
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('opening a space from the ticket sheet goes to its tab', async () => {
  const { store, fake, onOpen } = await setup()
  act(() =>
    fake.emit({
      v: 1,
      type: 'browser.changed',
      available: true,
      pages: [],
      spaces: [{ id: 'sp_a', name: 'Pricing research', state: 'agent', running: false, pages: [], ticket: 'PIT-40' }],
    }),
  )
  fireEvent.click(screen.getByText('Ticket 40'))
  fireEvent.click(screen.getByText('Pricing research'))
  await flush()
  expect(store.get().activeTabId).toBe('space-sp_a')
  expect(onOpen).toHaveBeenCalledOnce()
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('if the ticket changed after the sheet opened, saves only the edited fields on top', async () => {
  const did: string[] = []
  const ui = (ticket: Ticket) => (
    <I18nProvider lang="en">
      <TicketSheet
        ticket={ticket}
        members={[m1]}
        spaces={[{ id: 'sp_a', name: 'Pricing research', state: 'agent', running: false, pages: [], ticket: 'PIT-40' }]}
        onSpace={(id) => void did.push(`open ${id}`)}
        onSave={async (d) => void did.push(`save ${d.title} ${d.status}`)}
        onDelete={async () => {}}
        onStart={() => {}}
        onClose={() => {}}
      />
    </I18nProvider>
  )
  const { rerender } = render(ui(k(40, 'progress')))
  rerender(ui(k(40, 'done')))
  fireEvent.click(screen.getByText('Pricing research'))
  await flush()
  expect(did.splice(0)).toEqual(['open sp_a'])
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'New title' } })
  fireEvent.click(screen.getByText('Pricing research'))
  await flush()
  expect(did).toEqual(['save New title done', 'open sp_a'])
})
