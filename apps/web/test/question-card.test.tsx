import type { AgentAnswer, AgentItem, AgentQuestion } from '@pitter/protocol'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { AgentItems } from '../src/agent/AgentItems.js'
import { createPitterStore, type AnswerOutcome } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'
import { connectedHost, fakeClient, sampleTree, summary } from './fake-client.js'

const q = (over: Partial<AgentQuestion> = {}): AgentQuestion => ({
  id: 'q1',
  text: 'What should I do?',
  options: [
    { id: 'a', label: 'Fix it' },
    { id: 'b', label: 'Leave it' },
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
  text: 'What should I do?',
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

test('a single-choice question sends once as soon as one is pressed', async () => {
  const { onAnswer } = show(item([q()]), () => new Promise(() => undefined))
  fireEvent.click(radio('Fix it'))
  fireEvent.click(radio('Leave it'))
  expect(onAnswer.mock.calls).toEqual([['i1', 3, [{ questionId: 'q1', optionIds: ['a'] }]]])
  expect(screen.queryByRole('button')).toBeNull()
})

test('grouped questions enable Send once all are answered, and skippable ones may stay empty', async () => {
  const { onAnswer } = show(
    item([
      q(),
      q({ id: 'q2', text: 'When?', options: [{ id: 'c', label: 'Now' }] }),
      q({ id: 'q3', options: [{ id: 'd', label: 'More' }], skippable: true }),
    ]),
  )
  expect(send().disabled).toBe(true)
  fireEvent.click(radio('Fix it'))
  expect(send().disabled).toBe(true)
  fireEvent.click(radio('Now'))
  fireEvent.click(send())
  await flush()
  expect(onAnswer.mock.calls[0]![2]).toEqual([
    { questionId: 'q1', optionIds: ['a'] },
    { questionId: 'q2', optionIds: ['c'] },
    { questionId: 'q3', optionIds: [] },
  ])
})

test('sends several choices together with a typed answer', async () => {
  const { onAnswer } = show(item([q({ multi: true, free })]))
  fireEvent.click(screen.getByRole('checkbox', { name: 'Fix it' }))
  fireEvent.click(screen.getByRole('checkbox', { name: 'Leave it' }))
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'And record it' } })
  fireEvent.click(send())
  await flush()
  expect(onAnswer.mock.calls[0]![2]).toEqual([{ questionId: 'q1', optionIds: ['a', 'b'], other: 'And record it' }])
})

test('a single-choice question takes either a choice or typed text, not both', () => {
  show(item([q({ free })]))
  fireEvent.click(radio('Fix it'))
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Another way' } })
  expect(radio('Fix it').checked).toBe(false)
  fireEvent.click(radio('Leave it'))
  expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('')
})

test('Enter during Hangul composition does not send', async () => {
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

test('does not show as answered until resolved arrives even if the device accepted it, then shows the chosen name', async () => {
  const { update } = show(item([q({ free })]))
  fireEvent.click(radio('Fix it'))
  fireEvent.click(send())
  await flush()
  expect(screen.queryByText(/응답함/)).toBeNull()
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '보내는 중…' }).disabled).toBe(true)
  update(
    item([q({ free })], { state: 'resolved', answers: [{ questionId: 'q1', optionIds: ['a'], other: 'quickly' }] }, 4),
  )
  expect(screen.getByText('응답함: Fix it, quickly')).toBeTruthy()
  expect(screen.queryByRole('radio')).toBeNull()
})

test('when it is unknown whether it was received, says so and keeps the answer so it can be sent again', async () => {
  const { onAnswer } = show(item([q({ free })]), async () => 'unknown')
  fireEvent.click(radio('Leave it'))
  fireEvent.click(send())
  await flush()
  expect(screen.getByRole('alert').textContent).toMatch(/알 수 없어요/)
  expect(radio('Leave it').checked).toBe(true)
  fireEvent.click(send())
  await flush()
  expect(onAnswer).toHaveBeenCalledTimes(2)
})

test('a changed revision is drawn as a new question', () => {
  const { update } = show(item([q({ free })]))
  fireEvent.click(radio('Fix it'))
  update(item([q({ free })], {}, 4))
  expect(radio('Fix it').checked).toBe(false)
})

test('finished questions, and any while disconnected, cannot be answered', () => {
  show(item([q({ free })], { state: 'cancelled' }))
  expect(screen.getByText('답하기 전에 끝난 질문이에요')).toBeTruthy()
  expect(screen.queryByRole('button')).toBeNull()
  show(item([q({ free })]), undefined, true)
  expect(radio('Fix it').disabled).toBe(true)
  expect(send().disabled).toBe(true)
})

test('the preview is not interpreted as HTML', () => {
  show(item([q({ options: [{ id: 'a', label: 'A', preview: '<b>x</b>' }] })]))
  expect(document.querySelector('pre')!.textContent).toBe('<b>x</b>')
})

test('store sorts server answers into results; if cut off while waiting, says unknown and does not resend', async () => {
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
