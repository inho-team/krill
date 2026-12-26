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
import { I18nProvider } from '../src/i18n/index.js'
import { WorkflowEditor } from '../src/workflow/WorkflowEditor.js'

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
const teams: Team[] = [
  {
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
  },
]
const release: Workflow = {
  id: 'w1',
  scope: 'team',
  ownerId: 't1',
  on: true,
  updatedAt: 1,
  ...workflowTemplate('team', 'release', members),
}
const run = (over: Partial<WorkflowRun> = {}): WorkflowRun => ({
  id: 'r10',
  workflowId: 'w1',
  number: 10,
  trigger: 'PIT-40 · status',
  ticketId: 'k40',
  status: 'waiting',
  steps: { n1: 'done', n6: 'waiting' },
  need: { nodeId: 'n6', prompt: 'Approve the release?', options: ['Approve', 'Reject'] },
  startedAt: 1,
  ...over,
})

function setup(over: { lang?: 'ko' | 'en'; workflow?: Workflow; runs?: WorkflowRun[] } = {}) {
  const p = {
    onSave: vi.fn(async () => {}),
    onOn: vi.fn(async () => {}),
    onRun: vi.fn(async () => {}),
    onDecide: vi.fn(async () => {}),
    onCancelRun: vi.fn(async () => {}),
    onOwner: vi.fn(),
    onClose: vi.fn(),
  }
  render(
    <I18nProvider lang={over.lang ?? 'en'}>
      <WorkflowEditor
        workflow={over.workflow ?? release}
        runs={over.runs ?? [run()]}
        teams={teams}
        members={members}
        {...p}
      />
    </I18nProvider>,
  )
  return p
}

test('편집기는 이름·범위·노드·선 라벨을 보여 준다', () => {
  setup({ runs: [] })
  const dlg = screen.getByRole('dialog', { name: /Release pipeline/ })
  expect(within(dlg).getByRole('textbox', { name: 'Workflow name' })).toHaveProperty('value', 'Release pipeline')
  expect(within(dlg).getByRole('button', { name: 'Teams', pressed: true })).toBeTruthy()
  for (const title of ['Ticket status changed', 'Assign to 서하', 'Parallel', 'Human check', 'Notify phone'])
    expect(within(dlg).getByRole('button', { name: title })).toBeTruthy()
  expect(within(dlg).getByText('Reject')).toBeTruthy()
  expect(within(dlg).getByRole('checkbox', { name: 'On' })).toHaveProperty('checked', true)
})

test('팔레트로 노드를 더하면 Save가 켜지고 저장된 그래프에 들어간다', async () => {
  const p = setup()
  const save = screen.getByRole('button', { name: 'Save' })
  expect(save).toHaveProperty('disabled', true)
  fireEvent.click(screen.getByRole('button', { name: 'Add Condition (IF)' }))
  expect(screen.getByRole('button', { name: 'Condition (IF)' })).toBeTruthy()
  expect(save).toHaveProperty('disabled', false)
  fireEvent.click(save)
  await flush()
  const input = (p.onSave.mock.calls[0] as unknown as [{ name: string; nodes: { kind: string }[] }])[0]
  expect(input.name).toBe('Release pipeline')
  expect(input.nodes.map((n) => n.kind)).toContain('flow.condition')
})

test('노드를 고르면 속성을 고치고 다음 단계를 잇고 지울 수 있다', async () => {
  const p = setup()
  fireEvent.click(screen.getByRole('button', { name: 'Notify phone' }))
  const props = screen.getByRole('complementary', { name: 'Properties' })
  fireEvent.change(within(props).getByRole('textbox', { name: 'Title' }), { target: { value: 'Ping me' } })
  fireEvent.change(within(props).getByRole('textbox', { name: 'Message' }), {
    target: { value: 'Done {{ticket.key}}' },
  })
  fireEvent.change(within(props).getByRole('combobox', { name: 'Connect to' }), { target: { value: 'n1' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  await flush()
  const saved = (p.onSave.mock.calls[0] as unknown as [Workflow])[0]
  expect(saved.nodes.find((n) => n.id === 'n8')).toMatchObject({
    title: 'Ping me',
    config: { text: 'Done {{ticket.key}}' },
  })
  expect(saved.edges.some((e) => e.from === 'n8' && e.to === 'n1')).toBe(true)
  fireEvent.click(within(props).getByRole('button', { name: 'Delete step' }))
  expect(screen.queryByRole('button', { name: 'Ping me' })).toBeNull()
})

test('같은 선은 두 번 잇지 않는다', () => {
  setup()
  fireEvent.click(screen.getByRole('button', { name: 'Notify phone' }))
  const props = screen.getByRole('complementary', { name: 'Properties' })
  const options = within(within(props).getByRole('combobox', { name: 'Connect to' })).getAllByRole('option')
  // 자기 자신과 이미 이은 노드는 고를 수 없다(n7→n8은 들어오는 선이라 상관없다).
  expect(options.map((o) => o.getAttribute('value'))).not.toContain('n8')
})

test('실행 못 하는 노드가 있으면 On을 끄고 이유를 보이며, 팔레트 항목도 준비 중', () => {
  const pr = { id: 'p1', kind: 'trigger.pr' as const, title: 'PR opened', sub: '', x: 0, y: 0, config: {} }
  setup({ workflow: { ...release, on: false, nodes: [...release.nodes, pr] } })
  expect(screen.getByRole('checkbox', { name: 'On' })).toHaveProperty('disabled', true)
  expect(screen.getByText(/Not available yet: PR opened/)).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Add PR opened · review' })).toHaveProperty('disabled', true)
})

test('Recent runs: 사람 결정 버튼과 Test run', async () => {
  const p = setup({ runs: [run(), run({ id: 'r11', number: 11, status: 'done', steps: {} })] })
  const bar = screen.getByRole('region', { name: 'Recent runs' })
  expect(within(bar).getByText('#10')).toBeTruthy()
  expect(within(bar).getByText('#11')).toBeTruthy()
  fireEvent.click(within(bar).getByRole('button', { name: 'Reject' }))
  expect(p.onDecide).toHaveBeenCalledWith('r10', 'Reject')
  fireEvent.click(screen.getByRole('button', { name: 'Test run' }))
  expect(p.onRun).toHaveBeenCalled()
  fireEvent.click(screen.getByRole('checkbox', { name: 'On' }))
  expect(p.onOn).toHaveBeenCalledWith(false)
})

test('고친 채 닫으면 한 번 더 묻는다', () => {
  const p = setup()
  fireEvent.click(screen.getByRole('button', { name: 'Add Wait' }))
  fireEvent.click(screen.getByRole('button', { name: 'Close' }))
  expect(p.onClose).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }))
  expect(p.onClose).toHaveBeenCalled()
})

test('범위 세그먼트 Agent는 팀원 워크플로우로 바꾼다', () => {
  const p = setup()
  fireEvent.click(screen.getByRole('button', { name: 'Bot' }))
  expect(p.onOwner).toHaveBeenCalledWith('member', 'm1')
})

test('선 경로: 오른쪽은 가로, 아래는 세로, 위로 되돌림은 왼쪽 바깥으로', async () => {
  const { path } = await import('../src/workflow/Canvas.js')
  const at = (x: number, y: number) => ({
    id: 'a',
    kind: 'flow.parallel' as const,
    title: '',
    sub: '',
    x,
    y,
    config: {},
  })
  expect(path(at(0, 0), at(300, 0)).d).toBe('M200 32 C250 32 250 32 300 32')
  expect(path(at(300, 0), at(0, 150)).d.startsWith('M400 64')).toBe(true)
  expect(path(at(300, 300), at(300, 0)).d).toBe('M300 332 C250 332 250 32 300 32')
})

test('리뷰 6: 고친 채 소유자나 범위를 바꾸면 버릴지 먼저 묻는다', () => {
  const p = setup()
  fireEvent.click(screen.getByRole('button', { name: 'Add Wait' }))
  fireEvent.click(screen.getByRole('button', { name: 'Bot' }))
  expect(p.onOwner).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }))
  expect(p.onOwner).toHaveBeenCalledWith('member', 'm1')
  expect(p.onClose).not.toHaveBeenCalled()
})

test('영상 렌더 노드: 회차 파일과 게시본 여부를 정해 저장한다', async () => {
  const p = setup()
  fireEvent.click(screen.getByRole('button', { name: 'Add Render video' }))
  fireEvent.click(screen.getByRole('button', { name: 'Render video' }))
  const props = screen.getByRole('complementary', { name: 'Properties' })
  fireEvent.change(within(props).getByRole('textbox', { name: 'Episode file (episode.json)' }), {
    target: { value: '/v/{{ticket.key}}/episode.json' },
  })
  fireEvent.click(within(props).getByRole('checkbox', { name: 'Final copy without scene numbers' }))
  expect(within(props).getByRole('spinbutton', { name: 'Timeout (min)' })).toHaveProperty('value', '60')
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  await flush()
  const saved = (p.onSave.mock.calls[0] as unknown as [Workflow])[0]
  expect(saved.nodes.find((n) => n.kind === 'action.video')!.config).toEqual({
    episode: '/v/{{ticket.key}}/episode.json',
    final: true,
    timeoutMin: 60,
  })
})

test('예약 실행은 일정 식별자를 숨기고 승인 단추는 원래 값을 보낸다', () => {
  const p = setup({ lang: 'ko', runs: [run({ trigger: 'Calendar test-event' })] })
  expect(screen.getByText(/일정 예약 ·/)).toBeTruthy()
  expect(screen.queryByText(/test-event/)).toBeNull()
  expect(screen.getByRole('button', { name: '거절' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '승인' }))
  expect(p.onDecide).toHaveBeenCalledWith('r10', 'Approve')
})

test('빈 워크플로와 직접 실행 단계가 한국어로 열린다', () => {
  setup({ lang: 'ko', workflow: { ...release, ...workflowTemplate('team', 'blank', []) }, runs: [] })
  expect(screen.getByRole('dialog', { name: '새 워크플로우' })).toBeTruthy()
  expect(screen.getByRole('button', { name: '직접 실행' })).toBeTruthy()
})

test('기본 템플릿의 사용자 입력과 바꾸지 않은 원문을 저장할 때 보존한다', async () => {
  const workflow = structuredClone(release)
  workflow.name = 'My release'
  workflow.nodes[1]!.title = 'Assign to Morgan'
  workflow.nodes[1]!.sub = 'My notes'
  const p = setup({ lang: 'ko', workflow, runs: [] })
  expect(screen.getByRole('dialog', { name: 'My release' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Assign to Morgan' }).textContent).toContain('My notes')
  expect(screen.getByRole('button', { name: '사람 확인' })).toBeTruthy()
  fireEvent.change(screen.getByRole('textbox', { name: '워크플로우 이름' }), { target: { value: '개인 릴리스' } })
  fireEvent.click(screen.getByRole('button', { name: '저장' }))
  await flush()
  expect(p.onSave).toHaveBeenCalledWith(expect.objectContaining({ name: '개인 릴리스', nodes: workflow.nodes }))
})
