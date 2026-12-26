/** One finger. Coordinates are px relative to the page. */
export type Touch = { id: number; x: number; y: number }
export type Box = { left: number; top: number; width: number; height: number }
/** The current view: the zoom factor and the offset from the screen center (px). */
export type View = { scale: number; x: number; y: number }

/** What a gesture produced. Coordinates are px relative to the page; the caller converts them to ratios of the computer screen. */
export type Act =
  /** Moves there and presses or releases a button. count is the number of consecutive clicks (1–3). */
  | { kind: 'pointer'; x: number; y: number; buttons: 0 | 1 | 2; count: number }
  | { kind: 'wheel'; dx: number; dy: number }
  | { kind: 'view'; view: View }

export const FIT: View = { scale: 1, x: 0, y: 0 }
const MAX_SCALE = 6
/** It is a tap until it moves this far. */
const SLOP = 10
const LONG_MS = 500
/** The time and distance that count as consecutive taps. A finger is less precise than a mouse. */
const AGAIN_MS = 500
const AGAIN_PX = 28
/** Once two fingers move this far, decide between zoom and scroll. */
const DECIDE = 12
/** Wheel px sent per 1 px of finger movement. */
const WHEEL = 2.5

const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n))
const dist = (a: Touch, b: Touch) => Math.hypot(a.x - b.x, a.y - b.y)
const mid = (a: Touch, b: Touch) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })

/** Adjusts the offset so the screen does not leave its area. */
export function clampView(v: View, stage: { width: number; height: number }): View {
  const scale = clamp(v.scale, 1, MAX_SCALE)
  const mx = (stage.width * (scale - 1)) / 2
  const my = (stage.height * (scale - 1)) / 2
  return { scale, x: clamp(v.x, -mx, mx), y: clamp(v.y, -my, my) }
}

type State =
  | { kind: 'idle' }
  /** One finger is down. Whether it is a tap or a drag is not known yet. */
  | { kind: 'press'; id: number; x: number; y: number; at: number }
  | { kind: 'drag'; id: number; x: number; y: number }
  /** Two fingers. mode is decided from the movement. */
  | {
      kind: 'two'
      a: Touch
      b: Touch
      at: number
      mode?: 'zoom' | 'scroll'
      from: View
      last: { x: number; y: number }
    }
  /** This gesture is over. Do nothing until all fingers are lifted. */
  | { kind: 'spent' }

/**
 * Turns finger movement into computer control.
 * One finger: tap to click, drag to drag, long press to right-click. Two fingers: slide together to scroll, spread to zoom (keep sliding to pan), tap together to right-click.
 * The clock comes from outside: tick must be called for a long press to be noticed.
 */
export class Gestures {
  private state: State = { kind: 'idle' }
  private view: View = FIT
  private click = { count: 0, at: -Infinity, x: 0, y: 0, buttons: 0 }

  constructor(private stage: { width: number; height: number }) {}

  resize(stage: { width: number; height: number }): Act[] {
    this.stage = stage
    return this.setView(this.view)
  }

  fit(): Act[] {
    return this.setView(FIT)
  }

  /** When the long press will be noticed. undefined if there is none. */
  get longAt(): number | undefined {
    return this.state.kind === 'press' ? this.state.at + LONG_MS : undefined
  }

  /** Stops control. Anything being dragged is released where it is. */
  cancel(): Act[] {
    const s = this.state
    this.state = { kind: 'idle' }
    return s.kind === 'drag' ? [{ kind: 'pointer', x: s.x, y: s.y, buttons: 0, count: 1 }] : []
  }

  /** Call whenever the touching fingers change (touch, move and lift alike). */
  touch(touches: Touch[], now: number): Act[] {
    const s = this.state
    if (touches.length === 0) return this.lifted(now)
    if (s.kind === 'spent') return []
    if (touches.length >= 2) {
      const [a, b] = touches as [Touch, Touch]
      if (s.kind !== 'two') {
        // If another finger touches during a drag, end the drag.
        const out = this.cancel()
        this.state = { kind: 'two', a, b, at: now, from: this.view, last: mid(a, b) }
        return out
      }
      return this.two(s, a, b)
    }
    const one = touches[0]!
    if (s.kind === 'two') {
      // With only one finger left, this gesture is over. The remaining finger does not drag.
      this.state = { kind: 'spent' }
      return []
    }
    if (s.kind === 'idle') {
      this.state = { kind: 'press', id: one.id, x: one.x, y: one.y, at: now }
      return []
    }
    if (s.kind === 'press') {
      if (Math.hypot(one.x - s.x, one.y - s.y) < SLOP) return []
      this.state = { kind: 'drag', id: one.id, x: one.x, y: one.y }
      // Press where it first touched and drag to the current spot.
      return [
        { kind: 'pointer', x: s.x, y: s.y, buttons: 0, count: 1 },
        { kind: 'pointer', x: s.x, y: s.y, buttons: 1, count: 1 },
        { kind: 'pointer', x: one.x, y: one.y, buttons: 1, count: 1 },
      ]
    }
    this.state = { kind: 'drag', id: one.id, x: one.x, y: one.y }
    return [{ kind: 'pointer', x: one.x, y: one.y, buttons: 1, count: 1 }]
  }

  /** Time has passed. Holding still for long is a right-click. */
  tick(now: number): Act[] {
    const s = this.state
    if (s.kind !== 'press' || now < s.at + LONG_MS) return []
    this.state = { kind: 'spent' }
    return this.press(s.x, s.y, 2, now)
  }

  private lifted(now: number): Act[] {
    const s = this.state
    this.state = { kind: 'idle' }
    if (s.kind === 'press') return this.press(s.x, s.y, 1, now)
    if (s.kind === 'drag') return [{ kind: 'pointer', x: s.x, y: s.y, buttons: 0, count: 1 }]
    // Tapped with two fingers.
    if (s.kind === 'two' && !s.mode && now - s.at < LONG_MS) return this.press(s.last.x, s.last.y, 2, now)
    return []
  }

  /** Clicks that spot once. Clicking the same spot in a row raises the count. */
  private press(x: number, y: number, buttons: 1 | 2, now: number): Act[] {
    const c = this.click
    const again = buttons === c.buttons && now - c.at < AGAIN_MS && Math.hypot(x - c.x, y - c.y) < AGAIN_PX
    const count = again ? (c.count % 3) + 1 : 1
    this.click = { count, at: now, x, y, buttons }
    return [
      { kind: 'pointer', x, y, buttons: 0, count },
      { kind: 'pointer', x, y, buttons, count },
      { kind: 'pointer', x, y, buttons: 0, count },
    ]
  }

  private two(s: State & { kind: 'two' }, a: Touch, b: Touch): Act[] {
    const at = mid(a, b)
    const start = mid(s.a, s.b)
    const spread = dist(a, b) - dist(s.a, s.b)
    const moved = Math.hypot(at.x - start.x, at.y - start.y)
    if (!s.mode) {
      if (Math.abs(spread) < DECIDE && moved < DECIDE) return []
      s.mode = Math.abs(spread) > moved ? 'zoom' : 'scroll'
      s.last = at
      if (s.mode === 'scroll') return []
    }
    if (s.mode === 'scroll') {
      // Sliding the fingers up moves the content up (the wheel goes down).
      const act: Act = { kind: 'wheel', dx: (s.last.x - at.x) * WHEEL, dy: (s.last.y - at.y) * WHEEL }
      s.last = at
      return act.dx === 0 && act.dy === 0 ? [] : [act]
    }
    // Keep the point that was first between the two fingers between them now.
    const scale = clamp((s.from.scale * dist(a, b)) / Math.max(dist(s.a, s.b), 1), 1, MAX_SCALE)
    const cx = this.stage.width / 2
    const cy = this.stage.height / 2
    const k = scale / s.from.scale
    return this.setView({
      scale,
      x: at.x - cx - (start.x - cx - s.from.x) * k,
      y: at.y - cy - (start.y - cy - s.from.y) * k,
    })
  }

  private setView(v: View): Act[] {
    const next = clampView(v, this.stage)
    const same = next.scale === this.view.scale && next.x === this.view.x && next.y === this.view.y
    this.view = next
    return same ? [] : [{ kind: 'view', view: next }]
  }
}
