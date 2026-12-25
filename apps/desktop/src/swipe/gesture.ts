// 두 손가락으로 미는 동작을 뒤로·앞으로 한 번으로 바꾼다. orca(MIT)의 history-swipe-gesture.ts를 옮겼다
// (출처: packages/orca-client/NOTICE.md).

export type SwipeDirection = 'back' | 'forward'

export type SwipeWheel = {
  gestureId: number
  deltaX: number
  deltaY: number
  /** 옆으로 움직이는 것 위였거나 페이지가 스스로 처리했다. */
  blocked: boolean
}

export type SwipeUpdate =
  | { kind: 'progress'; direction: SwipeDirection; progress: number }
  | { kind: 'commit'; direction: SwipeDirection }
  | { kind: 'cancel' }

// 트랙패드에서 움직인 거리(CSS px). Safari와 비슷한 느낌이다.
export const TRIGGER_DISTANCE = 120
const AXIS_LOCK_DISTANCE = 12
const AXIS_LOCK_RATIO = 1.4
const MAX_PROGRESS = 2.5

type GestureState =
  | { kind: 'idle' }
  | { kind: 'pending'; sumX: number; sumY: number }
  | { kind: 'tracking'; direction: SwipeDirection; distance: number }
  // 미는 동작이 아니거나 이미 정했다. 나머지는 보지 않는다.
  | { kind: 'ignored' }

/** 한 번 민 동안의 휠 값을 모아, 충분히 민 뒤 손을 떼면 한 번만 옮긴다. */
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

  /** 손을 뗐다. 뒤따르는 관성은 보지 않는다. */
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

  /** 동작이 끝났다. */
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
    // 옆으로 정해진 뒤에는 위아래로 흔들려도 상관하지 않는다.
    const delta = state.direction === 'back' ? -wheel.deltaX : wheel.deltaX
    // 되돌아가도 방향은 바뀌지 않는다.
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
