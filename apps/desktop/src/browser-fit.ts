// 넓은 페이지를 칸의 너비에 맞춰 줄인다. orca(MIT)의 browser-page-fit-width-script.ts를 옮겼다.

/** 페이지의 코드와 섞이지 않는 실행 환경 번호. */
export const FIT_WORLD = 902

/** 가로로 넘치지 않을 때까지 문서를 줄인다. false면 페이지가 정한 배율로 되돌린다. */
export const fitWidthScript = (on: boolean): string => `(() => {
  const KEY = '__pitterFitWidth'
  if (${on} && window[KEY]?.refit()) return
  window[KEY]?.stop()
  delete window[KEY]
  if (!${on}) return
  const root = document.documentElement
  if (!root?.style) return
  const own = [root.style.getPropertyValue('zoom'), root.style.getPropertyPriority('zoom')]
  const restore = () => own[0] ? root.style.setProperty('zoom', ...own) : root.style.removeProperty('zoom')
  const zoomOf = () => Number.parseFloat(getComputedStyle(root).zoom) || 1
  const rescroll = (from, to, x, y) => {
    if ((x || y) && to !== from) scrollTo({ left: (x * to) / from, top: (y * to) / from, behavior: 'instant' })
  }
  let stopped = false
  let frame = 0
  // 페이지 자신의 배율에서 재고 한 번에 바꿔, 줄이기 전 모습이 그려지지 않게 한다.
  const fit = () => {
    if (stopped || !root.isConnected) return
    const applied = zoomOf()
    const { scrollX, scrollY } = window
    restore()
    const base = zoomOf()
    const { clientWidth, scrollWidth } = document.scrollingElement || root
    // 가려진 칸은 너비가 0이다. 다시 보일 때 맞춘다.
    const ratio = clientWidth > 0 && scrollWidth > 0 ? clientWidth / scrollWidth : 1
    const zoom = ratio < 0.99 ? base * ratio : base
    if (zoom !== base) root.style.setProperty('zoom', String(zoom), 'important')
    rescroll(applied, zoom, scrollX, scrollY)
  }
  const later = () => {
    if (!stopped && !frame) frame = requestAnimationFrame(() => { frame = 0; fit() })
  }
  const shown = () => document.hidden || later()
  addEventListener('resize', later)
  addEventListener('load', later)
  document.addEventListener('visibilitychange', shown)
  document.fonts?.ready.then(later, () => {})
  window[KEY] = {
    refit: () => !stopped && root.isConnected && (fit(), true),
    stop: () => {
      stopped = true
      cancelAnimationFrame(frame)
      removeEventListener('resize', later)
      removeEventListener('load', later)
      document.removeEventListener('visibilitychange', shown)
      const applied = zoomOf()
      const { scrollX, scrollY } = window
      restore()
      rescroll(applied, zoomOf(), scrollX, scrollY)
    },
  }
  fit()
})()`
