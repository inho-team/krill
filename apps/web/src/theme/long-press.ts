import { useEffect, useRef, type MouseEvent, type PointerEvent } from 'react'

const HOLD_MS = 500
const SLOP_PX = 10

/**
 * Blocks the click the browser synthesizes when the finger lifts. That click lands not on the pressed element but on whatever just opened there,
 * closing it or pressing the button under the finger.
 */
function swallowRelease() {
  const done = new AbortController()
  const { signal } = done
  const end = (e: TouchEvent) => {
    if (e.cancelable) e.preventDefault()
    done.abort()
  }
  window.addEventListener('touchend', end, { capture: true, passive: false, signal })
  window.addEventListener('touchcancel', () => done.abort(), { capture: true, signal })
}

/**
 * Calls onLong after a 500ms touch. iOS Safari sends no contextmenu on a long press, so it is timed here.
 * Stops if it moves more than 10px (a scroll) or is cancelled. Right-click and Android's contextmenu lead to the same place.
 * The returned handlers can be shared by several elements (el is the pressed one).
 */
export function useLongPress(onLong: (x: number, y: number, el: HTMLElement) => void) {
  const press = useRef<{ x: number; y: number; timer: ReturnType<typeof setTimeout> }>(undefined)
  /** Whether this press already opened a menu. Blocks the mousedown, click and contextmenu that follow. */
  const fired = useRef(false)
  const cancel = () => {
    clearTimeout(press.current?.timer)
    press.current = undefined
  }
  useEffect(() => () => clearTimeout(press.current?.timer), [])
  const swallow = (e: MouseEvent) => {
    if (!fired.current) return
    e.preventDefault()
    e.stopPropagation()
  }
  return {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      cancel()
      fired.current = false
      if (e.pointerType === 'mouse') return
      const { clientX: x, clientY: y, currentTarget: el } = e
      const timer = setTimeout(() => {
        press.current = undefined
        fired.current = true
        swallowRelease()
        onLong(x, y, el)
      }, HOLD_MS)
      press.current = { x, y, timer }
    },
    onPointerMove: (e: PointerEvent) => {
      const p = press.current
      if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > SLOP_PX) cancel()
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    // If the synthesized mousedown after lifting reached the window, the menu just opened would close.
    onMouseDownCapture: swallow,
    onClickCapture: swallow,
    onContextMenu: (e: MouseEvent<HTMLElement>) => {
      e.preventDefault()
      if (fired.current) return
      fired.current = press.current !== undefined
      if (fired.current) swallowRelease()
      cancel()
      onLong(e.clientX, e.clientY, e.currentTarget)
    },
  }
}
