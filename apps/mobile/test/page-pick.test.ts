import type { AgentSummary, PickedElement } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { EMPTY, type Lists } from '../src/state/lists'
import { chatChoices, chosenChat, inside, outside, sending } from '../src/state/page-pick'

const chat = (sessionId: string, updatedAt: number, more: Partial<AgentSummary> = {}) =>
  ({ hostId: 'h', sessionId, title: sessionId, agent: 'claude', updatedAt, ...more }) as AgentSummary
const lists = (...all: AgentSummary[]): Lists => ({ ...EMPTY, sessions: { h: all } })
const element: PickedElement = { url: 'https://a.example/', selector: '#b', html: '<b>', styles: {}, image: 'aW1n' }

test('공간을 만든 채팅을 앞에 두고, 분명하지 않으면 미리 고르지 않는다', () => {
  const l = lists(chat('a', 1), chat('b', 2), chat('t', 3, { terminalId: 'x' }))
  const first = { hostId: 'h', sessionId: 'a' }
  expect(chatChoices(l, '비서').map((c) => c.label)).toEqual(['b', 'a'])
  const all = chatChoices(l, '비서', first)
  expect(all.map((c) => c.label)).toEqual(['a', 'b'])
  expect(chosenChat(all, undefined, first)?.label).toBe('a')
  expect(chosenChat(all, 'h/b', first)?.label).toBe('b')
  expect(chosenChat(all, undefined)).toBeUndefined()
  // 고른 채팅이 닫히면 다른 채팅으로 옮겨 보내지 않는다.
  expect(chosenChat(chatChoices(lists(chat('a', 1)), '비서'), 'h/b')).toBeUndefined()
  expect(chosenChat(chatChoices(lists(chat('a', 1)), '비서'), undefined)?.label).toBe('a')
})

test('할 말과 요소를 보내고, 그림은 빼고 보낼 수 있다', () => {
  const to = { hostId: 'h', sessionId: 'a' }
  const m = sending(element, '크게 해 줘', to, true)
  expect(m).toMatchObject({ ...to, images: ['aW1n'] })
  expect(m.text).toMatch(/^크게 해 줘/)
  expect(m.text).toContain('#b')
  expect(sending(element, '크게', to, false)).not.toHaveProperty('images')
})

test('안쪽으로 가면 올라온 길을 되짚는다', () => {
  const up = outside({ element, trail: [] }, { ...element, selector: 'main' })
  expect(up.element.selector).toBe('main')
  expect(inside(up)).toEqual({ element, trail: [] })
  expect(inside({ element, trail: [] })).toBeUndefined()
})
