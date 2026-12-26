import {
  DEFAULT_PERSONALITY,
  workflowTemplate,
  type Member,
  type Team,
  type Workflow,
  type WorkflowRun,
} from '@pitter/protocol'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { createPitterStore } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'
import { TeamsScreen } from '../src/mobile/TeamsScreen.js'
import { WorkflowScreen } from '../src/mobile/WorkflowScreen.js'
import { fakeClient } from './fake-client.js'

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))
const member = (id: string, name: string): Member => ({
  id,
  name,
  color: '#D0694A',
  role: '',
  engine: 'claude',
  personality: DEFAULT_PERSONALITY,
  instructions: '',
  createdAt: 1,
})
const members = [member('m1', '서하'), member('m2', '태오'), member('m3', '하린')]
const team: Team = {
  id: 't1',
  name: 'Release',
  color: 'purple',
  owns: '',
  memberIds: ['m1', 'm2', 'm3'],
  leadId: 'm1',
  defaultSpace: null,
  pickUp: 'label',
  workflow: 'release',
  createdAt: 1,
}
const wf: Workflow = {
  id: 'w1',
  scope: 'team',
  ownerId: 't1',
  on: true,
  updatedAt: 1,
  ...workflowTemplate('team', 'release', members),
}
const run: WorkflowRun = {
  id: 'r10',
  workflowId: 'w1',
  number: 10,
  trigger: 'PIT-40 · status',
  ticketId: null,
  status: 'waiting',
  steps: { n1: 'done', n2: 'done', n6: 'waiting' },
  need: { nodeId: 'n6', prompt: 'Approve the release?', options: ['Approve', 'Reject'] },
  startedAt: 1,
}

function setup() {
  const p = {
    onSave: vi.fn(async () => {}),
    onOn: vi.fn(async () => {}),
    onTest: vi.fn(async () => {}),
    onDecide: vi.fn(async () => {}),
    onOwner: vi.fn(),
    onClose: vi.fn(),
  }
  render(
    <I18nProvider lang="en">
      <WorkflowScreen workflow={wf} runs={[run]} teams={[team]} members={members} {...p} />
    </I18nProvider>,
  )
  return p
}

test('단계 목록은 트리거부터 순서대로, 실행 배지와 되돌림 메모를 보인다', () => {
  setup()
  const dlg = screen.getByRole('dialog', { name: 'Release pipeline' })
  expect(within(dlg).getByText('Release workflow · On')).toBeTruthy()
  const steps = within(dlg).getAllByRole('listitem')
  expect(steps.map((s) => s.querySelector('[data-title]')?.textContent)).toEqual([
    'Ticket status changed',
    'Assign to 서하',
    'Parallel',
    'Assign to 태오',
    'Assign to 하린',
    'Human check',
    'Open PR and tag',
    'Notify phone',
  ])
  expect(within(steps[1]!).getByText('Done')).toBeTruthy()
  expect(within(steps[5]!).getByText('Needs you')).toBeTruthy()
  expect(within(steps[5]!).getByText('Reject → Assign to 서하')).toBeTruthy()
  expect(within(dlg).getByText('Free-form node editing is on desktop')).toBeTruthy()
})

test('Test·결정·범위 바꾸기', () => {
  const p = setup()
  fireEvent.click(screen.getByRole('button', { name: 'Test' }))
  expect(p.onTest).toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
  expect(p.onDecide).toHaveBeenCalledWith('r10', 'Approve')
  fireEvent.click(screen.getByRole('button', { name: 'Bot' }))
  expect(p.onOwner).toHaveBeenCalledWith('member', 'm1')
  fireEvent.click(screen.getByRole('checkbox', { name: 'On' }))
  expect(p.onOn).toHaveBeenCalledWith(false)
})

test('+ Add step은 종류를 골라 마지막 단계 뒤에 잇는다', async () => {
  const p = setup()
  fireEvent.click(screen.getByRole('button', { name: '+ Add step' }))
  fireEvent.click(screen.getByRole('button', { name: 'Phone alert' }))
  await flush()
  const saved = (p.onSave.mock.calls[0] as unknown as [Workflow])[0]
  const added = saved.nodes.at(-1)!
  expect(added.kind).toBe('action.notify')
  expect(saved.edges.at(-1)).toMatchObject({ from: 'n8', to: added.id })
})

test('Teams 화면의 Workflow 버튼이 팀 워크플로우를 연다', async () => {
  const fake = fakeClient()
  fake.teams.teams = [team]
  fake.teams.members = members
  const store = createPitterStore(fake.client)
  store.start()
  await flush()
  render(
    <I18nProvider lang="en">
      <TeamsScreen store={store} onOpen={() => {}} onSettings={() => {}} onTab={() => {}} />
    </I18nProvider>,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Workflow' }))
  await flush()
  expect(fake.workflowCalls).toEqual(['ensure:team:t1'])
  expect(screen.getByRole('dialog', { name: 'Release pipeline' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Back' }))
  expect(screen.queryByRole('dialog', { name: 'Release pipeline' })).toBeNull()
})

test.each([
  ['review', '티켓 검토', '진행 중으로 이동할 때', '서하에게 전달'],
  ['release', '릴리스 진행', '릴리스 노트 초안 작성', '릴리스 승인 필요'],
  ['blank', '새 워크플로우', '직접 실행', '직접 실행합니다.'],
] as const)('한국어 모바일 기본 템플릿 %s의 이름과 설명을 번역한다', (kind, name, one, two) => {
  const workflow = { ...wf, ...workflowTemplate('team', kind, members) }
  const call = vi.fn()
  render(
    <I18nProvider lang="ko">
      <WorkflowScreen
        workflow={workflow}
        runs={[]}
        teams={[team]}
        members={members}
        onSave={call}
        onOn={call}
        onTest={call}
        onDecide={call}
        onOwner={call}
        onClose={call}
      />
    </I18nProvider>,
  )
  const dlg = screen.getByRole('dialog', { name })
  expect(dlg.textContent).toContain(one)
  expect(dlg.textContent).toContain(two)
})
