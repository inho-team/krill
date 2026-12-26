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

test('draws by dragging and does not keep shapes without a size', () => {
  const start = { id: 1, kind: 'rect', color: '#fff', width: 2, from: { x: 5, y: 5 }, to: { x: 5, y: 5 } } as const
  const held = press(EMPTY, 1, start, none)
  expect(release(held, 1).shapes).toEqual([])
  // Another finger cannot cut in.
  const moved = move(move(held, 2, { x: 99, y: 99 }, none), 1, { x: 30, y: 40 }, none)
  expect(release(moved, 1).shapes).toEqual([{ ...start, to: { x: 30, y: 40 } }])
  expect(cancel(moved, 1).shapes).toEqual([])
})

test('pressing the eraser removes the topmost one, dragging removes everything crossed, and one undo restores it', () => {
  const at = { x: 50, y: 11 }
  expect(ids(release(press(two, 1, at, none), 1))).toEqual([1])
  const swept = move(press(two, 1, { x: 50, y: -40 }, none), 1, { x: 50, y: 60 }, none)
  expect(ids(swept)).toEqual([])
  const done = release(swept, 1)
  expect(ids(undo(done))).toEqual([1, 2])
  expect(ids(redo(undo(done)))).toEqual([])
  // Undoing in the middle of erasing only cancels the erasing.
  expect(ids(undo(swept))).toEqual([1, 2])
})

test('rectangles and circles are erased only at their outline, and text over its covered area', () => {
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

test('clear all can be undone too', () => {
  expect(clear(EMPTY)).toBe(EMPTY)
  expect(ids(undo(clear(two)))).toEqual([1, 2])
})
