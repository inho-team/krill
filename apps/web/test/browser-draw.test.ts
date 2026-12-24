import { expect, test } from 'vitest'
import {
  add,
  cancel,
  clear,
  EMPTY,
  move,
  press,
  redo,
  release,
  undo,
  visible,
  type Drawing,
  type Shape,
} from '../src/browser/draw/shapes.js'

const none = () => undefined
const line = (id: number, y: number): Shape => ({
  id,
  kind: 'arrow',
  color: '#ef4444',
  width: 4,
  from: { x: 0, y },
  to: { x: 100, y },
})
const two = add(add(EMPTY, line(1, 10)), line(2, 12))
const ids = (d: Drawing) => visible(d).map((s) => s.id)

test('끌어서 그리고, 크기가 없는 모양은 남기지 않는다', () => {
  const start = { id: 1, kind: 'rect', color: '#fff', width: 2, from: { x: 5, y: 5 }, to: { x: 5, y: 5 } } as const
  const held = press(EMPTY, 1, start, none)
  expect(release(held, 1).shapes).toEqual([])
  // 다른 손가락은 끼어들지 못한다.
  const moved = move(move(held, 2, { x: 99, y: 99 }, none), 1, { x: 30, y: 40 }, none)
  expect(release(moved, 1).shapes).toEqual([{ ...start, to: { x: 30, y: 40 } }])
  expect(cancel(moved, 1).shapes).toEqual([])
})

test('지우개는 누르면 맨 위 하나를, 끌면 지나간 것을 모두 지우고 한 번에 되돌린다', () => {
  const at = { x: 50, y: 11 }
  expect(ids(release(press(two, 1, at, none), 1))).toEqual([1])
  const swept = move(press(two, 1, { x: 50, y: -40 }, none), 1, { x: 50, y: 60 }, none)
  expect(ids(swept)).toEqual([])
  const done = release(swept, 1)
  expect(ids(undo(done))).toEqual([1, 2])
  expect(ids(redo(undo(done)))).toEqual([])
  // 지우던 중에 되돌리면 지우기만 그만둔다.
  expect(ids(undo(swept))).toEqual([1, 2])
})

test('네모와 동그라미는 테두리만 지워지고, 글은 덮은 자리가 지워진다', () => {
  const box = (kind: 'rect' | 'ellipse'): Shape => ({
    id: 1,
    kind,
    color: '#fff',
    width: 2,
    from: { x: 0, y: 0 },
    to: { x: 200, y: 200 },
  })
  for (const kind of ['rect', 'ellipse'] as const) {
    const d = add(EMPTY, box(kind))
    expect(ids(release(press(d, 1, { x: 100, y: 100 }, none), 1))).toEqual([1])
    expect(ids(release(press(d, 1, { x: 100, y: 2 }, none), 1))).toEqual([])
  }
  const text = add(EMPTY, { id: 1, kind: 'text', color: '#fff', at: { x: 0, y: 0 }, text: '글', size: 18 })
  const measure = () => ({ x: 0, y: 0, width: 80, height: 40 })
  expect(ids(release(press(text, 1, { x: 40, y: 20 }, measure), 1))).toEqual([])
})

test('모두 지우기도 되돌린다', () => {
  expect(clear(EMPTY)).toBe(EMPTY)
  expect(ids(undo(clear(two)))).toEqual([1, 2])
})
