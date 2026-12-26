// Remembers window position, size, and maximized state (window-state.json). The calculation is kept in pure functions and tested.
import type { BrowserWindow } from 'electron'
import { DEFAULT_SKIN, SKIN_COLORS } from '@pitter/protocol'
import { readFileSync, writeFileSync } from 'node:fs'

export type Rect = { x: number; y: number; width: number; height: number }
/** background is the background color last shown. Keeps another skin's color from showing while the window opens. */
export type SavedState = Rect & { maximized?: boolean; background?: string }
export type Restored = {
  bounds: Partial<Rect> & { width: number; height: number }
  maximized: boolean
  background: string
}

export const DEFAULT_SIZE = { width: 1440, height: 900 }
/** The dark background of the default skin. */
export const DEFAULT_BACKGROUND = SKIN_COLORS[DEFAULT_SKIN].dark.canvas
export const isColor = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)
export const MIN_SIZE = { width: 1160, height: 700 }
/** The saved position is used only if at least this much of the window's top is on screen. */
const VISIBLE = 80

/** Restores the saved state to fit the current screens (work areas). If it is visible on none, drops the position and centers the window. */
export function restoreState(saved: SavedState | undefined, displays: Rect[]): Restored {
  if (!saved) return { bounds: { ...DEFAULT_SIZE }, maximized: false, background: DEFAULT_BACKGROUND }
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
    background: isColor(saved.background) ? saved.background : DEFAULT_BACKGROUND,
  }
}

export function loadState(file: string): SavedState | undefined {
  try {
    const v = JSON.parse(readFileSync(file, 'utf8')) as Partial<SavedState>
    if ([v.x, v.y, v.width, v.height].every((n) => typeof n === 'number' && Number.isFinite(n))) return v as SavedState
  } catch {
    // On first run or with a broken file, use the defaults.
  }
  return undefined
}

export function saveState(file: string, state: SavedState): void {
  writeFileSync(file, `${JSON.stringify(state)}\n`)
}

/** The screen reports the chosen skin's background as theme-color. The window uses the same color, and this returns the color to remember until next launch. */
export function followBackground(w: BrowserWindow, first: string): () => string {
  let background = first
  w.webContents.on('did-change-theme-color', (_e, color) => {
    if (!isColor(color)) return
    background = color
    w.setBackgroundColor(color)
  })
  return () => background
}
