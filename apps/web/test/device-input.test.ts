import { expect, test, vi } from 'vitest'
import {
  containRect,
  homeEdge,
  keyInput,
  toDevicePoint,
  turnedSize,
  unturnDelta,
  unturnPoint,
  wheelDelta,
  type Turn,
  pointInput,
} from '../src/device/device-input.js'
import { createWheelGesture } from '../src/device/wheel-gesture.js'

// 캔버스 200×400, 기기 화면 1170×2340(같은 비율).
const box = { width: 200, height: 400 }
const image = { width: 1170, height: 2340 }

test('화면 안의 자리를 0..1로 바꾸고, 밖은 버리거나 가장자리에 붙인다', () => {
  expect(containRect(box, image)).toEqual({ x: 0, y: 0, width: 200, height: 400 })
  expect(toDevicePoint(box, image, 150, 300, false)).toEqual({ x: 0.75, y: 0.75 })
  expect(toDevicePoint(box, image, 260, -20, true)).toEqual({ x: 1, y: 0 })
  // 정사각 칸 400×400에 세로 화면을 맞추면 좌우가 빈다(가운데 200폭).
  const square = { width: 400, height: 400 }
  expect(containRect(square, image)).toEqual({ x: 100, y: 0, width: 200, height: 400 })
  expect(toDevicePoint(square, image, 50, 200, false)).toBeUndefined()
  expect(toDevicePoint(square, image, 200, 200, false)).toEqual({ x: 0.5, y: 0.5 })
})

test('돌려 세운 화면의 자리와 홈 막대를 기기 그림 기준으로 되돌린다', () => {
  const p = { x: 0.2, y: 0.95 }
  expect([undefined, 90, -90, 180].map((t) => unturnPoint(p, t as Turn))).toEqual([
    p,
    { x: 0.95, y: 0.8 },
    { x: expect.closeTo(0.05), y: 0.2 },
    { x: 0.8, y: expect.closeTo(0.05) },
  ])
  expect([undefined, 90, -90, 180].map((t) => homeEdge(p, t as Turn))).toEqual([3, 4, 1, 2])
  expect(homeEdge({ x: 0.2, y: 0.9 }, undefined)).toBeUndefined()
  expect(turnedSize(image, 90)).toEqual({ width: 2340, height: 1170 })
  // 가로 화면에서 위로 미는 손가락은 세로 그림에서 옆으로 간다.
  expect(unturnDelta({ x: 0, y: -0.3 }, 90)).toEqual({ x: -0.3, y: -0 })
})

test('휠은 굴리는 동안 이어지는 한 번의 끌기가 된다', async () => {
  vi.useFakeTimers()
  const seen: [string, number, number][] = []
  const wheel = createWheelGesture((phase, p) => seen.push([phase, p.x, p.y]))
  // 기본 감도 1.2배.
  const d = wheelDelta(box, image, { deltaX: 0, deltaY: 100, deltaMode: 0 })
  expect(d.y).toBeCloseTo((100 / 400) * 1.2)
  wheel.roll({ x: 0.5, y: 0.8 }, { x: 0, y: -d.y })
  await vi.advanceTimersByTimeAsync(40)
  wheel.roll({ x: 0.5, y: 0.8 }, { x: 0, y: -0.1 })
  await vi.advanceTimersByTimeAsync(2000)
  expect(seen.map((s) => s[0]).filter((s) => s !== 'move')).toEqual(['begin', 'end'])
  // 아래로 굴리면 손가락은 위로 간다. 두 번 굴린 만큼 다 간다.
  expect(seen.at(-1)![2]).toBeCloseTo(0.8 - 0.4)
  seen.length = 0
  // 길게 굴리면 가장자리에서 손가락을 떼고 반대쪽에서 이어 민다.
  wheel.roll({ x: 0.5, y: 0.5 }, { x: 0, y: -1 })
  await vi.advanceTimersByTimeAsync(4000)
  expect(seen.filter((s) => s[0] === 'begin').length).toBeGreaterThan(1)
  expect(seen.every((s) => s[2] >= 0.12 && s[2] <= 0.88)).toBe(true)
  wheel.roll({ x: 0.5, y: 0.5 }, { x: 0, y: -0.2 })
  wheel.cancel()
  const count = seen.length
  await vi.advanceTimersByTimeAsync(1000)
  expect(seen).toHaveLength(count)
  expect(seen.at(-1)![0]).toBe('end')
  vi.useRealTimers()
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

test('편집 키와 Shift를 함께 보낸다', () => {
  const press = (key: string, shiftKey = false) =>
    keyInput({ key, shiftKey, ctrlKey: false, metaKey: false, altKey: false })
  expect(press('End', true)).toEqual({ type: 'key', key: 'end', shift: true })
  expect(press('Delete')).toEqual({ type: 'key', key: 'delete' })
  expect(press('Backspace', true)).toEqual({ type: 'key', key: 'backspace' })
  expect(press('A', true)).toEqual({ type: 'text', text: 'A' })
})

test('폰의 손가락은 돌려 세운 화면의 자리를 기기 그림의 자리로 되돌린다', () => {
  const box = { width: 200, height: 100 }
  expect(pointInput('begin', box, { width: 200, height: 100 }, 50, 25, 90)).toEqual({
    type: 'touch',
    phase: 'begin',
    x: 0.25,
    y: 0.75,
  })
  // 화면 밖에서 시작한 누름은 버리고, 끌기는 가장자리에 붙인다.
  expect(pointInput('begin', box, { width: 100, height: 100 }, 10, 50)).toBeUndefined()
  expect(pointInput('move', box, { width: 100, height: 100 }, 10, 50)).toEqual({
    type: 'touch',
    phase: 'move',
    x: 0,
    y: 0.5,
  })
})
