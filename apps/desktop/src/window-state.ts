// 창 위치·크기·최대화를 기억한다(window-state.json). 계산은 순수 함수로 두고 시험한다.
import { readFileSync, writeFileSync } from 'node:fs'

export type Rect = { x: number; y: number; width: number; height: number }
export type SavedState = Rect & { maximized?: boolean }
export type Restored = { bounds: Partial<Rect> & { width: number; height: number }; maximized: boolean }

export const DEFAULT_SIZE = { width: 1440, height: 900 }
export const MIN_SIZE = { width: 1160, height: 700 }
/** 창 머리가 화면 안에 이만큼은 보여야 저장한 위치를 쓴다. */
const VISIBLE = 80

/** 저장한 상태를 지금 화면들(작업 영역)에 맞춰 되살린다. 어느 화면에도 안 보이면 위치를 버리고 가운데에 띄운다. */
export function restoreState(saved: SavedState | undefined, displays: Rect[]): Restored {
  if (!saved) return { bounds: { ...DEFAULT_SIZE }, maximized: false }
  const width = Math.max(saved.width, MIN_SIZE.width)
  const height = Math.max(saved.height, MIN_SIZE.height)
  const visible = displays.some(
    (d) =>
      saved.x + Math.min(width, VISIBLE) > d.x &&
      saved.x < d.x + d.width - VISIBLE / 2 &&
      saved.y >= d.y - 10 &&
      saved.y < d.y + d.height - VISIBLE / 2,
  )
  return {
    bounds: visible ? { x: saved.x, y: saved.y, width, height } : { width, height },
    maximized: saved.maximized ?? false,
  }
}

export function loadState(file: string): SavedState | undefined {
  try {
    const v = JSON.parse(readFileSync(file, 'utf8')) as Partial<SavedState>
    if ([v.x, v.y, v.width, v.height].every((n) => typeof n === 'number' && Number.isFinite(n))) return v as SavedState
  } catch {
    // 처음 실행이거나 깨진 파일이면 기본값을 쓴다.
  }
  return undefined
}

export function saveState(file: string, state: SavedState): void {
  writeFileSync(file, `${JSON.stringify(state)}\n`)
}
