import { useCallback, useState, useSyncExternalStore } from 'react'
import { RAIL_WIDTH } from './AppRail.js'
import { panelLayoutFor } from './panel-layout.js'

export type Side = 'left' | 'right'
export type PanelWidths = Record<Side, number>

export const DEFAULT_WIDTHS: PanelWidths = { left: 280, right: 360 }
export const MIN_WIDTHS: PanelWidths = { left: 220, right: 280 }
export const MAX_WIDTHS: PanelWidths = { left: 480, right: 720 }
/** 패널을 넓혀도 가운데에 남기는 폭. */
const CENTER_MIN = 560
/** 패널마다 바깥에 붙는 테두리 1px. */
const BORDER = 1
const KEY = 'pitter.panelWidths'

const clamp = (side: Side, w: number) => Math.round(Math.min(Math.max(w, MIN_WIDTHS[side]), MAX_WIDTHS[side]))

const expanded = { left: false, right: false }

/** 저장한 폭을 지금 창에 맞춘다. 가운데가 좁아지면 오른쪽을 먼저, 그다음 왼쪽을 줄인다. */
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

/** 한쪽을 끌 때 갈 수 있는 가장 넓은 폭. 다른 쪽 패널은 밀지 않는다. */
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

/** 양옆 패널의 폭. 이 기기에 기억한다. */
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
          // 저장하지 못해도 이번 창에서는 바뀐 폭을 쓴다.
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
