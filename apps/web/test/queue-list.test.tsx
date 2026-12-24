import type { AgentQueue, ClientMessage, QueuedMessage } from '@pitter/protocol'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { expect, test } from 'vitest'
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
    act(async () => fake.emit({ ...at, type: 'agent.items', items: [], removed: [], queue: { messages, paused } }))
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

test('일하는 중에도 글이 있으면 보내기가 정지와 함께 보인다', async () => {
  const { fake } = await setup({ messages: [], paused: false })
  expect(screen.queryByRole('button', { name: '보내기' })).toBeNull()
  fireEvent.change(composer(), { target: { value: '다음 일' } })
  expect(screen.getByRole('button', { name: /정지/ })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '보내기' }))
  expect(fake.sent.at(-1)).toMatchObject({ type: 'agent.send', text: '다음 일' })
})
