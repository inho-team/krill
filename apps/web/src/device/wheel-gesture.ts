import type { Point, TouchPhase } from './device-input.js'

// 휠·트랙패드 스크롤을 손가락 하나의 끌기로 바꾼다. orca의 use-emulator-wheel-gesture와 같은 움직임이다.
// 굴리는 동안 손가락을 떼지 않고 따라가다가, 멈추면 천천히 놓아 화면이 더 미끄러지지 않게 한다.

/** iOS는 화면 가장자리를 시스템 제스처로 쓴다. 손가락은 이 안에서만 움직인다. */
const [LOW, HIGH] = [0.12, 0.88]
const FRAME_MS = 16
const RELEASE_MS = 80
const TINY = 1e-9

/** 한 걸음: 가장자리에 닿아 있으면 반대쪽에서 다시 시작하고, 넘지 않는 만큼만 간다. */
export function wheelStep(point: Point, delta: Point): { start: Point; end: Point } | undefined {
  if (Math.hypot(delta.x, delta.y) < TINY) return undefined
  const start = { x: Math.max(LOW, Math.min(HIGH, point.x)), y: Math.max(LOW, Math.min(HIGH, point.y)) }
  for (const axis of ['x', 'y'] as const) {
    if (start[axis] <= LOW && delta[axis] < 0) start[axis] = HIGH
    else if (start[axis] >= HIGH && delta[axis] > 0) start[axis] = LOW
  }
  const limit = (d: number) => (d < 0 ? LOW : HIGH)
  const room = (axis: 'x' | 'y') => (delta[axis] === 0 ? Infinity : (limit(delta[axis]) - start[axis]) / delta[axis])
  const [rx, ry] = [room('x'), room('y')]
  const part = Math.min(1, rx, ry)
  return {
    start,
    end: {
      x: part === rx ? limit(delta.x) : start.x + delta.x * part,
      y: part === ry ? limit(delta.y) : start.y + delta.y * part,
    },
  }
}

export type WheelGesture = {
  /** 손가락이 갈 거리(기기 화면 비율)를 더한다. */
  roll(at: Point, delta: Point): void
  /** 손가락을 바로 뗀다. */
  cancel(): void
}

export function createWheelGesture(touch: (phase: TouchPhase, p: Point) => void): WheelGesture {
  let g:
    | { at: Point; left: Point; timer: ReturnType<typeof setTimeout> | undefined; tail: number; first: boolean }
    | undefined

  const cancel = () => {
    const was = g
    g = undefined
    if (!was) return
    clearTimeout(was.timer)
    touch('end', was.at)
  }
  const advance = () => {
    if (!g) return
    const far = Math.hypot(g.left.x, g.left.y)
    // 끝은 고르게 나눠 천천히 놓는다. 마지막에 크게 움직이면 화면이 미끄러진다.
    if (g.tail === 0 && !g.first && far <= 0.01) g.tail = 6
    const part = g.tail > 0 ? 1 / g.tail : g.first ? Math.min(0.9, 0.012 / far) : 0.35
    const step = wheelStep(g.at, { x: g.left.x * part, y: g.left.y * part })
    if (!step) {
      g.timer = setTimeout(cancel, RELEASE_MS)
      return
    }
    if (step.start.x !== g.at.x || step.start.y !== g.at.y) {
      // 화면 끝까지 갔다. 손가락을 떼고 반대쪽에서 이어 민다.
      touch('end', g.at)
      touch('begin', step.start)
      g.at = step.start
      g.first = true
    } else {
      g.first = false
      const moved = { x: step.end.x - step.start.x, y: step.end.y - step.start.y }
      if (g.tail > 0 && Math.hypot(moved.x, moved.y) >= far * part - TINY) g.tail--
      g.left = { x: g.left.x - moved.x, y: g.left.y - moved.y }
      g.at = step.end
      touch('move', step.end)
    }
    const done = Math.hypot(g.left.x, g.left.y) < TINY
    g.timer = done ? setTimeout(cancel, RELEASE_MS) : setTimeout(advance, FRAME_MS)
  }

  return {
    cancel,
    roll(at, delta) {
      if (!g) {
        const step = wheelStep(at, delta)
        if (!step) return
        touch('begin', step.start)
        g = { at: step.start, left: { x: 0, y: 0 }, timer: undefined, tail: 0, first: true }
      }
      const waiting = Math.hypot(g.left.x, g.left.y) >= TINY
      g.left = { x: g.left.x + delta.x, y: g.left.y + delta.y }
      g.tail = 0
      // 이미 움직이는 중이면 그 걸음이 이어 받는다. iOS는 누른 순간과 같은 프레임의 첫 움직임을 버린다.
      if (waiting) return
      clearTimeout(g.timer)
      g.timer = setTimeout(advance, FRAME_MS)
    },
  }
}
