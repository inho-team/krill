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

// Canvas 200×400, device screen 1170×2340 (same ratio).
const box = { width: 200, height: 400 }
const image = { width: 1170, height: 2340 }

test('converts positions on the screen to 0..1, and drops those outside or sticks them to the edge', () => {
  expect(containRect(box, image)).toEqual({ x: 0, y: 0, width: 200, height: 400 })
  expect(toDevicePoint(box, image, 150, 300, false)).toEqual({ x: 0.75, y: 0.75 })
  expect(toDevicePoint(box, image, 260, -20, true)).toEqual({ x: 1, y: 0 })
  // Fitting a portrait screen into a square 400×400 pane leaves the sides empty (200 wide in the center).
  const square = { width: 400, height: 400 }
  expect(containRect(square, image)).toEqual({ x: 100, y: 0, width: 200, height: 400 })
  expect(toDevicePoint(square, image, 50, 200, false)).toBeUndefined()
  expect(toDevicePoint(square, image, 200, 200, false)).toEqual({ x: 0.5, y: 0.5 })
})

test('maps positions on a rotated screen and the home bar back to the device image', () => {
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
  // A finger swiping up on a landscape screen moves sideways on the portrait image.
  expect(unturnDelta({ x: 0, y: -0.3 }, 90)).toEqual({ x: -0.3, y: -0 })
})

test('the wheel becomes one continuous drag while it turns', async () => {
  vi.useFakeTimers()
  const seen: [string, number, number][] = []
  const wheel = createWheelGesture((phase, p) => seen.push([phase, p.x, p.y]))
  // Default sensitivity 1.2x.
  const d = wheelDelta(box, image, { deltaX: 0, deltaY: 100, deltaMode: 0 })
  expect(d.y).toBeCloseTo((100 / 400) * 1.2)
  wheel.roll({ x: 0.5, y: 0.8 }, { x: 0, y: -d.y })
  await vi.advanceTimersByTimeAsync(40)
  wheel.roll({ x: 0.5, y: 0.8 }, { x: 0, y: -0.1 })
  await vi.advanceTimersByTimeAsync(2000)
  expect(seen.map((s) => s[0]).filter((s) => s !== 'move')).toEqual(['begin', 'end'])
  // Scrolling down moves the finger up. It covers the full distance of two scrolls.
  expect(seen.at(-1)![2]).toBeCloseTo(0.8 - 0.4)
  seen.length = 0
  // On a long scroll, lifts the finger at the edge and continues from the opposite side.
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
  // Shortcuts and key combinations are not sent.
  expect(k('c', { metaKey: true })).toBeUndefined()
  expect(k('a', { ctrlKey: true })).toBeUndefined()
  expect(k('Shift')).toBeUndefined()
  expect(k('F5')).toBeUndefined()
})

test('sends editing keys together with Shift', () => {
  const press = (key: string, shiftKey = false) =>
    keyInput({ key, shiftKey, ctrlKey: false, metaKey: false, altKey: false })
  expect(press('End', true)).toEqual({ type: 'key', key: 'end', shift: true })
  expect(press('Delete')).toEqual({ type: 'key', key: 'delete' })
  expect(press('Backspace', true)).toEqual({ type: 'key', key: 'backspace' })
  expect(press('A', true)).toEqual({ type: 'text', text: 'A' })
})

test('the phone finger maps positions on the rotated screen back to the device image', () => {
  const box = { width: 200, height: 100 }
  expect(pointInput('begin', box, { width: 200, height: 100 }, 50, 25, 90)).toEqual({
    type: 'touch',
    phase: 'begin',
    x: 0.25,
    y: 0.75,
  })
  // Drops a press that starts off the screen, and sticks drags to the edge.
  expect(pointInput('begin', box, { width: 100, height: 100 }, 10, 50)).toBeUndefined()
  expect(pointInput('move', box, { width: 100, height: 100 }, 10, 50)).toEqual({
    type: 'touch',
    phase: 'move',
    x: 0,
    y: 0.5,
  })
})
