import type { AgentItem } from '@pitter/protocol'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import { createPitterStore, usePitter, type AgentTab } from '../src/api/store.js'
import { AgentItems } from '../src/agent/AgentItems.js'
import { groupTools } from '../src/agent/ToolLines.js'
import { AgentPane } from '../src/agent/AgentPane.js'
import { I18nProvider } from '../src/i18n/index.js'
import { connectedHost, fakeClient, sampleTree, summary } from './fake-client.js'

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))

const items: AgentItem[] = [
  { id: 'u1', revision: 1, kind: 'user', text: 'List the plans' },
  { id: 'a1', revision: 1, kind: 'assistant', text: 'Four plans landed.' },
  { id: 't1', revision: 2, kind: 'tool', tool: { name: 'Bash', input: 'git log v0.3.0..v0.3.1', state: 'completed' } },
  {
    id: 'p1',
    revision: 3,
    kind: 'approval',
    approval: {
      title: 'Run rm -rf build?',
      detail: 'rm -rf build',
      state: 'pending',
      options: [
        { id: 'allow', label: 'Allow', intent: 'allow' },
        { id: 'reject', label: 'Reject', intent: 'reject' },
      ],
    },
  },
  { id: 'x1', revision: 1, kind: 'unknown', label: 'orca-card' },
]

async function setup(working = false, initialItems = items) {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  store.start()
  fake.emit({ v: 1, type: 'agents.changed', hostId: 'h1', sessions: [summary()], available: ['claude'] })
  store.attachAgent('h1', 's1')
  const tab = store.get().tabs[0] as AgentTab
  render(
    <I18nProvider lang="en">
      <AgentPane store={store} tab={tab} active />
    </I18nProvider>,
  )
  await flush()
  await act(async () => {
    fake.emit({ v: 1, type: 'agent.snapshot', hostId: 'h1', sessionId: 's1', items: initialItems, working })
  })
  return { fake, store }
}

test('renders user bubble, assistant text, tool card, approval buttons', async () => {
  const { fake } = await setup()
  expect(screen.getByText('List the plans')).toBeTruthy()
  expect(screen.getByText('Four plans landed.')).toBeTruthy()
  expect(screen.getByText('git log v0.3.0..v0.3.1')).toBeTruthy()
  expect(screen.getByText('Done')).toBeTruthy()
  expect(screen.getByText('Run rm -rf build?')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Reject' }))
  fireEvent.click(screen.getByRole('button', { name: 'Allow' }))
  expect(fake.sent.filter((m) => m.type === 'agent.approve')).toHaveLength(1)
  expect(fake.sent.at(-1)).toMatchObject({ type: 'agent.approve', itemId: 'p1', revision: 3, optionId: 'reject' })
})

test('이어진 도구는 묶고, 답이나 승인이 끼면 끊는다', () => {
  const tool = (id: string): AgentItem => ({
    id,
    revision: 1,
    kind: 'tool',
    tool: { name: 'Bash', input: id, state: 'completed' },
  })
  const say = (id: string, kind: AgentItem['kind']): AgentItem => ({ id, revision: 1, kind, text: id })
  const turn = (id: string, label: string): AgentItem => ({ id, revision: 1, kind: 'turn', label })
  const ids = (list: AgentItem[]) => groupTools(list).map((r) => (Array.isArray(r) ? r.map((i) => i.id) : r.id))
  expect(ids([say('r1', 'reasoning'), tool('a'), say('r2', 'reasoning'), tool('b'), say('r3', 'reasoning')])).toEqual([
    'r1',
    ['a', 'r2', 'b'],
    'r3',
  ])
  expect(ids([tool('a'), say('x', 'assistant'), tool('b')])).toEqual(['a', 'x', 'b'])
  expect(ids([tool('a'), turn('ok', 'completed'), tool('b')])).toEqual([['a', 'ok', 'b']])
  // 실패한 턴은 사람이 알아야 하므로 묶음 속에 숨기지 않는다.
  expect(ids([tool('a'), turn('bad', 'failed'), tool('b')])).toEqual(['a', 'bad', 'b'])
})

test('일하는 중에는 접힌 묶음이 지금 도는 도구를 보인다', () => {
  const run = (state: 'running' | 'completed'): AgentItem[] => [
    { id: 'a', revision: 1, kind: 'tool', tool: { name: 'Bash', input: 'pnpm lint', state: 'completed' } },
    { id: 'b', revision: 1, kind: 'tool', tool: { name: 'Bash', input: 'pnpm test', state } },
  ]
  const ui = (state: 'running' | 'completed') => (
    <I18nProvider lang="ko">
      <AgentItems
        items={run(state)}
        working={state === 'running'}
        onApprove={() => undefined}
        onAnswer={async () => 'sent'}
      />
    </I18nProvider>
  )
  const r = render(ui('running'))
  expect(r.getByText('pnpm test')).toBeTruthy()
  expect(r.queryByText('pnpm lint')).toBeNull()
  r.rerender(ui('completed'))
  expect(r.queryByText('pnpm test')).toBeNull()
  expect(r.getByText('도구 2개 사용')).toBeTruthy()
})

test('enter sends and shift-enter adds line', async () => {
  const { fake } = await setup()
  const box = screen.getByRole('textbox')
  fireEvent.change(box, { target: { value: 'next step' } })
  fireEvent.keyDown(box, { key: 'Enter', shiftKey: true })
  expect(fake.sent.some((m) => m.type === 'agent.send')).toBe(false)
  fireEvent.keyDown(box, { key: 'Enter' })
  expect(fake.sent.at(-1)).toMatchObject({ type: 'agent.send', hostId: 'h1', sessionId: 's1', text: 'next step' })
  expect((box as HTMLTextAreaElement).value).toBe('')
})

test('ignores enter while composing', async () => {
  const { fake } = await setup()
  const box = screen.getByRole('textbox')
  fireEvent.change(box, { target: { value: '한글' } })
  fireEvent.keyDown(box, { key: 'Enter', isComposing: true })
  fireEvent.keyDown(box, { key: 'Enter', keyCode: 229 })
  expect(fake.sent.some((m) => m.type === 'agent.send')).toBe(false)
})

test('shows stop while working', async () => {
  const { fake } = await setup(true)
  fireEvent.click(screen.getByRole('button', { name: 'Stop Claude Code' }))
  expect(fake.sent.at(-1)).toMatchObject({ type: 'agent.stop', hostId: 'h1', sessionId: 's1' })
  expect(screen.queryByRole('button', { name: 'Send' })).toBeNull()
})

test('unknown item is visible', async () => {
  await setup()
  expect(screen.getByText('Unknown item: orca-card')).toBeTruthy()
})

test('first message shows while the session is being created', async () => {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  store.start()
  store.startAgent({ hostId: 'h1', worktreeId: 'wt-main' }, 'claude')
  const Pane = () => {
    const tab = usePitter(store, (s) => s.tabs[0]) as AgentTab
    return <AgentPane store={store} tab={tab} active />
  }
  render(
    <I18nProvider lang="en">
      <Pane />
    </I18nProvider>,
  )
  const box = screen.getByRole('textbox')
  fireEvent.change(box, { target: { value: 'hello there' } })
  fireEvent.keyDown(box, { key: 'Enter' })
  expect(screen.getByText('hello there')).toBeTruthy()
})

test('답만 마크다운으로 꾸민다', async () => {
  const { fake } = await setup()
  const styled: AgentItem[] = [
    { id: 'u9', revision: 1, kind: 'user', text: '**내 글**' },
    { id: 'a9', revision: 1, kind: 'assistant', text: '**답**' },
  ]
  await act(async () => {
    fake.emit({ v: 1, type: 'agent.snapshot', hostId: 'h1', sessionId: 's1', items: styled, working: false })
  })
  expect(screen.getByText('**내 글**')).toBeTruthy()
  expect(screen.getByText('답').tagName).toBe('STRONG')
})

test('쓰이는 중인 그림 줄은 답이 끝난 뒤에만 글로 보인다', async () => {
  const { fake } = await setup(true)
  const show = (working: boolean) =>
    act(async () => {
      fake.emit({
        v: 1,
        type: 'agent.snapshot',
        hostId: 'h1',
        sessionId: 's1',
        working,
        items: [
          {
            id: 'a9',
            revision: 1,
            kind: 'assistant',
            text: '앞\n::orca-vis',
            parts: [
              { kind: 'text', text: '앞\n' },
              { kind: 'text', text: '::orca-vis', pending: true },
            ],
          },
        ],
      })
    })
  await show(true)
  expect(screen.getByText('앞')).toBeTruthy()
  expect(screen.queryByText('::orca-vis')).toBeNull()
  await show(false)
  expect(screen.getByText('::orca-vis')).toBeTruthy()
})

test('승인 실패 후 다시 선택할 수 있고 응답이 확정되면 기록에만 남는다', async () => {
  const { fake } = await setup()
  const reject = () => screen.getByRole('button', { name: 'Reject' }) as HTMLButtonElement
  fireEvent.click(reject())
  expect(reject().disabled).toBe(true)
  const message = fake.sent.at(-1)
  if (message?.type !== 'agent.approve' || !message.reqId) throw new Error()
  const reqId = message.reqId
  await act(async () => fake.emit({ v: 1, type: 'error', reqId, code: 'outcome_unknown', message: 'unknown' }))
  expect(reject().disabled).toBe(false)
  const approval = items.find((i) => i.id === 'p1')!.approval!
  const update = async (revision: number, state: 'pending' | 'resolved') =>
    act(async () =>
      fake.emit({
        v: 1,
        type: 'agent.items',
        hostId: 'h1',
        sessionId: 's1',
        items: [{ id: 'p1', revision, kind: 'approval', approval: { ...approval, state, selected: 'reject' } }],
        removed: [],
      }),
    )
  fireEvent.click(reject())
  await update(4, 'pending')
  expect(reject().disabled).toBe(false)
  await update(5, 'resolved')
  expect(screen.queryByRole('button', { name: 'Reject' })).toBeNull()
  expect(document.querySelector('.approval-dock')).toBeNull()
  expect(screen.getByText('Answered: Reject')).toBeTruthy()
})

test('빈 스냅샷을 받으면 연결 안내가 사라지고 새 글을 쓸 수 있다', async () => {
  await setup(false, [])
  expect(screen.queryByText('Connecting…')).toBeNull()
  expect(screen.getByText('Start the conversation below.')).toBeTruthy()
  expect(document.querySelector<HTMLTextAreaElement>('[data-composer] textarea')?.readOnly).toBe(false)
})

test('승인 대기 중에는 작성창에서 Esc를 눌러도 거절하거나 정지하지 않는다', async () => {
  const { fake } = await setup(true)
  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' })
  expect(fake.sent.filter((m) => m.type === 'agent.approve' || m.type === 'agent.stop')).toHaveLength(0)
})

test('작업 중 첫 Esc는 인용만 취소하고 다음 Esc가 작업을 정지한다', async () => {
  const { fake } = await setup(true, items.slice(0, 1))
  fireEvent.click(screen.getByRole('button', { name: 'Reply' }))
  const field = screen.getByRole('textbox')
  expect(document.querySelector('.chat-reply')).toBeTruthy()
  fireEvent.keyDown(field, { key: 'Escape' })
  expect(document.querySelector('.chat-reply')).toBeNull()
  expect(fake.sent.some((m) => m.type === 'agent.stop')).toBe(false)
  fireEvent.keyDown(field, { key: 'Escape' })
  expect(fake.sent.at(-1)?.type).toBe('agent.stop')
})
