import { clamp, planCursorPath, type CursorBounds, type CursorPath, type CursorPoint } from './path.js'

// The spring that drives the cursor's motion, and motions chosen by distance. Ported from orca's (MIT) agent-cursor.

export type SpringConfig = { response: number; damping: number }
export const VISIBILITY: SpringConfig = { response: 0.42, damping: 0.86 }
export const POSITION: SpringConfig = { response: 0.19, damping: 0.9 }
export const HEADING: SpringConfig = { response: 0.12, damping: 0.9 }
export const STRETCH: SpringConfig = { response: 0.2, damping: 0.85 }
export const PROGRESS_DAMPING = 0.9
export const LEAN: SpringConfig = { response: 0.055, damping: 0.82 }
export const SQUASH_SPRING: SpringConfig = { response: 0.12, damping: 0.86 }
/** A spring configured like SwiftUI's spring(response:dampingFraction:). */
export class Spring {
  velocity = 0
  target: number

  value: number
  config: SpringConfig

  constructor(value: number, config: SpringConfig) {
    this.value = value
    this.config = config
    this.target = value
  }

  snap(value: number): void {
    this.value = value
    this.target = value
    this.velocity = 0
  }
  /** Matches the angle by turning the shorter way. */
  aimAngle(degrees: number): void {
    let delta = (degrees - this.value) % 360
    if (delta > 180) {
      delta -= 360
    } else if (delta < -180) {
      delta += 360
    }
    this.target = this.value + delta
  }

  tick(dt: number): void {
    // Clamped so a short response does not destabilize the fixed-step calculation.
    const stiffness = Math.min((2 * Math.PI) ** 2 / this.config.response ** 2, 1 / (2 * dt * dt))
    const damping = 2 * Math.sqrt(stiffness) * this.config.damping
    const acceleration = stiffness * (this.target - this.value) - damping * this.velocity
    this.velocity += acceleration * dt
    this.value += this.velocity * dt
    if (this.settled()) {
      this.snap(this.target)
    }
  }

  settled(): boolean {
    return Math.abs(this.target - this.value) < 0.01 && Math.abs(this.velocity) < 0.06
  }
}

/** Closer than this it glides straight; farther, it flies along a curve. */
const SCOOT_MAX_PX = 196
const LEAN_DEG = 70

export type CursorMotion =
  | {
      mode: 'path'
      path: CursorPath
      end: CursorPoint
      progress: Spring
      position: SpringConfig
    }
  | {
      mode: 'scoot'
      start: CursorPoint
      end: CursorPoint
      axisDeg: number
      leanDeg: number
    }

export function planCursorMotion(from: CursorPoint, to: CursorPoint, bounds: CursorBounds): CursorMotion | null {
  const travel = Math.hypot(to.x - from.x, to.y - from.y)
  if (travel < 0.5) {
    return null
  }
  if (travel <= SCOOT_MAX_PX) {
    const dx = (to.x - from.x) / travel
    const dy = (to.y - from.y) / travel
    return {
      mode: 'scoot',
      start: { ...from },
      end: { ...to },
      axisDeg: (Math.atan2(dy, dx) * 180) / Math.PI,
      leanDeg: clamp(dx * 0.75 - dy * 0.62, -1, 1) * LEAN_DEG,
    }
  }
  const planned = planCursorPath(from, to, bounds)
  const progress = new Spring(0, { response: planned.response, damping: PROGRESS_DAMPING })
  progress.target = 1
  const response = clamp(planned.response * 0.18, 0.035, 0.12)
  return {
    mode: 'path',
    path: planned.path,
    end: { ...to },
    progress,
    position: { response, damping: POSITION.damping },
  }
}
