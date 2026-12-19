import { expect, test } from 'vitest'
import { containRect, keyInput, pointInput, wheelSwipe, wheelDelta } from '../src/device/device-input.js'

// 캔버스 200×400, 기기 화면 1170×2340(같은 비율).
const box = { width: 200, height: 400 }
const image = { width: 1170, height: 2340 }

test('mouse drag becomes touch begin/move/end in 0..1', () => {
  expect(containRect(box, image)).toEqual({ x: 0, y: 0, width: 200, height: 400 })
  expect(pointInput('begin', box, image, 100, 200)).toEqual({ type: 'touch', phase: 'begin', x: 0.5, y: 0.5 })
  expect(pointInput('move', box, image, 150, 300)).toEqual({ type: 'touch', phase: 'move', x: 0.75, y: 0.75 })
  // 끌다가 화면 밖으로 나가면 가장자리에 붙인다.
  expect(pointInput('move', box, image, 260, -20)).toEqual({ type: 'touch', phase: 'move', x: 1, y: 0 })
  expect(pointInput('end', box, image, 50, 100)).toEqual({ type: 'touch', phase: 'end', x: 0.25, y: 0.25 })
})

test('click outside device image is ignored', () => {
  // 정사각 칸 400×400에 세로 화면을 맞추면 좌우가 빈다(가운데 200폭).
  const square = { width: 400, height: 400 }
  expect(containRect(square, image)).toEqual({ x: 100, y: 0, width: 200, height: 400 })
  expect(pointInput('begin', square, image, 50, 200)).toBeUndefined()
  expect(pointInput('begin', square, image, 350, 200)).toBeUndefined()
  expect(pointInput('begin', square, image, 200, 200)).toEqual({ type: 'touch', phase: 'begin', x: 0.5, y: 0.5 })
})

test('wheel becomes swipe', () => {
  const start = { x: 0.5, y: 0.5 }
  // 아래로 굴리면(내용이 위로) 손가락은 위로 민다.
  const delta = wheelDelta(box, image, { deltaX: 0, deltaY: 100, deltaMode: 0 })
  // 기본 감도 1.2배.
  expect(delta.y).toBeCloseTo((100 / 400) * 1.2)
  const inputs = wheelSwipe(start, delta)
  expect(inputs[0]).toEqual({ type: 'touch', phase: 'begin', x: 0.5, y: 0.5 })
  const moves = inputs.filter((i) => i.type === 'touch' && i.phase === 'move')
  expect(moves.length).toBeGreaterThan(1)
  const last = inputs.at(-1)
  if (last?.type !== 'touch') throw new Error('touch가 아니다')
  expect(last.phase).toBe('end')
  expect(last.x).toBeCloseTo(0.5)
  expect(last.y).toBeLessThan(0.5)
  // 0..1을 넘지 않는다.
  const far = wheelSwipe({ x: 0.5, y: 0.1 }, { x: 0, y: 3 })
  for (const i of far) if (i.type === 'touch') expect(i.y).toBeGreaterThanOrEqual(0)
})

test('typing sends text and special keys', () => {
  const k = (key: string, mod: Partial<{ ctrlKey: boolean; metaKey: boolean; altKey: boolean }> = {}) =>
    keyInput({ key, ctrlKey: false, metaKey: false, altKey: false, ...mod })
  expect(k('Enter')).toEqual({ type: 'key', key: 'enter' })
  expect(k('Backspace')).toEqual({ type: 'key', key: 'backspace' })
  expect(k('Escape')).toEqual({ type: 'key', key: 'escape' })
  expect(k('Tab')).toEqual({ type: 'key', key: 'tab' })
  expect(k('ArrowUp')).toEqual({ type: 'key', key: 'arrowUp' })
  expect(k('ArrowLeft')).toEqual({ type: 'key', key: 'arrowLeft' })
  expect(k('a')).toEqual({ type: 'text', text: 'a' })
  expect(k('한')).toEqual({ type: 'text', text: '한' })
  expect(k(' ')).toEqual({ type: 'text', text: ' ' })
  // 단축키·조합 키는 보내지 않는다.
  expect(k('c', { metaKey: true })).toBeUndefined()
  expect(k('a', { ctrlKey: true })).toBeUndefined()
  expect(k('Shift')).toBeUndefined()
  expect(k('F5')).toBeUndefined()
})
