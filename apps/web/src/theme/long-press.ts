import { useEffect, useRef, type MouseEvent, type PointerEvent } from 'react'

const HOLD_MS = 500
const SLOP_PX = 10

/**
 * 손을 뗄 때 브라우저가 흉내 내는 클릭을 막는다. 그 클릭은 누른 요소가 아니라 그 자리에 새로 뜬 창에 떨어져,
 * 창이 닫히거나 손가락 아래의 단추가 눌린다.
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
 * 터치로 500ms 누르면 onLong. iOS Safari는 길게 눌러도 contextmenu를 보내지 않아 직접 잰다.
 * 10px 넘게 움직이거나(스크롤) 취소되면 그만둔다. 오른쪽 클릭과 Android의 contextmenu도 같은 곳으로 모은다.
 * 돌려준 처리기는 여러 요소가 함께 써도 된다(el은 누른 요소).
 */
export function useLongPress(onLong: (x: number, y: number, el: HTMLElement) => void) {
  const press = useRef<{ x: number; y: number; timer: ReturnType<typeof setTimeout> }>(undefined)
  /** 이번 누르기가 이미 메뉴를 열었는지. 뒤따르는 mousedown·click·contextmenu를 막는다. */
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
    // 손을 뗀 뒤 흉내 낸 mousedown이 창까지 가면 방금 연 메뉴가 닫힌다.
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
