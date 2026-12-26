// Collects and sends wheel values from pages of my tabs. Ported from history-swipe-wheel.ts in orca (MIT)
// (source: packages/orca-client/NOTICE.md).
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
  // With contain, the body's writing direction and overflow do not carry over to the viewport.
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
  // Text starting from the right, or a reversed flex, has a negative scrollLeft.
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

/** Sends only the wheel values of the gesture main is watching (macOS). */
export function watchSwipeWheel(ipc: Pick<IpcRenderer, 'on' | 'send'>): void {
  let activeId: number | null = null
  let lastPath: EventTarget[] = []
  let frozen: Frozen[] | null = null

  // Do not revert what the page changed while locked.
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
    // Only the first wheel event can be blocked, so scrolling already started is stopped by hiding overflow.
    frozen = lastPath.filter(isVerticalScroller).map((element) => {
      // Locking <html> keeps the body's overflow from applying to the viewport, which loses the scroll position.
      const overflowElement =
        lockBodyForViewport && element === document.scrollingElement && document.body ? document.body : element
      // The viewport's scrollbar-gutter always comes from :root.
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
        // Keep room for the scrollbar so the screen does not shift.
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
        // Do not pass it to lists moved by script either.
        event.stopImmediatePropagation()
      } else {
        lastPath = event.composedPath()
        blocked = nonSwipeWheel || (deltaX !== 0 && ownsHorizontalScroll(lastPath, deltaX))
      }
      // Whether the page blocked it is known only after all of the page's handlers finish.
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
