import { useCallback, useState, useSyncExternalStore } from 'react'
import { RAIL_WIDTH } from './AppRail.js'
import { panelLayoutFor } from './panel-layout.js'

export type Side = 'left' | 'right'
export type PanelWidths = Record<Side, number>

export const DEFAULT_WIDTHS: PanelWidths = { left: 280, right: 360 }
export const MIN_WIDTHS: PanelWidths = { left: 220, right: 280 }
export const MAX_WIDTHS: PanelWidths = { left: 480, right: 720 }
/** The width left for the center even when panels are widened. */
const CENTER_MIN = 560
/** The 1px border on the outside of each panel. */
const BORDER = 1
const KEY = 'pitter.panelWidths'

const clamp = (side: Side, w: number) => Math.round(Math.min(Math.max(w, MIN_WIDTHS[side]), MAX_WIDTHS[side]))

const expanded = { left: false, right: false }

/** Fits the saved widths to the current window. When the center gets narrow, shrinks the right side first, then the left. */
export function fitWidths(want: PanelWidths, vw: number, collapsed = expanded): PanelWidths {
  const layout = panelLayoutFor(vw)
  const left = clamp('left', want.left)
  const right = clamp('right', want.right)
  const showLeft = layout.left === 'docked' && !collapsed.left
  const showRight = layout.right === 'docked' && !collapsed.right
  if (!showLeft)
    return { left, right: showRight ? clamp('right', Math.min(right, vw - RAIL_WIDTH - CENTER_MIN - BORDER)) : right }
  const both = showRight
  const room = vw - RAIL_WIDTH - CENTER_MIN - BORDER * (both ? 2 : 1)
  if (!both) return { left: clamp('left', Math.min(left, room)), right }
  const r = clamp('right', Math.min(right, room - left))
  return { left: clamp('left', Math.min(left, room - r)), right: r }
}

/** The widest one side can be dragged. Does not push the other panel. */
export function maxWidth(side: Side, now: PanelWidths, vw: number, collapsed = expanded): number {
  const both = panelLayoutFor(vw).right === 'docked' && !collapsed.left && !collapsed.right
  const other = both ? now[side === 'left' ? 'right' : 'left'] : 0
  return Math.max(
    MIN_WIDTHS[side],
    Math.min(MAX_WIDTHS[side], vw - RAIL_WIDTH - CENTER_MIN - other - BORDER * (both ? 2 : 1)),
  )
}

function load(): PanelWidths {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<PanelWidths> | null
    const one = (side: Side) => (Number.isFinite(v?.[side]) ? clamp(side, v![side]!) : DEFAULT_WIDTHS[side])
    return { left: one('left'), right: one('right') }
  } catch {
    return DEFAULT_WIDTHS
  }
}

const subscribe = (cb: () => void) => {
  window.addEventListener('resize', cb)
  return () => window.removeEventListener('resize', cb)
}

/** The widths of the side panels. Remembered on this device. */
export function usePanelWidths(collapsed = expanded) {
  const vw = useSyncExternalStore(subscribe, () => window.innerWidth)
  const [want, setWant] = useState(load)
  const widths = fitWidths(want, vw, collapsed)
  const resize = useCallback(
    (side: Side, w: number) => {
      setWant((old) => {
        const now = fitWidths(old, window.innerWidth, collapsed)
        const next = { ...old, [side]: clamp(side, Math.min(w, maxWidth(side, now, window.innerWidth, collapsed))) }
        try {
          localStorage.setItem(KEY, JSON.stringify(next))
        } catch {
          // Uses the changed width in this window even if it cannot be saved.
        }
        return next
      })
    },
    [collapsed],
  )
  return {
    widths,
    max: { left: maxWidth('left', widths, vw, collapsed), right: maxWidth('right', widths, vw, collapsed) },
    resize,
  }
}
