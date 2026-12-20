import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { expect, test } from 'vitest'
import { App } from '../src/App.js'
import { createKrillStore } from '../src/api/store.js'
import { AgentsPanel } from '../src/chrome/AgentsPanel.js'
import { I18nProvider } from '../src/i18n/index.js'
import { DEFAULT_PERSONALITY, type Member, type Team } from '@krill/protocol'
import { connectedHost, fakeClient, sampleTree, summary } from './fake-client.js'

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))

test('groups sessions by host with badges', () => {
  const picked: string[] = []
  render(
    <I18nProvider lang="en">
      <AgentsPanel
        hosts={[connectedHost(), connectedHost({ id: 'h2', name: 'Mac mini', isLocal: false })]}
        agents={{
          h1: [summary({ status: 'attention', title: 'Review PR' }), summary({ sessionId: 's2', status: 'working' })],
          h2: [summary({ hostId: 'h2', sessionId: 's3', agent: 'codex', title: 'Docs' })],
        }}
        teams={[]}
        members={[]}
        onAttach={(h, s) => picked.push(`${h}/${s}`)}
        onMember={() => undefined}
        onEditMember={() => undefined}
      />
    </I18nProvider>,
  )
  const groups = screen.getAllByRole('group')
  expect(groups.map((g) => g.getAttribute('aria-label'))).toEqual(['MacBook', 'Mac mini'])
  expect(within(groups[0]!).getByText('Needs you')).toBeTruthy()
  expect(within(groups[0]!).getByText('In progress')).toBeTruthy()
  // 아바타와 엔진 표식 둘 다 Codex 글자다.
  expect(within(groups[1]!).getAllByText('X')).toHaveLength(2)
  fireEvent.click(within(groups[1]!).getByText('Docs'))
  expect(picked).toEqual(['h2/s3'])
})

test('needs-you count in header', async () => {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createKrillStore(fake.client)
  render(
    <I18nProvider lang="en">
      <App store={store} version="0" renderTab={() => null} />
    </I18nProvider>,
  )
  await flush()
  expect(screen.queryByText(/Needs you \d/)).toBeNull()
  await act(async () => {
    fake.emit({
      v: 1,
      type: 'agents.changed',
      hostId: 'h1',
      sessions: [summary({ status: 'attention' }), summary({ sessionId: 's2', status: 'working' })],
      available: ['claude'],
    })
  })
  expect(screen.getByText('Needs you 1')).toBeTruthy()
  expect(screen.getByRole('tab', { name: /Agents/ }).textContent).toContain('2')
})

const mem = (id: string, name: string, over: Partial<Member> = {}): Member => ({
  id,
  name,
  color: '#D0694A',
  role: 'Release manager',
  engine: 'claude',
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
  memberIds: ['m1', 'm2', 'm3'],
  leadId: 'm1',
  defaultSpace: null,
  pickUp: 'label',
  workflow: 'review',
  createdAt: 1,
  ...over,
})

test('teams list members with status from their sessions, others stay below', () => {
  const opened: string[] = []
  const edited: string[] = []
  const attached: string[] = []
  const flows: string[] = []
  render(
    <I18nProvider lang="en">
      <AgentsPanel
        hosts={[connectedHost()]}
        agents={{
          h1: [
            summary({ sessionId: 's1', status: 'attention', lastMessage: 'Allow pnpm test?' }),
            summary({ sessionId: 's2', status: 'working', title: 'Loose session' }),
          ],
        }}
        teams={[team()]}
        members={[
          mem('m1', '서하', { session: { hostId: 'h1', worktreeId: 'w', sessionId: 's1' } }),
          mem('m2', '태오', { engine: 'codex', session: { hostId: 'h1', worktreeId: 'w', sessionId: 'gone' } }),
          mem('m3', '하린'),
        ]}
        onAttach={(h, s) => attached.push(`${h}/${s}`)}
        onMember={(id) => opened.push(id)}
        onEditMember={(id) => edited.push(id)}
        onTeamWorkflow={(id) => flows.push(`team:${id}`)}
        onMemberWorkflow={(id) => flows.push(`member:${id}`)}
      />
    </I18nProvider>,
  )
  const release = screen.getByRole('group', { name: 'Release' })
  fireEvent.click(within(release).getByRole('button', { name: 'Release workflow' }))
  fireEvent.click(within(release).getAllByRole('button', { name: 'Agent workflow' })[0]!)
  expect(flows).toEqual([`team:${team().id}`, 'member:m1'])
  expect(within(release).getByText('3')).toBeTruthy()
  const seoha = within(release).getByRole('button', { name: /^서하/ })
  expect(seoha.textContent).toContain('Needs you')
  expect(within(seoha).getByText('Allow pnpm test?').style.color).toBe('var(--redtext)')
  expect(within(seoha).getByText('서').getAttribute('style')).toContain('rgb(208, 105, 74)')
  expect(within(release).getByRole('button', { name: /^태오/ }).textContent).toContain('Idle')
  expect(within(release).getByText('★')).toBeTruthy()
  fireEvent.click(seoha)
  fireEvent.click(within(release).getAllByRole('button', { name: 'Member settings' })[1]!)
  expect(opened).toEqual(['m1'])
  expect(edited).toEqual(['m2'])
  // 팀원에 묶이지 않은 세션은 Other sessions 아래 기기별로.
  const others = screen.getByRole('group', { name: 'MacBook' })
  expect(within(others).queryByText('Allow pnpm test?')).toBeNull()
  fireEvent.click(within(others).getByText('Loose session'))
  expect(attached).toEqual(['h1/s2'])
  fireEvent.click(within(release).getByRole('button', { name: /Release/, expanded: true }))
  expect(within(release).queryByRole('button', { name: /^서하/ })).toBeNull()
})

test('needs-you pill opens the first session that needs you', async () => {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createKrillStore(fake.client)
  render(
    <I18nProvider lang="en">
      <App store={store} version="0" renderTab={() => null} />
    </I18nProvider>,
  )
  await flush()
  await act(async () => {
    fake.emit({
      v: 1,
      type: 'agents.changed',
      hostId: 'h1',
      sessions: [summary({ sessionId: 's9', status: 'attention', title: 'Review PR' })],
      available: ['claude'],
    })
  })
  fireEvent.click(screen.getByRole('button', { name: 'Needs you 1' }))
  expect(store.get().tabs[0]).toMatchObject({ kind: 'agent', sessionId: 's9' })
})

test('members on no team still show under No team', () => {
  const edited: string[] = []
  render(
    <I18nProvider lang="en">
      <AgentsPanel
        hosts={[connectedHost()]}
        agents={{}}
        teams={[]}
        members={[mem('m9', '보라')]}
        onAttach={() => {}}
        onMember={() => {}}
        onEditMember={(id) => edited.push(id)}
      />
    </I18nProvider>,
  )
  const loose = screen.getByRole('group', { name: 'No team' })
  fireEvent.click(within(loose).getByRole('button', { name: 'Member settings' }))
  expect(edited).toEqual(['m9'])
})

test('브라우저 공간을 쓰는 세션과 팀원 줄에서 공간을 연다', () => {
  const opened: string[] = []
  const m = {
    id: 'm1',
    name: '서하',
    color: '#D0694A',
    role: '',
    engine: 'claude',
    personality: DEFAULT_PERSONALITY,
    instructions: '',
    createdAt: 1,
    session: { hostId: 'h1', worktreeId: 'w', sessionId: 's2' },
  } satisfies Member
  const space = (id: string, sessionId: string, state: 'agent' | 'waiting' = 'agent') => ({
    id,
    name: id,
    state,
    running: false,
    pages: [],
    session: { hostId: 'h1', sessionId },
  })
  render(
    <I18nProvider lang="ko">
      <AgentsPanel
        hosts={[connectedHost()]}
        agents={{ h1: [summary({ title: '조사' }), summary({ sessionId: 's2' }), summary({ sessionId: 's3' })] }}
        teams={[]}
        members={[m]}
        spaces={[space('a', 's1'), space('b', 's2'), space('c', 's2', 'waiting')]}
        onSpace={(id) => opened.push(id)}
        onAttach={() => opened.push('세션')}
        onMember={() => opened.push('팀원')}
        onEditMember={() => undefined}
      />
    </I18nProvider>,
  )
  const open = screen.getAllByRole('button', { name: '브라우저 공간 열기' })
  expect(open).toHaveLength(2)
  for (const b of open) fireEvent.click(b)
  // 답이 필요한 공간을 먼저 연다.
  expect(opened.toSorted()).toEqual(['a', 'c'])
})
