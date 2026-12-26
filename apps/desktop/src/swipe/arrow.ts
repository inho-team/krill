import type { IpcRenderer } from 'electron'
import { SWIPE_SHOW } from './channels.js'
import type { SwipeDirection } from './gesture.js'

const HIDE_MS = 180
const SVG = 'http://www.w3.org/2000/svg'

/**
 * The arrow that follows the swipe. Pages are painted separately above the Pitter screen, so it is drawn inside the page.
 * It is in a closed shadow root, so it does not mix with the page's styles. The motion follows HistorySwipeIndicator in orca (MIT).
 */
export function drawSwipeArrow(ipc: Pick<IpcRenderer, 'on'>): void {
  let host: HTMLElement | undefined
  let dot: HTMLElement | undefined
  let hide: ReturnType<typeof setTimeout> | undefined
  let last: { direction: SwipeDirection; progress: number } | undefined

  const make = (direction: SwipeDirection) => {
    host?.remove()
    host = document.createElement('pitter-swipe')
    host.style.cssText = 'all:initial;position:fixed;inset:0;overflow:hidden;pointer-events:none;z-index:2147483647'
    dot = document.createElement('div')
    const side = direction === 'back' ? 'left' : 'right'
    dot.style.cssText = `position:absolute;top:50%;${side}:0;width:36px;height:36px;border-radius:50%;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 10px rgba(0,0,0,.35);transform-origin:${side}`
    const svg = document.createElementNS(SVG, 'svg')
    for (const [k, v] of Object.entries({
      width: 16,
      height: 16,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 2,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
    }))
      // prettier-ignore
      svg.setAttribute(k, String(v))
    const path = document.createElementNS(SVG, 'path')
    path.setAttribute('d', direction === 'back' ? 'M19 12H5m7 7-7-7 7-7' : 'M5 12h14m-7-7 7 7-7 7')
    svg.append(path)
    dot.append(svg)
    host.attachShadow({ mode: 'closed' }).append(dot)
    document.documentElement.append(host)
  }

  const paint = (v: { direction: SwipeDirection; progress: number }, tracking: boolean) => {
    if (!dot) return
    const armed = v.progress >= 1
    const near = Math.min(1, v.progress)
    const over = 12 * (1 - Math.exp(-Math.max(0, v.progress - 1) * 1.6))
    const sign = v.direction === 'back' ? 1 : -1
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches
    const x = still
      ? `${sign * 12}px`
      : tracking
        ? `calc(${sign * (near - 1) * 100}% + ${sign * (near * 12 + over)}px)`
        : armed
          ? `${sign * (20 + over)}px`
          : `${-sign * 100}%`
    const scale = still ? 1 : tracking ? (armed ? 1.06 : 0.85 + 0.15 * near) : armed ? 0.88 : 0.85
    Object.assign(dot.style, {
      transition: `${tracking ? 'background-color,color,scale' : 'opacity,transform,scale'} 150ms ease-out`,
      transform: `translate3d(${x}, -50%, 0)`,
      scale: String(scale),
      opacity: tracking ? (still ? String(near && 0.25 + 0.75 * near) : '1') : '0',
      background: armed ? '#3b82f6' : '#2b2d31',
      color: armed ? '#fff' : '#c9ccd3',
    })
  }

  ipc.on(SWIPE_SHOW, (_e, v: { direction: SwipeDirection; progress: number } | null) => {
    clearTimeout(hide)
    if (v) {
      if (!host?.isConnected || last?.direction !== v.direction) make(v.direction)
      last = v
      return paint(v, true)
    }
    if (last) paint(last, false)
    hide = setTimeout(() => {
      host?.remove()
      host = dot = last = undefined
    }, HIDE_MS)
  })
}
