import { expect, test } from 'vitest'
import { ComputerAction } from '../src/index.js'

const ok = (a: unknown) => ComputerAction.safeParse(a).success

test('the place to click is one element number or coordinate', () => {
  expect(ok({ kind: 'click', element: 3 })).toBe(true)
  expect(ok({ kind: 'click', at: { x: 1, y: 2 }, button: 'right', with: 'Shift' })).toBe(true)
  expect(ok({ kind: 'click' })).toBe(false)
  expect(ok({ kind: 'click', element: 3, at: { x: 1, y: 2 } })).toBe(false)
  expect(ok({ kind: 'scroll', to: 'down' })).toBe(false)
})

test('a drag must use the same method for the start and the end', () => {
  const p = { x: 1, y: 2 }
  expect(ok({ kind: 'drag', from: 1, to: 2 })).toBe(true)
  expect(ok({ kind: 'drag', fromAt: p, toAt: p })).toBe(true)
  expect(ok({ kind: 'drag', from: 1, toAt: p })).toBe(false)
  expect(ok({ kind: 'drag', from: 1, to: 2, toAt: p })).toBe(false)
  expect(ok({ kind: 'drag', from: 1 })).toBe(false)
})

test('rejects empty text and unknown values', () => {
  expect(ok({ kind: 'type', text: '' })).toBe(false)
  expect(ok({ kind: 'key', key: 'A', allowSystemShortcut: true })).toBe(false)
})
