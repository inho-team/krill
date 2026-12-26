import type { AgentSummary, PickedElement } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { EMPTY, type Lists } from '../src/state/lists'
import { chatChoices, chosenChat, inside, outside, sending } from '../src/state/page-pick'

const chat = (sessionId: string, updatedAt: number, more: Partial<AgentSummary> = {}) =>
  ({ hostId: 'h', sessionId, title: sessionId, agent: 'claude', updatedAt, ...more }) as AgentSummary
const lists = (...all: AgentSummary[]): Lists => ({ ...EMPTY, sessions: { h: all } })
const element: PickedElement = { url: 'https://a.example/', selector: '#b', html: '<b>', styles: {}, image: 'aW1n' }

test('puts the chat that made the space first, and does not preselect when unclear', () => {
  const l = lists(chat('a', 1), chat('b', 2), chat('t', 3, { terminalId: 'x' }))
  const first = { hostId: 'h', sessionId: 'a' }
  expect(chatChoices(l, 'Assistant').map((c) => c.label)).toEqual(['b', 'a'])
  const all = chatChoices(l, 'Assistant', first)
  expect(all.map((c) => c.label)).toEqual(['a', 'b'])
  expect(chosenChat(all, undefined, first)?.label).toBe('a')
  expect(chosenChat(all, 'h/b', first)?.label).toBe('b')
  expect(chosenChat(all, undefined)).toBeUndefined()
  // If the chosen chat closes, it is not sent to another chat instead.
  expect(chosenChat(chatChoices(lists(chat('a', 1)), 'Assistant'), 'h/b')).toBeUndefined()
  expect(chosenChat(chatChoices(lists(chat('a', 1)), 'Assistant'), undefined)?.label).toBe('a')
})

test('sends the message and the element, and can leave out the image', () => {
  const to = { hostId: 'h', sessionId: 'a' }
  const m = sending(element, 'Make it bigger', to, true)
  expect(m).toMatchObject({ ...to, images: ['aW1n'] })
  expect(m.text).toMatch(/^Make it bigger/)
  expect(m.text).toContain('#b')
  expect(sending(element, 'Bigger', to, false)).not.toHaveProperty('images')
})

test('going inward retraces the way up', () => {
  const up = outside({ element, trail: [] }, { ...element, selector: 'main' })
  expect(up.element.selector).toBe('main')
  expect(inside(up)).toEqual({ element, trail: [] })
  expect(inside({ element, trail: [] })).toBeUndefined()
})
