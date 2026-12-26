// Shrinks a wide page to the pane width. Ported from browser-page-fit-width-script.ts in orca (MIT).

/** Id of an execution world that does not mix with the page's code. */
export const FIT_WORLD = 902

/** Shrinks the document until it does not overflow horizontally. false returns to the zoom set by the page. */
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
  // Measure at the page's own zoom and change it in one step, so the unshrunk view is never painted.
  const fit = () => {
    if (stopped || !root.isConnected) return
    const applied = zoomOf()
    const { scrollX, scrollY } = window
    restore()
    const base = zoomOf()
    const { clientWidth, scrollWidth } = document.scrollingElement || root
    // A hidden pane has width 0. Fit it when it is shown again.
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
