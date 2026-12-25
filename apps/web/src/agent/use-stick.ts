import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'

// 자동 스크롤은 맨 아래에서만 재개하고, 한두 줄만 올려 읽을 때는 버튼을 숨긴다.
const FOLLOW_PX = 4
const JUMP_PX = 48
const distance = (el: HTMLElement) => Math.max(0, el.scrollHeight - el.scrollTop - el.clientHeight)

export type Stick = {
  showJump: boolean
  onScroll(): void
  restore(top: number): void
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
  // 세로로 쌓인 행 중 위쪽 경계와 겹치는 첫 행부터 문단을 찾는다.
  const rows = list.children
  let lo = 0,
    hi = rows.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (rows[mid]!.getBoundingClientRect().bottom <= top) lo = mid + 1
    else hi = mid
  }
  for (let i = lo; i < rows.length; i++) {
    const item = rows[i]!
    const box = item.getBoundingClientRect()
    if (box.bottom <= top) continue
    if (box.top >= bottom) break
    if (item.hasAttribute('data-virtual-rows')) {
      const row = firstVisible(item, top, bottom)
      if (row) return row
      continue
    }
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
export function useStick(
  scrollerRef: RefObject<HTMLElement | null>,
  contentRef: RefObject<HTMLElement | null>,
  mounted = true,
): Stick {
  const [showJump, setShowJump] = useState(false)
  const stuck = useRef(true)
  const lastTop = useRef(0)
  const lastHeight = useRef(0)
  const anchor = useRef<{ el: Element; offset: number }>(undefined)

  const settle = useCallback(() => {
    const view = scrollerRef.current
    if (!view || !stuck.current) return
    lastHeight.current = view.clientHeight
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
      const row = old.el.closest('[data-virtual-rows] > [data-index]')
      const expected = old.offset - (row ? 0 : view.scrollTop - lastTop.current)
      const shift = old.el.getBoundingClientRect().top - (row?.getBoundingClientRect().top ?? top) - expected
      if (Math.abs(shift) >= 1) view.scrollTop += shift
    }
    const el = firstVisible(list, top, bottom)
    const row = el?.closest('[data-virtual-rows] > [data-index]')
    anchor.current = el && { el, offset: el.getBoundingClientRect().top - (row?.getBoundingClientRect().top ?? top) }
    lastTop.current = view.scrollTop
    setShowJump(distance(view) > JUMP_PX)
  }, [scrollerRef, contentRef])

  const onScroll = useCallback(() => {
    const view = scrollerRef.current
    if (!view || !view.clientHeight) return
    // 메뉴가 편집창으로 바뀌면 중간 레이아웃에서 브라우저가 scrollTop을 줄인다.
    // ResizeObserver보다 먼저 도착한 이 이벤트로 바닥 추적을 풀지 않는다.
    if (stuck.current && lastHeight.current && lastHeight.current !== view.clientHeight) {
      settle()
      return
    }
    lastHeight.current = view.clientHeight
    const was = stuck.current
    if (distance(view) <= FOLLOW_PX && view.scrollTop >= lastTop.current) stuck.current = true
    // 내용이 먼저 늘고 이 이벤트가 늦게 오면 바닥에서 멀어 보인다. 위로 올렸을 때만 사용자가 푼 것으로 본다.
    else if (distance(view) > FOLLOW_PX && view.scrollTop < lastTop.current) stuck.current = false
    if (stuck.current) {
      setShowJump(false)
      lastTop.current = view.scrollTop
    } else {
      if (was) anchor.current = undefined
      keep()
    }
  }, [scrollerRef, keep, settle])

  // 새 스크롤 칸에는 이전 scrollTop이 없어 onScroll만으로는 읽기 모드를 구분할 수 없다.
  const restore = useCallback(
    (top: number) => {
      const view = scrollerRef.current
      if (!view) return
      anchor.current = undefined
      // WebKit은 소수 부분을 버려 같은 위치를 반복해서 복원할 때마다 오차가 쌓인다.
      view.scrollTop = Math.round(top)
      lastTop.current = view.scrollTop
      lastHeight.current = view.clientHeight
      stuck.current = distance(view) <= FOLLOW_PX
      keep()
    },
    [scrollerRef, keep],
  )

  const revealMarker = useCallback(() => {
    const view = scrollerRef.current
    const marker = contentRef.current?.querySelector('[data-new-messages]')
    if (!stuck.current || !view || !marker || !view.clientHeight) return
    view.scrollTop += marker.getBoundingClientRect().top - view.getBoundingClientRect().top - 12
    onScroll()
  }, [contentRef, scrollerRef, onScroll])
  const follow = useCallback(() => {
    stuck.current = true
    setShowJump(false)
  }, [])

  useEffect(() => {
    if (!mounted || !contentRef.current || typeof ResizeObserver !== 'function') return
    const observer = new ResizeObserver(() => (stuck.current ? settle() : keep()))
    observer.observe(contentRef.current)
    // 입력창 위 카드가 늘거나 키보드가 뜨면 보이는 칸이 줄어든다.
    if (scrollerRef.current) observer.observe(scrollerRef.current)
    return () => observer.disconnect()
  }, [scrollerRef, contentRef, settle, keep, mounted])

  return useMemo(
    () => ({ showJump, onScroll, settle, follow, revealMarker, restore }),
    [showJump, onScroll, settle, follow, revealMarker, restore],
  )
}
