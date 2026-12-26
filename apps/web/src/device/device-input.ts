import type { DeviceInput } from '@pitter/protocol'

// Mouse, wheel and keys → Pitter DeviceInput (coordinates 0..1). Only pure functions that can be tested without a screen (React).

export type Size = { width: number; height: number }
export type Rect = { x: number; y: number; width: number; height: number }
export type Point = { x: number; y: number }
export type TouchPhase = 'begin' | 'move' | 'end'

const clamp01 = (v: number) => Math.min(1, Math.max(0, v))

/** Where the device screen (image) fits inside the pane (box) at its ratio (contain). */
export function containRect(box: Size, image: Size): Rect {
  if (box.width <= 0 || box.height <= 0 || image.width <= 0 || image.height <= 0)
    return { x: 0, y: 0, width: Math.max(0, box.width), height: Math.max(0, box.height) }
  const scale = Math.min(box.width / image.width, box.height / image.height)
  const width = image.width * scale
  const height = image.height * scale
  return { x: (box.width - width) / 2, y: (box.height - height) / 2, width, height }
}

/**
 * Converts a position in the pane (px, from its top left) to device screen 0..1.
 * With clamp false, outside the screen (the margin) is undefined; with true, it sticks to the edge.
 */
export function toDevicePoint(box: Size, image: Size, px: number, py: number, clamp: boolean): Point | undefined {
  const r = containRect(box, image)
  if (r.width <= 0 || r.height <= 0) return undefined
  const x = (px - r.x) / r.width
  const y = (py - r.y) / r.height
  if (!clamp && (x < 0 || x > 1 || y < 0 || y > 1)) return undefined
  return { x: clamp01(x), y: clamp01(y) }
}

/** Converts one wheel movement into a ratio of the device screen (deltaMode 1 is lines, 2 is pages). */
export function wheelDelta(
  box: Size,
  image: Size,
  e: { deltaX: number; deltaY: number; deltaMode: number },
  sensitivity = 1.2,
): Point {
  const r = containRect(box, image)
  const unit = (d: number, page: number) => (e.deltaMode === 1 ? d * 16 : e.deltaMode === 2 ? d * page : d)
  const w = r.width || 1
  const h = r.height || 1
  return { x: (unit(e.deltaX, w) / w) * sensitivity, y: (unit(e.deltaY, h) / h) * sensitivity }
}

/** The angle the image was rotated to stand upright (clockwise). */
export type Turn = 90 | -90 | 180 | undefined
/** Converts a position on the rotated screen back to a position on the device image. */
export function unturnPoint(p: Point, turn: Turn): Point {
  if (turn === 90) return { x: p.y, y: 1 - p.x }
  if (turn === -90) return { x: 1 - p.y, y: p.x }
  return turn === 180 ? { x: 1 - p.x, y: 1 - p.y } : p
}
/** Converts movement on the rotated screen back to movement on the device image. */
export function unturnDelta(d: Point, turn: Turn): Point {
  if (turn === 90) return { x: d.y, y: -d.x }
  if (turn === -90) return { x: -d.y, y: d.x }
  return turn === 180 ? { x: -d.x, y: -d.y } : d
}
export const turnedSize = (s: Size, turn: Turn): Size =>
  turn === 90 || turn === -90 ? { width: s.height, height: s.width } : s

/** The strip with the home bar (the bottom 7% of the visible screen). */
const HOME_BAND = 0.93
/** The edge number for a drag that starts on the home bar. Relative to the device image, so it depends on the rotation. */
export function homeEdge(shown: Point, turn: Turn): 1 | 2 | 3 | 4 | undefined {
  if (shown.y < HOME_BAND) return undefined
  return turn === 90 ? 4 : turn === -90 ? 1 : turn === 180 ? 2 : 3
}

/**
 * A finger in the phone app. A press starts only inside the screen; drags and releases continue along the edge even outside.
 * image is the size after rotating upright.
 */
export function pointInput(
  phase: TouchPhase,
  box: Size,
  image: Size,
  px: number,
  py: number,
  turn?: Turn,
): DeviceInput | undefined {
  const p = toDevicePoint(box, image, px, py, phase !== 'begin')
  return p ? { type: 'touch', phase, ...unturnPoint(p, turn) } : undefined
}

const KEYS: Record<string, Extract<DeviceInput, { type: 'key' }>['key']> = {
  Enter: 'enter',
  Backspace: 'backspace',
  Escape: 'escape',
  Tab: 'tab',
  ArrowUp: 'arrowUp',
  ArrowDown: 'arrowDown',
  ArrowLeft: 'arrowLeft',
  ArrowRight: 'arrowRight',
  Delete: 'delete',
  Home: 'home',
  End: 'end',
  PageUp: 'pageUp',
  PageDown: 'pageDown',
}
/** Keys that are sent with Shift. For the rest, Shift does not change the meaning. */
const SHIFTED = /^(Arrow|Home|End|Page|Tab|Enter)/

/** One key: special keys as key, a single character as text. Shortcuts (⌘ and ⌃ combinations) and unknown keys are not sent (⌥ characters are sent as characters). */
export function keyInput(e: {
  key: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
  shiftKey?: boolean
}): Extract<DeviceInput, { type: 'text' | 'key' }> | undefined {
  if (e.ctrlKey || e.metaKey) return undefined
  const key = KEYS[e.key]
  if (key) return { type: 'key', key, ...(e.shiftKey && SHIFTED.test(e.key) ? { shift: true } : {}) }
  // Only a single character (surrogate pairs included) counts as a character. Named keys such as 'Shift' and 'F5' are dropped.
  if ([...e.key].length === 1) return { type: 'text', text: e.key }
  return undefined
}
