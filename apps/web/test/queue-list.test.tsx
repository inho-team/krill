import type { AgentQueue, ClientMessage, QueuedMessage } from '@pitter/protocol'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { AgentPane } from '../src/agent/AgentPane.js'
import { createPitterStore, type AgentTab } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'
import { connectedHost, fakeClient, sampleTree, summary } from './fake-client.js'

const card = (id: string, more: Partial<QueuedMessage> = {}): QueuedMessage => ({
  id,
  text: `글 ${id}`,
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

test('카드가 보낸 순서대로 보이고, 셋을 넘으면 접는다', async () => {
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

test('대기열이 없는 갱신은 카드를 지우지 않는다', async () => {
  const { fake } = await setup({ messages: [card('a')], paused: false })
  await act(async () =>
    fake.emit({ v: 1, type: 'agent.items', hostId: 'h1', sessionId: 's1', items: [], removed: [], working: true }),
  )
  expect(list()).toEqual(['a'])
})

test('빼기는 목록에서 사라질 때까지 기다린다', async () => {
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

test('결과를 모르면 알리고 다시 누를 수 있다. 이미 전달됐으면 입력창에 알린다', async () => {
  const { reply } = await setup({ messages: [card('a')], paused: false })
  press('a', '지금 보내기')
  await reply('outcome_unknown')
  expect(of('a').getByRole('alert').textContent).toMatch(/알 수 없어요/)
  press('a', '지금 보내기')
  await reply('request_gone')
  expect(screen.getByRole('alert').textContent).toMatch(/이미 전달됐거나/)
})

test('고치면 처음 본 판과 함께 보내고, 취소하면 원래 글이 남는다', async () => {
  const { sent, reply, show } = await setup({ messages: [card('a')], paused: false })
  rewrite('a', '다른 글')
  fireEvent.click(of('a').getByRole('button', { name: '취소' }))
  expect(of('a').getByText('글 a')).toBeTruthy()
  expect(sent()).toHaveLength(0)
  rewrite('a', '고친 글')
  fireEvent.keyDown(of('a').getByRole('textbox'), { key: 'Enter', isComposing: true })
  expect(sent()).toHaveLength(0)
  fireEvent.keyDown(of('a').getByRole('textbox'), { key: 'Enter' })
  expect(sent().at(-1)?.action).toEqual({ op: 'edit', messageId: 'a', version: 'a-1', text: '고친 글' })
  await show([card('a', { text: '고친 글', version: 'a-2' })])
  await reply()
  expect(of('a').getByText('고친 글')).toBeTruthy()
  expect(of('a').queryByRole('textbox')).toBeNull()
  expect(composer().value).toBe('')
})

test('고치는 사이 전달되면 쓰던 글을 입력창으로 옮긴다', async () => {
  const { show } = await setup({ messages: [card('a')], paused: false })
  fireEvent.change(composer(), { target: { value: '먼저 쓴 글' } })
  rewrite('a', '고치던 글')
  await show([])
  expect(composer().value).toBe('먼저 쓴 글\n고치던 글')
  expect(screen.getByRole('alert').textContent).toMatch(/입력창으로 옮겼어요/)
})

test('저장하는 사이 전달되면 결과를 보고 한 번만 옮긴다', async () => {
  const { show, reply } = await setup({ messages: [card('a')], paused: false })
  rewrite('a', '고친 글')
  fireEvent.click(of('a').getByRole('button', { name: '저장' }))
  await show([])
  expect(composer().value).toBe('')
  await reply('request_gone')
  expect(composer().value).toBe('고친 글')
})

test('다른 화면이 먼저 고쳤으면 덮어쓰지 않고 쓰던 글을 옮긴다', async () => {
  const { show, reply, sent } = await setup({ messages: [card('a')], paused: false })
  rewrite('a', '내 글')
  await show([card('a', { text: '남의 글', version: 'a-2' })])
  fireEvent.click(of('a').getByRole('button', { name: '저장' }))
  expect(sent().at(-1)?.action).toMatchObject({ version: 'a-1' })
  await reply('conflict')
  expect(of('a').getByText('남의 글')).toBeTruthy()
  expect(composer().value).toBe('내 글')
})

test('멈춘 대기열은 이어 보낸다. 다시 멈추면 단추가 다시 살아난다', async () => {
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

test('고칠 수 없는 메시지에는 고치기가 없고, 폰에서는 동작을 메뉴 하나로 모은다', async () => {
  await setup({ messages: [card('a', { editable: false, held: true })], paused: false }, true)
  expect(of('a').queryByRole('button', { name: '빼기' })).toBeNull()
  press('a', '메시지 동작')
  expect(of('a').getByRole('button', { name: '빼기' })).toBeTruthy()
  expect(of('a').queryByRole('button', { name: '고치기' })).toBeNull()
  expect(of('a').getByText(/저절로 보내지 않아요/)).toBeTruthy()
})

test('데스크톱에서는 보내기에만 글자가 보이고 각 단추의 이름과 툴팁이 남는다', async () => {
  await setup({ messages: [card('a')], paused: false })
  for (const name of ['지금 보내기', '고치기', '빼기']) {
    const button = of('a').getByRole('button', { name })
    expect(button.textContent).toBe(name === '지금 보내기' ? '보내기' : '')
    expect(button.title).toBe(name)
  }
})

const grip = (id: string) => of(id).getByRole('button', { name: '순서 바꾸기' })

test('손잡이에서 화살표 키로 옮긴다. 기기가 받기 전에도 새 순서로 보이고 포커스가 따라간다', async () => {
  const cards = [card('a'), card('b'), card('c'), card('d')]
  const { sent, reply, show } = await setup({ messages: cards, paused: false, movable: true })
  grip('c').focus()
  fireEvent.keyDown(grip('c'), { key: 'ArrowDown' })
  expect(sent().at(-1)?.action).toEqual({ op: 'move', messageId: 'c', side: 'after', anchorId: 'd' })
  // 접힌 자리로 옮기면 펼친다.
  expect(list()).toEqual(['a', 'b', 'd', 'c'])
  expect(document.activeElement).toBe(grip('c'))
  // 앞의 결과가 오기 전에는 또 보내지 않는다.
  fireEvent.keyDown(grip('c'), { key: 'ArrowUp' })
  expect(sent()).toHaveLength(1)
  await reply()
  await show([cards[0]!, cards[1]!, cards[3]!, cards[2]!])
  expect(list()).toEqual(['a', 'b', 'd', 'c'])
  fireEvent.keyDown(grip('a'), { key: 'ArrowUp' })
  expect(sent()).toHaveLength(1)
})

test('끌어서 옮기고, 그 사이 목록이 바뀌었으면 되돌리고 알린다', async () => {
  const { sent, reply } = await setup({ messages: [card('a'), card('b'), card('c')], paused: false, movable: true })
  const dataTransfer = { types: ['application/x-pitter-queue'], setData: () => {}, setDragImage: () => {} }
  const row = (id: string) => document.querySelector(`[data-queued="${id}"]`)!
  // jsdom에서는 모든 칸의 높이가 0이라 언제나 아래쪽 절반이다.
  fireEvent.dragStart(grip('a'), { dataTransfer })
  fireEvent.dragOver(row('b'), { dataTransfer, clientY: 1 })
  fireEvent.drop(row('b'), { dataTransfer })
  expect(sent().at(-1)?.action).toEqual({ op: 'move', messageId: 'a', side: 'after', anchorId: 'b' })
  expect(list()).toEqual(['b', 'a', 'c'])
  await reply('conflict')
  expect(list()).toEqual(['a', 'b', 'c'])
  expect(screen.getByRole('alert').textContent).toMatch(/옮기지 못했어요/)
})

test('순서 바꾸기를 모르는 기기와 하나뿐인 대기열에는 손잡이가 없다', async () => {
  const { show } = await setup({ messages: [card('a'), card('b')], paused: false })
  expect(of('a').queryByRole('button', { name: '순서 바꾸기' })).toBeNull()
  await show([card('a')])
  expect(of('a').queryByRole('button', { name: '순서 바꾸기' })).toBeNull()
})

test('작업 중에는 같은 단추로 초안을 보내고 두 번째 클릭으로 정지하지 않는다', async () => {
  const { fake } = await setup({ messages: [], paused: false })
  const stop = () => screen.getByRole('button', { name: /정지/ })
  const primary = stop()
  fireEvent.change(composer(), { target: { value: '다음 일' } })
  expect(screen.queryByRole('button', { name: /정지/ })).toBeNull()
  expect(screen.getByRole('button', { name: '보내기' })).toBe(primary)
  fireEvent.click(primary, { detail: 1 })
  expect(fake.sent.at(-1)).toMatchObject({ type: 'agent.send', text: '다음 일' })
  expect(stop()).toBe(primary)
  fireEvent.click(primary, { detail: 2 })
  expect(fake.sent.some((m) => m.type === 'agent.stop')).toBe(false)
  fireEvent.click(primary, { detail: 1 })
  expect(fake.sent.at(-1)?.type).toBe('agent.stop')
})

test('작성창에서 조합 중이거나 누르고 있는 Esc는 무시하고 새로 누르면 초안을 남기고 정지한다', async () => {
  const { fake } = await setup({ messages: [], paused: false })
  fireEvent.change(composer(), { target: { value: '다음 일' } })
  fireEvent.keyDown(composer(), { key: 'Escape', isComposing: true })
  fireEvent.keyDown(composer(), { key: 'Escape', repeat: true })
  expect(fake.sent.some((m) => m.type === 'agent.stop')).toBe(false)
  fireEvent.keyDown(composer(), { key: 'Escape' })
  expect(fake.sent.at(-1)?.type).toBe('agent.stop')
  expect(composer().value).toBe('다음 일')
})

test('다른 탭에 있는 동안 받은 첫 답변 앞에 한 번만 표시한다', async ({ onTestFinished }) => {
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

test('보조 전송 키로 한 번만 바로 보내고 빈 작성창에서는 대기열 첫 글을 한 번만 보낸다', async () => {
  const { fake, sent, show } = await setup({ messages: [card('a'), card('b')], paused: false })
  const key = { key: 'Enter', ctrlKey: true }
  fireEvent.change(composer(), { target: { value: '지금' } })
  fireEvent.keyDown(composer(), { ...key, repeat: true })
  fireEvent.keyDown(composer(), { ...key, keyCode: 229 })
  expect(fake.sent.some((m) => m.type === 'agent.send')).toBe(false)
  fireEvent.keyDown(composer(), key)
  expect(fake.sent.at(-1)).toMatchObject({ type: 'agent.send', text: '지금', immediate: true })
  fireEvent.keyDown(composer(), key)
  fireEvent.keyDown(composer(), key)
  expect(sent().map((m) => m.action)).toEqual([{ op: 'send', messageId: 'a' }])
  await show([card('b')])
  fireEvent.keyDown(composer(), { ...key, repeat: true })
  expect(sent()).toHaveLength(1)
  fireEvent.change(composer(), { target: { value: '보존' } })
  fireEvent.keyDown(composer(), { ...key, shiftKey: true })
  expect(sent().at(-1)?.action).toEqual({ op: 'send', messageId: 'b' })
  expect(composer().value).toBe('보존')
})

test('첫 글을 단축키로 보낼 수 없을 때 다음 글도 보내지 않는다', async () => {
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

test('작업 중에 명령과 자동 실행을 보내지 않고 다음 차례일 때만 에이전트를 바꾼다', async () => {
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
