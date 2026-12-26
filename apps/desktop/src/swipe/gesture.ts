// Turns a two-finger swipe into one back or forward. Ported from history-swipe-gesture.ts in orca (MIT)
// (source: packages/orca-client/NOTICE.md).

export type SwipeDirection = 'back' | 'forward'

export type SwipeWheel = {
  gestureId: number
  deltaX: number
  deltaY: number
  /** It was over something that scrolls sideways, or the page handled it itself. */
  blocked: boolean
}

export type SwipeUpdate =
  | { kind: 'progress'; direction: SwipeDirection; progress: number }
  | { kind: 'commit'; direction: SwipeDirection }
  | { kind: 'cancel' }

// Distance moved on the trackpad (CSS px). Feels similar to Safari.
export const TRIGGER_DISTANCE = 120
const AXIS_LOCK_DISTANCE = 12
const AXIS_LOCK_RATIO = 1.4
const MAX_PROGRESS = 2.5

type GestureState =
  | { kind: 'idle' }
  | { kind: 'pending'; sumX: number; sumY: number }
  | { kind: 'tracking'; direction: SwipeDirection; distance: number }
  // Not a swipe, or already decided. The rest is ignored.
  | { kind: 'ignored' }

/** Collects the wheel values of one swipe and navigates only once, when the fingers lift after swiping far enough. */
export class SwipeGesture {
  private static generation = 0
  private activeId: number | null = null
  private state: GestureState = { kind: 'idle' }

  get isDeciding(): boolean {
    return this.state.kind === 'pending' || this.state.kind === 'tracking'
  }

  begin(): number {
    this.activeId = ++SwipeGesture.generation
    this.state = { kind: 'pending', sumX: 0, sumY: 0 }
    return this.activeId
  }

  /** The fingers lifted. The momentum that follows is ignored. */
  release(): SwipeUpdate | null {
    const state = this.state
    if (state.kind === 'pending') {
      this.state = { kind: 'ignored' }
      return null
    }
    if (state.kind !== 'tracking') {
      return null
    }
    this.state = { kind: 'ignored' }
    return state.distance >= TRIGGER_DISTANCE ? { kind: 'commit', direction: state.direction } : { kind: 'cancel' }
  }

  /** The gesture ended. */
  end(): SwipeUpdate | null {
    const update = this.release()
    this.activeId = null
    this.state = { kind: 'idle' }
    return update
  }

  record(wheel: SwipeWheel): SwipeUpdate | null {
    const state = this.state
    if (wheel.gestureId !== this.activeId) {
      return null
    }
    if (state.kind === 'pending') {
      if (wheel.blocked) {
        this.state = { kind: 'ignored' }
        return null
      }
      state.sumX += wheel.deltaX
      state.sumY += wheel.deltaY
      const absX = Math.abs(state.sumX)
      const absY = Math.abs(state.sumY)
      if (absX + absY < AXIS_LOCK_DISTANCE) {
        return null
      }
      if (absX <= absY * AXIS_LOCK_RATIO) {
        this.state = { kind: 'ignored' }
        return null
      }
      this.state = {
        kind: 'tracking',
        direction: state.sumX < 0 ? 'back' : 'forward',
        distance: absX,
      }
      return this.progress()
    }
    if (state.kind !== 'tracking') {
      return null
    }
    // Once decided as sideways, vertical wobble does not matter.
    const delta = state.direction === 'back' ? -wheel.deltaX : wheel.deltaX
    // Going back does not change the direction.
    state.distance = Math.max(0, state.distance + delta)
    return this.progress()
  }

  private progress(): SwipeUpdate | null {
    const state = this.state
    if (state.kind !== 'tracking') {
      return null
    }
    return {
      kind: 'progress',
      direction: state.direction,
      progress: Math.min(MAX_PROGRESS, state.distance / TRIGGER_DISTANCE),
    }
  }
}

export function readSwipeWheel(value: unknown): SwipeWheel | null {
  if (
    typeof value !== 'object' ||
    value === null ||
    !('gestureId' in value) ||
    typeof value.gestureId !== 'number' ||
    !Number.isSafeInteger(value.gestureId) ||
    !('deltaX' in value) ||
    typeof value.deltaX !== 'number' ||
    !Number.isFinite(value.deltaX) ||
    !('deltaY' in value) ||
    typeof value.deltaY !== 'number' ||
    !Number.isFinite(value.deltaY) ||
    !('blocked' in value) ||
    typeof value.blocked !== 'boolean'
  ) {
    return null
  }
  return {
    gestureId: value.gestureId,
    deltaX: value.deltaX,
    deltaY: value.deltaY,
    blocked: value.blocked,
  }
}
