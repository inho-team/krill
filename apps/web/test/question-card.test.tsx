import type { AgentAnswer, AgentItem, AgentQuestion } from '@pitter/protocol'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { AgentItems } from '../src/agent/AgentItems.js'
import { createPitterStore, type AnswerOutcome } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'
import { connectedHost, fakeClient, sampleTree, summary } from './fake-client.js'

const q = (over: Partial<AgentQuestion> = {}): AgentQuestion => ({
  id: 'q1',
  text: '무엇을 할까요?',
  options: [
    { id: 'a', label: '고치기' },
    { id: 'b', label: '두기' },
  ],
  multi: false,
  skippable: false,
  ...over,
})
const free = { multiline: false, allowEmpty: false }
const item = (
  questions: AgentQuestion[],
  over: Partial<NonNullable<AgentItem['ask']>> = {},
  revision = 3,
): AgentItem => ({
  id: 'i1',
  revision,
  kind: 'question',
  text: '무엇을 할까요?',
  ask: { questions, state: 'pending', ...over },
})
function show(first: AgentItem, answer: () => Promise<AnswerOutcome> = async () => 'sent', offline = false) {
  const onAnswer = vi.fn((_id: string, _rev: number, _a: AgentAnswer[]) => answer())
  const ui = (i: AgentItem) => (
    <I18nProvider lang="ko">
      <AgentItems items={[i]} working={false} onApprove={() => undefined} onAnswer={onAnswer} offline={offline} />
    </I18nProvider>
  )
  const r = render(ui(first))
  return { onAnswer, update: (i: AgentItem) => r.rerender(ui(i)) }
}
const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))
const send = () => screen.getByRole<HTMLButtonElement>('button', { name: '답 보내기' })
const radio = (name: string | RegExp) => screen.getByRole<HTMLInputElement>('radio', { name })

test('하나만 고르는 단일 질문은 누르면 바로 한 번 보낸다', async () => {
  const { onAnswer } = show(item([q()]), () => new Promise(() => undefined))
  fireEvent.click(radio('고치기'))
  fireEvent.click(radio('두기'))
  expect(onAnswer.mock.calls).toEqual([['i1', 3, [{ questionId: 'q1', optionIds: ['a'] }]]])
  expect(screen.queryByRole('button')).toBeNull()
})

test('묶음 질문은 모두 답해야 보내기가 켜지고, 건너뛸 수 있는 질문은 비워도 된다', async () => {
  const { onAnswer } = show(
    item([
      q(),
      q({ id: 'q2', text: '언제?', options: [{ id: 'c', label: '지금' }] }),
      q({ id: 'q3', options: [{ id: 'd', label: '더' }], skippable: true }),
    ]),
  )
  expect(send().disabled).toBe(true)
  fireEvent.click(radio('고치기'))
  expect(send().disabled).toBe(true)
  fireEvent.click(radio('지금'))
  fireEvent.click(send())
  await flush()
  expect(onAnswer.mock.calls[0]![2]).toEqual([
    { questionId: 'q1', optionIds: ['a'] },
    { questionId: 'q2', optionIds: ['c'] },
    { questionId: 'q3', optionIds: [] },
  ])
})

test('여러 개를 고르고 직접 쓴 답을 함께 보낸다', async () => {
  const { onAnswer } = show(item([q({ multi: true, free })]))
  fireEvent.click(screen.getByRole('checkbox', { name: '고치기' }))
  fireEvent.click(screen.getByRole('checkbox', { name: '두기' }))
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '그리고 기록' } })
  fireEvent.click(send())
  await flush()
  expect(onAnswer.mock.calls[0]![2]).toEqual([{ questionId: 'q1', optionIds: ['a', 'b'], other: '그리고 기록' }])
})

test('하나만 고르는 질문은 선택지와 직접 쓴 글 가운데 하나만 답이다', () => {
  show(item([q({ free })]))
  fireEvent.click(radio('고치기'))
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '다른 길' } })
  expect(radio('고치기').checked).toBe(false)
  fireEvent.click(radio('두기'))
  expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('')
})

test('한글 조합 중의 Enter로는 보내지 않는다', async () => {
  const { onAnswer } = show(item([q({ free, options: [] })]))
  const box = screen.getByRole('textbox')
  fireEvent.change(box, { target: { value: '안녕' } })
  fireEvent.keyDown(box, { key: 'Enter', isComposing: true })
  fireEvent.keyDown(box, { key: 'Enter', keyCode: 229 })
  expect(onAnswer).not.toHaveBeenCalled()
  fireEvent.keyDown(box, { key: 'Enter' })
  await flush()
  expect(onAnswer).toHaveBeenCalledOnce()
})

test('기기가 받았어도 resolved가 오기 전에는 답한 것으로 보이지 않고, 오면 고른 이름을 보인다', async () => {
  const { update } = show(item([q({ free })]))
  fireEvent.click(radio('고치기'))
  fireEvent.click(send())
  await flush()
  expect(screen.queryByText(/응답함/)).toBeNull()
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '보내는 중…' }).disabled).toBe(true)
  update(
    item([q({ free })], { state: 'resolved', answers: [{ questionId: 'q1', optionIds: ['a'], other: '빨리' }] }, 4),
  )
  expect(screen.getByText('응답함: 고치기, 빨리')).toBeTruthy()
  expect(screen.queryByRole('radio')).toBeNull()
})

test('받았는지 모르면 그렇게 알리고, 고른 답을 남겨 다시 보낼 수 있다', async () => {
  const { onAnswer } = show(item([q({ free })]), async () => 'unknown')
  fireEvent.click(radio('두기'))
  fireEvent.click(send())
  await flush()
  expect(screen.getByRole('alert').textContent).toMatch(/알 수 없어요/)
  expect(radio('두기').checked).toBe(true)
  fireEvent.click(send())
  await flush()
  expect(onAnswer).toHaveBeenCalledTimes(2)
})

test('revision이 바뀌면 새 질문으로 그린다', () => {
  const { update } = show(item([q({ free })]))
  fireEvent.click(radio('고치기'))
  update(item([q({ free })], {}, 4))
  expect(radio('고치기').checked).toBe(false)
})

test('끝난 질문과 끊긴 동안에는 답할 수 없다', () => {
  show(item([q({ free })], { state: 'cancelled' }))
  expect(screen.getByText('답하기 전에 끝난 질문이에요')).toBeTruthy()
  expect(screen.queryByRole('button')).toBeNull()
  show(item([q({ free })]), undefined, true)
  expect(radio('고치기').disabled).toBe(true)
  expect(send().disabled).toBe(true)
})

test('미리 보기는 HTML로 해석하지 않는다', () => {
  show(item([q({ options: [{ id: 'a', label: 'A', preview: '<b>x</b>' }] })]))
  expect(document.querySelector('pre')!.textContent).toBe('<b>x</b>')
})

test('store는 서버의 답을 결과로 나눈다. 기다리다 끊기면 모른다고 하고 다시 보내지 않는다', async () => {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  store.start()
  fake.emit({ v: 1, type: 'agents.changed', hostId: 'h1', sessions: [summary()], available: ['claude'] })
  store.attachAgent('h1', 's1')
  const tab = store.get().tabs[0]!.id
  const sent = () => fake.sent.filter((m) => m.type === 'agent.answer')
  const ask = () => store.answer(tab, 'i1', 3, [{ questionId: 'q1', optionIds: ['a'] }])
  const reqId = () => (sent().at(-1) as { reqId: string }).reqId

  const ok = ask()
  fake.emit({ v: 1, type: 'agent.done', reqId: reqId() })
  expect(await ok).toBe('sent')
  for (const [code, outcome] of [
    ['request_gone', 'gone'],
    ['answer_unsupported', 'unsupported'],
    ['outcome_unknown', 'unknown'],
    ['orca_error', 'failed'],
  ] as const) {
    const r = ask()
    fake.emit({ v: 1, type: 'error', reqId: reqId(), code, message: 'x' })
    expect(await r).toBe(outcome)
  }
  expect(store.get().notices).toHaveLength(1)
  const lost = ask()
  const before = sent().length
  fake.reconnect()
  expect(await lost).toBe('unknown')
  expect(sent()).toHaveLength(before)
})
