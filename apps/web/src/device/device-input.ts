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

/** 누름은 화면 안에서만 시작한다. 끌기·뗌은 화면 밖으로 나가도 가장자리로 이어 보낸다. */
export function pointInput(phase: TouchPhase, box: Size, image: Size, px: number, py: number): DeviceInput | undefined {
  const p = toDevicePoint(box, image, px, py, phase !== 'begin')
  return p ? { type: 'touch', phase, ...p } : undefined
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

/**
 * 휠 이동을 스와이프로: start에서 누르고 이동량의 반대쪽으로 밀고(내용이 휠 방향으로 움직이도록) 뗀다.
 * 끝점은 0..1 안에 둔다.
 */
export function wheelSwipe(start: Point, delta: Point, steps = 6): DeviceInput[] {
  const end = { x: clamp01(start.x - delta.x), y: clamp01(start.y - delta.y) }
  const out: DeviceInput[] = [{ type: 'touch', phase: 'begin', x: start.x, y: start.y }]
  for (let i = 1; i <= steps; i++) {
    const t = i / steps
    out.push({
      type: 'touch',
      phase: 'move',
      x: start.x + (end.x - start.x) * t,
      y: start.y + (end.y - start.y) * t,
    })
  }
  out.push({ type: 'touch', phase: 'end', x: end.x, y: end.y })
  return out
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
}

/** 키 하나: 특수 키는 key, 글자 하나는 text. 단축키(⌘·⌃ 조합)와 모르는 키는 보내지 않는다(⌥ 글자는 글자로 보낸다). */
export function keyInput(e: {
  key: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
}): Extract<DeviceInput, { type: 'text' | 'key' }> | undefined {
  if (e.ctrlKey || e.metaKey) return undefined
  const key = KEYS[e.key]
  if (key) return { type: 'key', key }
  // 글자 하나(서로게이트 쌍 포함)만 글자로 본다. 'Shift'·'F5' 같은 이름 키는 버린다.
  if ([...e.key].length === 1) return { type: 'text', text: e.key }
  return undefined
}
