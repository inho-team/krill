// 내 탭의 화면 크기와 색 구성, 브라우저 정보 흉내. CDP에 붙어 있는 동안만 유지되므로, 흉내 내는 동안 붙어 있는다.
import { BROWSER_VIEWS, type BrowserViewId } from '@pitter/protocol'
import type { WebContentsView } from 'electron'
import { cdpOf, isOpen } from './browser-cdp.js'
import type { UserAgent } from './browser-identity.js'

export type Emulation = {
  view?: BrowserViewId | undefined
  scheme?: 'light' | 'dark' | undefined
  /** 이 페이지에만 따로 알리는 브라우저 정보. */
  agent?: UserAgent | undefined
}
type Size = { width: number; height: number }

export const viewOf = (id: BrowserViewId | undefined) => BROWSER_VIEWS.find((v) => v.id === id)

/** 자리에 다 들어가게 줄인 비율. 키우지는 않는다. */
export const fitScale = (view: Size, area: Size): number =>
  Math.min(1, area.width / view.width, area.height / view.height)

/** 흉내 낸 화면을 자리의 위쪽 가운데에 놓는다. */
export function fitView(view: Size, area: Size & { x: number; y: number }) {
  const scale = fitScale(view, area)
  const width = Math.max(1, Math.round(view.width * scale))
  const height = Math.max(1, Math.round(view.height * scale))
  return { x: area.x + Math.round((area.width - width) / 2), y: area.y, width, height }
}

/** 지금 값을 페이지에 적용한다. 흉내 낼 것이 없으면 우리가 붙인 연결을 뗀다. keep이면 다른 곳이 쓰고 있어 떼지 않는다. */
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
    // 떼면 크기와 색이 모두 원래대로 돌아간다.
    if (dbg.isAttached()) dbg.detach()
    return
  }
  if (!dbg.isAttached()) dbg.attach('1.3')
  const { send } = cdpOf(page)
  // 빈 글이면 세션의 값으로 돌아간다.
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
