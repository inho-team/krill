import { useCallback, useEffect, useMemo, useRef, type RefObject } from 'react'

const NEAR = 40

export type Stick = {
  onScroll(): void
  /** 바닥에 머무는 중이면 바닥으로 내린다. */
  revealMarker(): void
  settle(): void
  /** 이제부터 바닥에 머문다(글을 보냈을 때). */
  follow(): void
}

/**
 * 읽던 줄로 삼을 것: 윗변까지 화면 안에 있는 첫 문단이나 그림.
 * 위가 잘린 그림을 고르면 그 그림이 늦게 커질 때 아래 글이 밀리므로, 온전히 보이는 것이 없을 때만 쓴다.
 */
function firstVisible(list: Element, top: number, bottom: number): Element | undefined {
  let cut: Element | undefined
  for (const item of list.children) {
    const box = item.getBoundingClientRect()
    if (box.bottom <= top) continue
    if (box.top >= bottom) break
    const lines = item.querySelectorAll('.md > *, figure')
    for (const el of lines.length ? lines : [item]) {
      const at = el.getBoundingClientRect()
      if (at.bottom <= top) continue
      if (at.top >= top && at.top < bottom) return el
      cut ??= el
    }
  }
  return cut
}

/**
 * 바닥에 있으면 내용이 늘어도 바닥에 머물고, 위를 읽는 중이면 읽던 줄을 제자리에 둔다.
 * 브라우저의 자동 보정은 끄고 쓴다(scroller에 overflow-anchor: none). WebKit은 그림 여럿이 함께 커지면 보정을 빠뜨린다.
 */
export function useStick(scrollerRef: RefObject<HTMLElement | null>, contentRef: RefObject<HTMLElement | null>): Stick {
  const stuck = useRef(true)
  const lastTop = useRef(0)
  const anchor = useRef<{ el: Element; offset: number }>(undefined)

  const settle = useCallback(() => {
    const view = scrollerRef.current
    if (!view || !stuck.current) return
    view.scrollTop = view.scrollHeight
    lastTop.current = view.scrollTop
  }, [scrollerRef])

  /** 읽던 줄이 스크롤한 것보다 더 움직였으면 그만큼 되돌리고, 지금 보이는 첫 줄을 새로 기억한다. */
  const keep = useCallback(() => {
    const view = scrollerRef.current
    const list = contentRef.current
    // 숨겨진 탭에서는 자리를 잴 수 없다.
    if (!view || !list || view.clientHeight === 0) return
    const { top, bottom } = view.getBoundingClientRect()
    const old = anchor.current
    if (old?.el.isConnected) {
      const expected = old.offset - (view.scrollTop - lastTop.current)
      const shift = old.el.getBoundingClientRect().top - top - expected
      if (Math.abs(shift) >= 1) view.scrollTop += shift
    }
    const el = firstVisible(list, top, bottom)
    anchor.current = el && { el, offset: el.getBoundingClientRect().top - top }
    lastTop.current = view.scrollTop
  }, [scrollerRef, contentRef])

  const onScroll = useCallback(() => {
    const view = scrollerRef.current
    if (!view) return
    const was = stuck.current
    if (view.scrollHeight - view.scrollTop - view.clientHeight < NEAR) stuck.current = true
    // 내용이 먼저 늘고 이 이벤트가 늦게 오면 바닥에서 멀어 보인다. 위로 올렸을 때만 사용자가 푼 것으로 본다.
    else if (view.scrollTop < lastTop.current) stuck.current = false
    if (stuck.current) lastTop.current = view.scrollTop
    else {
      if (was) anchor.current = undefined
      keep()
    }
  }, [scrollerRef, keep])

  const revealMarker = useCallback(() => {
    const view = scrollerRef.current
    const marker = contentRef.current?.querySelector('[data-new-messages]')
    if (!stuck.current || !view || !marker || !view.clientHeight) return
    view.scrollTop += marker.getBoundingClientRect().top - view.getBoundingClientRect().top - 12
    onScroll()
  }, [contentRef, scrollerRef, onScroll])
  const follow = useCallback(() => {
    stuck.current = true
  }, [])

  useEffect(() => {
    if (!contentRef.current || typeof ResizeObserver !== 'function') return
    const observer = new ResizeObserver(() => (stuck.current ? settle() : keep()))
    observer.observe(contentRef.current)
    // 입력창 위 카드가 늘거나 키보드가 뜨면 보이는 칸이 줄어든다.
    if (scrollerRef.current) observer.observe(scrollerRef.current)
    return () => observer.disconnect()
  }, [scrollerRef, contentRef, settle, keep])

  return useMemo(() => ({ onScroll, settle, follow, revealMarker }), [onScroll, settle, follow, revealMarker])
}
