// Emulates screen size, color scheme, and browser info in my tabs. It lasts only while attached over CDP, so stay attached while emulating.
import { BROWSER_VIEWS, type BrowserViewId } from '@pitter/protocol'
import type { WebContentsView } from 'electron'
import { cdpOf, isOpen } from './browser-cdp.js'
import type { UserAgent } from './browser-identity.js'

export type Emulation = {
  view?: BrowserViewId | undefined
  scheme?: 'light' | 'dark' | undefined
  /** Browser info reported only to this page. */
  agent?: UserAgent | undefined
}
type Size = { width: number; height: number }

export const viewOf = (id: BrowserViewId | undefined) => BROWSER_VIEWS.find((v) => v.id === id)

/** The scale that fits everything in the bounds. Never enlarges. */
export const fitScale = (view: Size, area: Size): number =>
  Math.min(1, area.width / view.width, area.height / view.height)

/** Places the emulated screen at the top center of the bounds. */
export function fitView(view: Size, area: Size & { x: number; y: number }) {
  const scale = fitScale(view, area)
  const width = Math.max(1, Math.round(view.width * scale))
  const height = Math.max(1, Math.round(view.height * scale))
  return { x: area.x + Math.round((area.width - width) / 2), y: area.y, width, height }
}

/** Applies the current values to the page. With nothing to emulate, drops the connection we attached. keep means something else is using it, so do not detach. */
export async function applyEmulation(
  page: WebContentsView,
  e: Emulation,
  area: Size | undefined,
  keep = false,
): Promise<void> {
  const wc = page.webContents
  if (!isOpen(page, wc)) return
  const dbg = wc.debugger
  const view = viewOf(e.view)
  if (!keep && !view && !e.scheme && !e.agent) {
    // On detach, both size and color return to the original.
    if (dbg.isAttached()) dbg.detach()
    return
  }
  if (!dbg.isAttached()) dbg.attach('1.3')
  const { send } = cdpOf(page)
  // An empty string returns to the session's value.
  await send('Emulation.setUserAgentOverride', e.agent ?? { userAgent: '' })
  await send('Emulation.setEmulatedMedia', {
    features: e.scheme ? [{ name: 'prefers-color-scheme', value: e.scheme }] : [],
  })
  await send('Emulation.setTouchEmulationEnabled', { enabled: view?.mobile === true, maxTouchPoints: 5 })
  await send('Emulation.setEmitTouchEventsForMouse', {
    enabled: view?.mobile === true,
    configuration: 'mobile',
  })
  if (view)
    await send('Emulation.setDeviceMetricsOverride', {
      width: view.width,
      height: view.height,
      deviceScaleFactor: view.scale,
      mobile: view.mobile,
      scale: area ? fitScale(view, area) : 1,
    })
  else await send('Emulation.clearDeviceMetricsOverride')
}
