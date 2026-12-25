import type { DeviceInput } from '@pitter/protocol'

// 마우스·휠·키 → Pitter DeviceInput(좌표 0..1). 화면(React) 없이 시험하는 순수 함수만 둔다.

export type Size = { width: number; height: number }
export type Rect = { x: number; y: number; width: number; height: number }
export type Point = { x: number; y: number }
export type TouchPhase = 'begin' | 'move' | 'end'

const clamp01 = (v: number) => Math.min(1, Math.max(0, v))

/** 칸(box) 안에 기기 화면(image)을 비율 그대로 맞춘(contain) 자리. */
export function containRect(box: Size, image: Size): Rect {
  if (box.width <= 0 || box.height <= 0 || image.width <= 0 || image.height <= 0)
    return { x: 0, y: 0, width: Math.max(0, box.width), height: Math.max(0, box.height) }
  const scale = Math.min(box.width / image.width, box.height / image.height)
  const width = image.width * scale
  const height = image.height * scale
  return { x: (box.width - width) / 2, y: (box.height - height) / 2, width, height }
}

/**
 * 칸 안 위치(px, 칸 왼쪽 위 기준)를 기기 화면 0..1로 바꾼다.
 * clamp가 거짓이면 화면 밖(여백)은 undefined, 참이면 가장자리에 붙인다.
 */
export function toDevicePoint(box: Size, image: Size, px: number, py: number, clamp: boolean): Point | undefined {
  const r = containRect(box, image)
  if (r.width <= 0 || r.height <= 0) return undefined
  const x = (px - r.x) / r.width
  const y = (py - r.y) / r.height
  if (!clamp && (x < 0 || x > 1 || y < 0 || y > 1)) return undefined
  return { x: clamp01(x), y: clamp01(y) }
}

/** 휠 한 번의 이동량을 기기 화면 비율로 바꾼다(deltaMode 1은 줄, 2는 쪽). */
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

/** 그림을 바로 세우려고 돌린 각도(시계 방향). */
export type Turn = 90 | -90 | 180 | undefined
/** 돌려 세운 화면의 위치를 기기 그림의 위치로 되돌린다. */
export function unturnPoint(p: Point, turn: Turn): Point {
  if (turn === 90) return { x: p.y, y: 1 - p.x }
  if (turn === -90) return { x: 1 - p.y, y: p.x }
  return turn === 180 ? { x: 1 - p.x, y: 1 - p.y } : p
}
/** 돌려 세운 화면의 이동량을 기기 그림의 이동량으로 되돌린다. */
export function unturnDelta(d: Point, turn: Turn): Point {
  if (turn === 90) return { x: d.y, y: -d.x }
  if (turn === -90) return { x: -d.y, y: d.x }
  return turn === 180 ? { x: -d.x, y: -d.y } : d
}
export const turnedSize = (s: Size, turn: Turn): Size =>
  turn === 90 || turn === -90 ? { width: s.height, height: s.width } : s

/** 홈 막대가 있는 띠(보이는 화면의 아래 7%). */
const HOME_BAND = 0.93
/** 홈 막대에서 시작한 끌기의 가장자리 번호. 기기 그림 기준이라 돌린 각도에 따라 다르다. */
export function homeEdge(shown: Point, turn: Turn): 1 | 2 | 3 | 4 | undefined {
  if (shown.y < HOME_BAND) return undefined
  return turn === 90 ? 4 : turn === -90 ? 1 : turn === 180 ? 2 : 3
}

/**
 * 폰 앱의 손가락. 누름은 화면 안에서만 시작하고, 끌기와 뗌은 밖으로 나가도 가장자리로 이어 보낸다.
 * image는 돌려 세운 크기다.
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
/** Shift를 함께 보낼 키. 나머지는 Shift가 뜻을 바꾸지 않는다. */
const SHIFTED = /^(Arrow|Home|End|Page|Tab|Enter)/

/** 키 하나: 특수 키는 key, 글자 하나는 text. 단축키(⌘·⌃ 조합)와 모르는 키는 보내지 않는다(⌥ 글자는 글자로 보낸다). */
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
  // 글자 하나(서로게이트 쌍 포함)만 글자로 본다. 'Shift'·'F5' 같은 이름 키는 버린다.
  if ([...e.key].length === 1) return { type: 'text', text: e.key }
  return undefined
}
