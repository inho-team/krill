// 내 탭의 페이지에서 휠 값을 모아 보낸다. orca(MIT)의 history-swipe-wheel.ts를 옮겼다
// (출처: packages/orca-client/NOTICE.md).
import type { IpcRenderer } from 'electron'
import { SWIPE_GESTURE, SWIPE_LOCK, SWIPE_WHEEL } from './channels.js'

const HIDDEN_OVERFLOW = /^(hidden|clip)$/
const SCROLLABLE_OVERFLOW = /^(auto|scroll|overlay)$/
const VERTICAL_WRITING_MODE = /^(?:vertical|sideways)-(?:rl|lr)$|^tb(?:-rl)?$/
const RIGHT_BLOCK_START_WRITING_MODE = /^(?:vertical|sideways)-rl$|^tb(?:-rl)?$/
const CONTAINER_SIZE_TYPE = /\b(?:size|inline-size)\b/

function hasContainment(style: CSSStyleDeclaration): boolean {
  return (
    (Boolean(style.contain) && style.contain !== 'none') ||
    (Boolean(style.contentVisibility) && style.contentVisibility !== 'visible') ||
    CONTAINER_SIZE_TYPE.test(style.containerType || '')
  )
}

function bodyStylePropagatesToViewport(htmlStyle: CSSStyleDeclaration, bodyStyle: CSSStyleDeclaration): boolean {
  // contain을 쓰면 body의 글 방향과 overflow가 화면 전체로 옮겨 가지 않는다.
  return bodyStyle.display !== 'none' && !hasContainment(htmlStyle) && !hasContainment(bodyStyle)
}

function viewportOriginStyle(target: Element, style: CSSStyleDeclaration): CSSStyleDeclaration {
  const html = document.documentElement
  const body = document.body
  if (!html || !(body instanceof HTMLBodyElement)) {
    return style
  }
  const htmlStyle = target === html ? style : getComputedStyle(html)
  const bodyStyle = target === body ? style : getComputedStyle(body)
  return bodyStylePropagatesToViewport(htmlStyle, bodyStyle) ? bodyStyle : htmlStyle
}

function hasNegativeHorizontalOrigin(target: Element, style: CSSStyleDeclaration, isViewport: boolean): boolean {
  const originStyle = isViewport ? viewportOriginStyle(target, style) : style
  const writingMode = originStyle.writingMode
  const isVertical = VERTICAL_WRITING_MODE.test(writingMode)
  const baseNegative = isVertical ? RIGHT_BLOCK_START_WRITING_MODE.test(writingMode) : originStyle.direction === 'rtl'
  if (isViewport || (style.display !== 'flex' && style.display !== 'inline-flex')) {
    return baseNegative
  }
  const { flexDirection, flexWrap } = style
  const flexReversed = isVertical
    ? flexDirection === 'column-reverse' ||
      ((flexDirection === 'row' || flexDirection === 'row-reverse') && flexWrap === 'wrap-reverse')
    : flexDirection === 'row-reverse' ||
      ((flexDirection === 'column' || flexDirection === 'column-reverse') && flexWrap === 'wrap-reverse')
  return baseNegative !== flexReversed
}

function canScrollToward(target: Element, deltaX: number, style: CSSStyleDeclaration, isViewport: boolean): boolean {
  const range = target.scrollWidth - target.clientWidth
  if (range <= 1) {
    return false
  }
  const scrollLeft = target.scrollLeft
  // 오른쪽에서 시작하는 글이나 거꾸로 놓은 flex는 scrollLeft가 음수다.
  const negativeOrigin =
    Math.abs(scrollLeft) > 1 ? scrollLeft < 0 : hasNegativeHorizontalOrigin(target, style, isViewport)
  const fromLeft = negativeOrigin ? scrollLeft + range : scrollLeft
  if (deltaX < 0) {
    return fromLeft > 1
  }
  return deltaX > 0 && fromLeft < range - 1
}

function bodyPropagatesToViewport(htmlStyle?: CSSStyleDeclaration): boolean {
  const html = document.documentElement
  const body = document.body
  if (!html || !(body instanceof HTMLBodyElement) || document.scrollingElement !== html) {
    return false
  }
  const rootStyle = htmlStyle ?? getComputedStyle(html)
  if (rootStyle.overflowX !== 'visible' || rootStyle.overflowY !== 'visible') {
    return false
  }
  return bodyStylePropagatesToViewport(rootStyle, getComputedStyle(body))
}

function effectiveViewportOverflow(
  target: Element,
  style: CSSStyleDeclaration,
  axis: 'overflowX' | 'overflowY',
): string {
  if (target === document.documentElement && document.body && bodyPropagatesToViewport(style)) {
    return getComputedStyle(document.body)[axis]
  }
  return style[axis]
}

function ownsHorizontalScroll(path: EventTarget[], deltaX: number): boolean {
  for (const target of path) {
    if (!(target instanceof Element)) {
      continue
    }
    if (target === document.body && bodyPropagatesToViewport()) {
      continue
    }
    const style = getComputedStyle(target)
    const isViewport = target === document.scrollingElement
    const overflowX = isViewport ? effectiveViewportOverflow(target, style, 'overflowX') : style.overflowX
    const scroller =
      target instanceof HTMLInputElement ||
      (isViewport ? !HIDDEN_OVERFLOW.test(overflowX) : SCROLLABLE_OVERFLOW.test(overflowX))
    if (scroller && canScrollToward(target, deltaX, style, isViewport)) {
      return true
    }
  }
  return false
}

function isVerticalScroller(target: EventTarget): target is HTMLElement {
  if (!(target instanceof HTMLElement) || target.scrollHeight <= target.clientHeight) {
    return false
  }
  if (target === document.body && bodyPropagatesToViewport()) {
    return false
  }
  const style = getComputedStyle(target)
  const isViewport = target === document.scrollingElement
  const overflowY = isViewport ? effectiveViewportOverflow(target, style, 'overflowY') : style.overflowY
  return isViewport ? !HIDDEN_OVERFLOW.test(overflowY) : SCROLLABLE_OVERFLOW.test(overflowY)
}

type Frozen = {
  overflowElement: HTMLElement
  gutterElement: HTMLElement
  overflowY: string
  overflowYPriority: string
  scrollbarGutter: string
  scrollbarGutterPriority: string
  nextScrollbarGutter: string | null
}

/** main이 지켜보는 동작의 휠 값만 보낸다(macOS). */
export function watchSwipeWheel(ipc: Pick<IpcRenderer, 'on' | 'send'>): void {
  let activeId: number | null = null
  let lastPath: EventTarget[] = []
  let frozen: Frozen[] | null = null

  // 잠근 사이에 페이지가 바꾼 것은 되돌리지 않는다.
  const stillOurs = (style: CSSStyleDeclaration, name: string, value: string | null): boolean =>
    value !== null && style.getPropertyValue(name) === value && style.getPropertyPriority(name) === 'important'

  const unfreeze = (): void => {
    for (const entry of frozen ?? []) {
      if (stillOurs(entry.overflowElement.style, 'overflow-y', 'hidden')) {
        entry.overflowElement.style.setProperty('overflow-y', entry.overflowY, entry.overflowYPriority)
      }
      if (stillOurs(entry.gutterElement.style, 'scrollbar-gutter', entry.nextScrollbarGutter)) {
        entry.gutterElement.style.setProperty('scrollbar-gutter', entry.scrollbarGutter, entry.scrollbarGutterPriority)
      }
    }
    frozen = null
    lastPath = []
  }

  ipc.on(SWIPE_GESTURE, (_e, gestureId: unknown) => {
    unfreeze()
    activeId = typeof gestureId === 'number' && Number.isSafeInteger(gestureId) ? gestureId : null
  })

  ipc.on(SWIPE_LOCK, (_e, gestureId: unknown) => {
    if (gestureId !== activeId || frozen) {
      return
    }
    const lockBodyForViewport = bodyPropagatesToViewport()
    // 처음 휠만 막을 수 있어서, 이미 시작한 스크롤은 overflow를 숨겨 멈춘다.
    frozen = lastPath.filter(isVerticalScroller).map((element) => {
      // <html>을 잠그면 body의 overflow가 화면에 적용되지 않아 스크롤 위치를 잃는다.
      const overflowElement =
        lockBodyForViewport && element === document.scrollingElement && document.body ? document.body : element
      // 화면의 scrollbar-gutter는 늘 :root에서 온다.
      const gutterElement =
        element === document.scrollingElement && document.documentElement instanceof HTMLElement
          ? document.documentElement
          : element
      const style = getComputedStyle(gutterElement)
      return {
        overflowElement,
        gutterElement,
        overflowY: overflowElement.style.getPropertyValue('overflow-y'),
        overflowYPriority: overflowElement.style.getPropertyPriority('overflow-y'),
        scrollbarGutter: gutterElement.style.getPropertyValue('scrollbar-gutter'),
        scrollbarGutterPriority: gutterElement.style.getPropertyPriority('scrollbar-gutter'),
        // 스크롤 막대 자리를 남겨 화면이 밀리지 않게 한다.
        nextScrollbarGutter: style.scrollbarGutter === 'auto' ? 'stable' : null,
      }
    })
    for (const entry of frozen) {
      entry.overflowElement.style.setProperty('overflow-y', 'hidden', 'important')
      if (entry.nextScrollbarGutter !== null) {
        entry.gutterElement.style.setProperty('scrollbar-gutter', 'stable', 'important')
        entry.nextScrollbarGutter = entry.gutterElement.style.getPropertyValue('scrollbar-gutter') || null
      }
    }
  })

  window.addEventListener('blur', unfreeze)
  window.addEventListener('pagehide', unfreeze)
  window.addEventListener(
    'wheel',
    (event) => {
      const gestureId = activeId
      if (gestureId === null || !event.isTrusted) {
        return
      }
      const { deltaX, deltaY } = event
      const nonSwipeWheel =
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.shiftKey ||
        event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL
      let blocked = false
      if (frozen) {
        if (nonSwipeWheel) {
          return
        }
        // 스크립트로 움직이는 목록에도 넘기지 않는다.
        event.stopImmediatePropagation()
      } else {
        lastPath = event.composedPath()
        blocked = nonSwipeWheel || (deltaX !== 0 && ownsHorizontalScroll(lastPath, deltaX))
      }
      // 페이지가 막았는지는 페이지의 처리가 모두 끝나야 안다.
      setTimeout(() => {
        if (activeId === gestureId) {
          ipc.send(SWIPE_WHEEL, {
            gestureId,
            deltaX,
            deltaY,
            blocked: blocked || event.defaultPrevented,
          })
        }
      })
    },
    { passive: true, capture: true },
  )
}
