import { DEFAULT_PERSONALITY, type Member, type Team } from '@pitter/protocol'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { createPitterStore } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'
import { Notices } from '../src/chrome/Notices.js'
import { TeamsScreen } from '../src/mobile/TeamsScreen.js'
import { connectedHost, fakeClient, summary } from './fake-client.js'

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))
const member = (over: Partial<Member> = {}): Member => ({
  id: 'm1',
  name: '서하',
  color: '#D0694A',
  role: 'Release manager',
  engine: 'claude',
  personality: DEFAULT_PERSONALITY,
  instructions: '',
  session: { hostId: 'h1', worktreeId: 'wt-main', sessionId: 's1' },
  createdAt: 1,
  ...over,
})
const team = (over: Partial<Team> = {}): Team => ({
  id: 't1',
  name: 'Release',
  color: 'purple',
  owns: '',
  memberIds: ['m1', 'm2'],
  leadId: 'm1',
  defaultSpace: null,
  pickUp: 'label',
  workflow: 'review',
  createdAt: 1,
  ...over,
})

async function setup() {
  const fake = fakeClient({ hosts: [connectedHost()] })
  fake.teams.teams = [team()]
  fake.teams.members = [member(), member({ id: 'm2', name: '도윤', engine: 'codex', session: undefined })]
  const store = createPitterStore(fake.client)
  store.start()
  await flush()
  act(() =>
    fake.emit({
      v: 1,
      type: 'agents.changed',
      hostId: 'h1',
      sessions: [summary({ status: 'attention', title: 'Release', lastMessage: 'Release notes' })],
      available: ['claude', 'codex'],
    }),
  )
  const onOpen = vi.fn()
  const onSettings = vi.fn()
  render(
    <I18nProvider lang="en">
      <TeamsScreen store={store} onOpen={onOpen} onSettings={onSettings} onTab={() => {}} />
    </I18nProvider>,
  )
  return { fake, store, onOpen, onSettings }
}

test('teams screen lists teams and members, row opens the session', async () => {
  const { store, onOpen, onSettings } = await setup()
  expect(screen.getByRole('heading', { name: 'Bots' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Bots' }).getAttribute('aria-current')).toBe('page')
  const group = screen.getByRole('group', { name: 'Release' })
  expect(within(group).getByText('2')).toBeTruthy()
  const row = group.querySelector('[data-member="m1"]') as HTMLElement
  expect(within(row).getByText('Needs you')).toBeTruthy()
  expect(within(row).getByText('Release notes')).toBeTruthy()
  fireEvent.click(within(row).getAllByRole('button')[0]!)
  expect(store.get().tabs[0]).toMatchObject({ kind: 'agent', sessionId: 's1', title: '서하' })
  expect(onOpen).toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: /Usage/ }))
  expect(onSettings).toHaveBeenCalled()
})

test('pencil opens the member sheet and saves name and engine', async () => {
  const { fake } = await setup()
  fireEvent.click(screen.getByRole('button', { name: '서하 · Bot settings' }))
  const sheet = screen.getByRole('dialog', { name: 'Bot settings' })
  fireEvent.change(within(sheet).getByLabelText('Role'), { target: { value: '영상 제작' } })
  fireEvent.change(within(sheet).getByLabelText('Name'), { target: { value: '서하2' } })
  fireEvent.click(within(sheet).getByRole('button', { name: /Claude Code/ }))
  fireEvent.click(within(sheet).getByRole('option', { name: /Codex/ }))
  fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
  await flush()
  expect(fake.teamCalls.at(-1)).toBe(
    `patchMember:m1:${JSON.stringify({ name: '서하2', engine: 'codex', role: '영상 제작' })}`,
  )
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('new team sheet creates a team with members and a workflow', async () => {
  const { fake } = await setup()
  fireEvent.click(screen.getByRole('button', { name: '+ New team' }))
  const sheet = screen.getByRole('dialog', { name: 'New team' })
  const create = within(sheet).getByRole('button', { name: 'Create team' }) as HTMLButtonElement
  expect(create.disabled).toBe(true)
  fireEvent.change(within(sheet).getByLabelText('Team name'), { target: { value: 'QA' } })
  fireEvent.click(within(sheet).getByRole('button', { name: /도윤/ }))
  fireEvent.click(within(sheet).getByRole('button', { name: /Release pipeline/ }))
  fireEvent.click(create)
  await flush()
  const call = fake.teamCalls.at(-1)!
  expect(call.startsWith('createTeam:')).toBe(true)
  expect(JSON.parse(call.slice('createTeam:'.length))).toMatchObject({
    name: 'QA',
    memberIds: ['m2'],
    workflow: 'release',
  })
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('phone notices sit above the bottom tabs', () => {
  render(
    <I18nProvider lang="en">
      <Notices notices={[{ id: 'n1', message: 'Weekly limit 100%' }]} onDismiss={() => {}} bottom={96} />
    </I18nProvider>,
  )
  const box = screen.getByRole('alert').parentElement!
  expect(box.style.bottom).toBe('96px')
})
