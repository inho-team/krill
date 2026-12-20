import type { AgentItem } from '@krill/protocol'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import { createKrillStore, useKrill, type AgentTab } from '../src/api/store.js'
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

async function setup(working = false) {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createKrillStore(fake.client)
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
    fake.emit({ v: 1, type: 'agent.snapshot', hostId: 'h1', sessionId: 's1', items, working })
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
  expect(fake.sent.at(-1)).toMatchObject({ type: 'agent.approve', itemId: 'p1', revision: 3, optionId: 'reject' })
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
  const store = createKrillStore(fake.client)
  store.start()
  store.startAgent({ hostId: 'h1', worktreeId: 'wt-main' }, 'claude')
  const Pane = () => {
    const tab = useKrill(store, (s) => s.tabs[0]) as AgentTab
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
