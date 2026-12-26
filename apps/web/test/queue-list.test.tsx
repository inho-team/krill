import type { AgentQueue, ClientMessage, QueuedMessage } from '@pitter/protocol'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { AgentPane } from '../src/agent/AgentPane.js'
import { createPitterStore, type AgentTab } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'
import { connectedHost, fakeClient, sampleTree, summary } from './fake-client.js'

const card = (id: string, more: Partial<QueuedMessage> = {}): QueuedMessage => ({
  id,
  text: `Text ${id}`,
  version: `${id}-1`,
  state: 'waiting',
  held: false,
  editable: true,
  ...more,
})

async function setup(first: AgentQueue, mobile = false) {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  store.start()
  fake.emit({ v: 1, type: 'agents.changed', hostId: 'h1', sessions: [summary()], available: ['claude'] })
  store.attachAgent('h1', 's1')
  render(
    <I18nProvider lang="ko">
      <AgentPane store={store} tab={store.get().tabs[0] as AgentTab} active mobile={mobile} />
    </I18nProvider>,
  )
  const at = { v: 1, hostId: 'h1', sessionId: 's1' } as const
  await act(async () => fake.emit({ ...at, type: 'agent.snapshot', items: [], working: true, queue: first }))
  const show = (messages: QueuedMessage[], paused = false) =>
    act(async () =>
      fake.emit({ ...at, type: 'agent.items', items: [], removed: [], queue: { messages, paused, movable: true } }),
    )
  const sent = () =>
    fake.sent.filter((m): m is Extract<ClientMessage, { type: 'agent.queue' }> => m.type === 'agent.queue')
  const reply = (code?: 'request_gone' | 'conflict' | 'outcome_unknown') =>
    act(async () => {
      const { reqId } = sent().at(-1)!
      fake.emit(code ? { v: 1, type: 'error', reqId, code, message: code } : { v: 1, type: 'agent.done', reqId })
    })
  return { fake, show, sent, reply }
}
const list = () => [...document.querySelectorAll('[data-queued]')].map((e) => e.getAttribute('data-queued'))
const of = (id: string) => within(document.querySelector<HTMLElement>(`[data-queued="${id}"]`)!)
const press = (id: string, name: string) => fireEvent.click(of(id).getByRole('button', { name }))
const composer = () => document.querySelector<HTMLTextAreaElement>('[data-composer] textarea')!
const rewrite = (id: string, value: string) => {
  press(id, '고치기')
  fireEvent.change(of(id).getByRole('textbox'), { target: { value } })
}

test('cards appear in the order sent, and collapse past three', async () => {
  const { show } = await setup({ messages: [card('a', { files: ['a.png'] }), card('b')], paused: false })
  expect(list()).toEqual(['a', 'b'])
  expect(of('a').getByText('a.png')).toBeTruthy()
  await show([card('b'), card('c'), card('d'), card('e')])
  expect(list()).toEqual(['b', 'c', 'd'])
  fireEvent.click(screen.getByRole('button', { name: '1개 더 보기' }))
  expect(list()).toEqual(['b', 'c', 'd', 'e'])
  await show([])
  expect(document.querySelector('[data-queue]')).toBeNull()
})

test('an update without a queue does not remove the cards', async () => {
  const { fake } = await setup({ messages: [card('a')], paused: false })
  await act(async () =>
    fake.emit({ v: 1, type: 'agent.items', hostId: 'h1', sessionId: 's1', items: [], removed: [], working: true }),
  )
  expect(list()).toEqual(['a'])
})

test('remove waits until it disappears from the list', async () => {
  const { show, sent, reply } = await setup({ messages: [card('a'), card('b')], paused: false })
  press('a', '빼기')
  expect(sent().at(-1)?.action).toEqual({ op: 'remove', messageId: 'a' })
  await reply()
  expect(list()).toEqual(['a', 'b'])
  expect(of('a').getByRole<HTMLButtonElement>('button', { name: '빼기' }).disabled).toBe(true)
  expect(of('b').getByRole<HTMLButtonElement>('button', { name: '빼기' }).disabled).toBe(false)
  await show([card('b')])
  expect(list()).toEqual(['b'])
})

test('an unknown result is reported and can be pressed again; if already delivered, the composer is told', async () => {
  const { reply } = await setup({ messages: [card('a')], paused: false })
  press('a', '지금 보내기')
  await reply('outcome_unknown')
  expect(of('a').getByRole('alert').textContent).toMatch(/알 수 없어요/)
  press('a', '지금 보내기')
  await reply('request_gone')
  expect(screen.getByRole('alert').textContent).toMatch(/이미 전달됐거나/)
})

test('an edit is sent with the version first seen, and cancelling keeps the original text', async () => {
  const { sent, reply, show } = await setup({ messages: [card('a')], paused: false })
  rewrite('a', 'other text')
  fireEvent.click(of('a').getByRole('button', { name: '취소' }))
  expect(of('a').getByText('Text a')).toBeTruthy()
  expect(sent()).toHaveLength(0)
  rewrite('a', 'edited text')
  fireEvent.keyDown(of('a').getByRole('textbox'), { key: 'Enter', isComposing: true })
  expect(sent()).toHaveLength(0)
  fireEvent.keyDown(of('a').getByRole('textbox'), { key: 'Enter' })
  expect(sent().at(-1)?.action).toEqual({ op: 'edit', messageId: 'a', version: 'a-1', text: 'edited text' })
  await show([card('a', { text: 'edited text', version: 'a-2' })])
  await reply()
  expect(of('a').getByText('edited text')).toBeTruthy()
  expect(of('a').queryByRole('textbox')).toBeNull()
  expect(composer().value).toBe('')
})

test('if delivered while being edited, the text moves to the composer', async () => {
  const { show } = await setup({ messages: [card('a')], paused: false })
  fireEvent.change(composer(), { target: { value: 'written first' } })
  rewrite('a', 'being edited')
  await show([])
  expect(composer().value).toBe('written first\nbeing edited')
  expect(screen.getByRole('alert').textContent).toMatch(/입력창으로 옮겼어요/)
})

test('if delivered while saving, moves the text only once after seeing the result', async () => {
  const { show, reply } = await setup({ messages: [card('a')], paused: false })
  rewrite('a', 'edited text')
  fireEvent.click(of('a').getByRole('button', { name: '저장' }))
  await show([])
  expect(composer().value).toBe('')
  await reply('request_gone')
  expect(composer().value).toBe('edited text')
})

test('if another screen edited it first, does not overwrite and moves the text', async () => {
  const { show, reply, sent } = await setup({ messages: [card('a')], paused: false })
  rewrite('a', 'my text')
  await show([card('a', { text: 'their text', version: 'a-2' })])
  fireEvent.click(of('a').getByRole('button', { name: '저장' }))
  expect(sent().at(-1)?.action).toMatchObject({ version: 'a-1' })
  await reply('conflict')
  expect(of('a').getByText('their text')).toBeTruthy()
  expect(composer().value).toBe('my text')
})

test('a paused queue can resume, and the button works again when it pauses again', async () => {
  const { show, sent, reply } = await setup({ messages: [card('a')], paused: true })
  const resume = () => screen.getByRole<HTMLButtonElement>('button', { name: '이어 보내기' })
  fireEvent.click(resume())
  expect(sent().at(-1)?.action).toEqual({ op: 'resume' })
  await reply()
  expect(resume().disabled).toBe(true)
  await show([card('a')], false)
  expect(screen.queryByRole('button', { name: '이어 보내기' })).toBeNull()
  await show([card('a')], true)
  expect(resume().disabled).toBe(false)
})

test('messages that cannot be edited have no edit, and phones gather the actions in one menu', async () => {
  await setup({ messages: [card('a', { editable: false, held: true })], paused: false }, true)
  expect(of('a').queryByRole('button', { name: '빼기' })).toBeNull()
  press('a', '메시지 동작')
  expect(of('a').getByRole('button', { name: '빼기' })).toBeTruthy()
  expect(of('a').queryByRole('button', { name: '고치기' })).toBeNull()
  expect(of('a').getByText(/저절로 보내지 않아요/)).toBeTruthy()
})

test('on desktop only Send shows text, and every button keeps its name and tooltip', async () => {
  await setup({ messages: [card('a')], paused: false })
  for (const name of ['지금 보내기', '고치기', '빼기']) {
    const button = of('a').getByRole('button', { name })
    expect(button.textContent).toBe(name === '지금 보내기' ? '보내기' : '')
    expect(button.title).toBe(name)
  }
})

const grip = (id: string) => of(id).getByRole('button', { name: '순서 바꾸기' })

test('arrow keys on the handle move it, the new order shows before the device accepts it, and focus follows', async () => {
  const cards = [card('a'), card('b'), card('c'), card('d')]
  const { sent, reply, show } = await setup({ messages: cards, paused: false, movable: true })
  grip('c').focus()
  fireEvent.keyDown(grip('c'), { key: 'ArrowDown' })
  expect(sent().at(-1)?.action).toEqual({ op: 'move', messageId: 'c', side: 'after', anchorId: 'd' })
  // Moving into the collapsed part expands it.
  expect(list()).toEqual(['a', 'b', 'd', 'c'])
  expect(document.activeElement).toBe(grip('c'))
  // Does not send again before the earlier result arrives.
  fireEvent.keyDown(grip('c'), { key: 'ArrowUp' })
  expect(sent()).toHaveLength(1)
  await reply()
  await show([cards[0]!, cards[1]!, cards[3]!, cards[2]!])
  expect(list()).toEqual(['a', 'b', 'd', 'c'])
  fireEvent.keyDown(grip('a'), { key: 'ArrowUp' })
  expect(sent()).toHaveLength(1)
})

test('dragging moves it, and if the list changed meanwhile it reverts and says so', async () => {
  const { sent, reply } = await setup({ messages: [card('a'), card('b'), card('c')], paused: false, movable: true })
  const dataTransfer = { types: ['application/x-pitter-queue'], setData: () => {}, setDragImage: () => {} }
  const row = (id: string) => document.querySelector(`[data-queued="${id}"]`)!
  // In jsdom every row has height 0, so it is always the lower half.
  fireEvent.dragStart(grip('a'), { dataTransfer })
  fireEvent.dragOver(row('b'), { dataTransfer, clientY: 1 })
  fireEvent.drop(row('b'), { dataTransfer })
  expect(sent().at(-1)?.action).toEqual({ op: 'move', messageId: 'a', side: 'after', anchorId: 'b' })
  expect(list()).toEqual(['b', 'a', 'c'])
  await reply('conflict')
  expect(list()).toEqual(['a', 'b', 'c'])
  expect(screen.getByRole('alert').textContent).toMatch(/옮기지 못했어요/)
})

test('devices that cannot reorder and queues with a single item have no handle', async () => {
  const { show } = await setup({ messages: [card('a'), card('b')], paused: false })
  expect(of('a').queryByRole('button', { name: '순서 바꾸기' })).toBeNull()
  await show([card('a')])
  expect(of('a').queryByRole('button', { name: '순서 바꾸기' })).toBeNull()
})

test('while working, the same button sends the draft, and a second click does not stop', async () => {
  const { fake } = await setup({ messages: [], paused: false })
  const stop = () => screen.getByRole('button', { name: /정지/ })
  const primary = stop()
  fireEvent.change(composer(), { target: { value: 'next task' } })
  expect(screen.queryByRole('button', { name: /정지/ })).toBeNull()
  expect(screen.getByRole('button', { name: '보내기' })).toBe(primary)
  fireEvent.click(primary, { detail: 1 })
  expect(fake.sent.at(-1)).toMatchObject({ type: 'agent.send', text: 'next task' })
  expect(stop()).toBe(primary)
  fireEvent.click(primary, { detail: 2 })
  expect(fake.sent.some((m) => m.type === 'agent.stop')).toBe(false)
  fireEvent.click(primary, { detail: 1 })
  expect(fake.sent.at(-1)?.type).toBe('agent.stop')
})

test('in the composer, ignores Esc during composition or while held, and a fresh press keeps the draft and stops', async () => {
  const { fake } = await setup({ messages: [], paused: false })
  fireEvent.change(composer(), { target: { value: 'next task' } })
  fireEvent.keyDown(composer(), { key: 'Escape', isComposing: true })
  fireEvent.keyDown(composer(), { key: 'Escape', repeat: true })
  expect(fake.sent.some((m) => m.type === 'agent.stop')).toBe(false)
  fireEvent.keyDown(composer(), { key: 'Escape' })
  expect(fake.sent.at(-1)?.type).toBe('agent.stop')
  expect(composer().value).toBe('next task')
})

test('marks once before the first answer received while on another tab', async ({ onTestFinished }) => {
  const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  onTestFinished(() => {
    focus.mockRestore()
  })
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  store.start()
  fake.emit({ v: 1, type: 'agents.changed', hostId: 'h1', sessions: [summary()], available: ['claude'] })
  store.attachAgent('h1', 's1')
  const pane = (active: boolean) => (
    <I18nProvider lang="ko">
      <AgentPane store={store} tab={store.get().tabs[0] as AgentTab} active={active} />
    </I18nProvider>
  )
  const { rerender } = render(pane(true))
  const at = { v: 1, hostId: 'h1', sessionId: 's1' } as const
  const reply = (id: string) => ({ id, kind: 'assistant' as const, revision: 1, text: id })
  await act(async () => fake.emit({ ...at, type: 'agent.snapshot', items: [reply('before')], working: true }))
  rerender(pane(false))
  await act(async () =>
    fake.emit({ ...at, type: 'agent.items', items: [reply('first'), reply('second')], removed: [] }),
  )
  rerender(pane(true))
  expect(screen.getByText('새 메시지').nextElementSibling?.textContent).toBe('first')
  rerender(pane(false))
  rerender(pane(true))
  expect(screen.queryByText('새 메시지')).toBeNull()
})

test('the alternate send key sends right away only once, and in an empty composer only the first queued message once', async () => {
  const { fake, sent, show } = await setup({ messages: [card('a'), card('b')], paused: false })
  const key = { key: 'Enter', ctrlKey: true }
  fireEvent.change(composer(), { target: { value: 'now' } })
  fireEvent.keyDown(composer(), { ...key, repeat: true })
  fireEvent.keyDown(composer(), { ...key, keyCode: 229 })
  expect(fake.sent.some((m) => m.type === 'agent.send')).toBe(false)
  fireEvent.keyDown(composer(), key)
  expect(fake.sent.at(-1)).toMatchObject({ type: 'agent.send', text: 'now', immediate: true })
  fireEvent.keyDown(composer(), key)
  fireEvent.keyDown(composer(), key)
  expect(sent().map((m) => m.action)).toEqual([{ op: 'send', messageId: 'a' }])
  await show([card('b')])
  fireEvent.keyDown(composer(), { ...key, repeat: true })
  expect(sent()).toHaveLength(1)
  fireEvent.change(composer(), { target: { value: 'keep this' } })
  fireEvent.keyDown(composer(), { ...key, shiftKey: true })
  expect(sent().at(-1)?.action).toEqual({ op: 'send', messageId: 'b' })
  expect(composer().value).toBe('keep this')
})

test('when the first message cannot be sent with the shortcut, the next is not sent either', async () => {
  const { show, sent } = await setup({ messages: [], paused: false })
  const key = { key: 'Enter', ctrlKey: true }
  for (const props of [
    { held: true },
    { state: 'returned' },
    { command: true },
    { automationRun: true },
    { targetAgent: 'codex' },
  ] as const) {
    await show([card('a', props), card('b')])
    fireEvent.keyDown(composer(), key)
    fireEvent.keyDown(composer(), { ...key, shiftKey: true })
    expect(sent()).toHaveLength(0)
  }
  await show([card('a', { targetAgent: 'claude' })], true)
  fireEvent.keyDown(composer(), key)
  expect(sent().at(-1)?.action).toEqual({ op: 'send', messageId: 'a' })
})

test('does not send commands or automatic runs while working, and switches the agent only when next in line', async () => {
  const messages = [
    card('a', { held: true }),
    card('b', { targetAgent: 'codex' }),
    card('c', { command: true }),
    card('d', { automationRun: true }),
    card('e', { targetAgent: 'codex' }),
  ]
  const { fake } = await setup({ messages, paused: false })
  fireEvent.click(screen.getByRole('button', { name: '2개 더 보기' }))
  expect(of('a').getByRole('button', { name: '지금 보내기' })).toBeTruthy()
  expect(of('b').getByRole('button', { name: '작업을 중단하고 보내기' })).toBeTruthy()
  for (const id of ['c', 'd', 'e']) expect(of(id).queryByRole('button', { name: /보내기/ })).toBeNull()
  await act(async () =>
    fake.emit({ v: 1, type: 'agent.items', hostId: 'h1', sessionId: 's1', items: [], removed: [], working: false }),
  )
  for (const id of ['b', 'c', 'd', 'e']) expect(of(id).getByRole('button', { name: '지금 보내기' })).toBeTruthy()
})
