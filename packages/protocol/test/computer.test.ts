import { expect, test } from 'vitest'
import { ComputerAction } from '../src/index.js'

const ok = (a: unknown) => ComputerAction.safeParse(a).success

test('누를 곳은 요소 번호나 좌표 하나다', () => {
  expect(ok({ kind: 'click', element: 3 })).toBe(true)
  expect(ok({ kind: 'click', at: { x: 1, y: 2 }, button: 'right', with: 'Shift' })).toBe(true)
  expect(ok({ kind: 'click' })).toBe(false)
  expect(ok({ kind: 'click', element: 3, at: { x: 1, y: 2 } })).toBe(false)
  expect(ok({ kind: 'scroll', to: 'down' })).toBe(false)
})

test('끌기는 시작과 끝이 같은 방식이어야 한다', () => {
  const p = { x: 1, y: 2 }
  expect(ok({ kind: 'drag', from: 1, to: 2 })).toBe(true)
  expect(ok({ kind: 'drag', fromAt: p, toAt: p })).toBe(true)
  expect(ok({ kind: 'drag', from: 1, toAt: p })).toBe(false)
  expect(ok({ kind: 'drag', from: 1, to: 2, toAt: p })).toBe(false)
  expect(ok({ kind: 'drag', from: 1 })).toBe(false)
})

test('글이 비었거나 모르는 값이 있으면 받지 않는다', () => {
  expect(ok({ kind: 'type', text: '' })).toBe(false)
  expect(ok({ kind: 'key', key: 'A', allowSystemShortcut: true })).toBe(false)
})
