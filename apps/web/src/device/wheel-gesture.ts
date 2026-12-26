import type { Point, TouchPhase } from './device-input.js'

// Turns wheel and trackpad scrolling into a one-finger drag. Moves the same way as orca's use-emulator-wheel-gesture.
// The finger follows without lifting while scrolling, and lets go slowly once it stops, so the screen does not glide further.

/** iOS uses the screen edges for system gestures. The finger moves only inside this area. */
const [LOW, HIGH] = [0.12, 0.88]
const FRAME_MS = 16
const RELEASE_MS = 80
const TINY = 1e-9

/** One step: if touching an edge, starts again from the opposite side, and goes only as far as stays inside. */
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
  /** Adds to the distance the finger should travel (ratio of the device screen). */
  roll(at: Point, delta: Point): void
  /** Lifts the finger right away. */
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
    // The end is spread evenly for a slow release. A large last movement would make the screen glide.
    if (g.tail === 0 && !g.first && far <= 0.01) g.tail = 6
    const part = g.tail > 0 ? 1 / g.tail : g.first ? Math.min(0.9, 0.012 / far) : 0.35
    const step = wheelStep(g.at, { x: g.left.x * part, y: g.left.y * part })
    if (!step) {
      g.timer = setTimeout(cancel, RELEASE_MS)
      return
    }
    if (step.start.x !== g.at.x || step.start.y !== g.at.y) {
      // Reached the end of the screen. Lifts the finger and continues from the opposite side.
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
      // If already moving, that step takes this over. iOS drops the first movement in the same frame as the press.
      if (waiting) return
      clearTimeout(g.timer)
      g.timer = setTimeout(advance, FRAME_MS)
    },
  }
}
