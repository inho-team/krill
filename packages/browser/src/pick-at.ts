import type { BrowserPickStep } from '@pitter/protocol'
import type { Cdp } from './cdp.js'
import type { Frames } from './frames.js'
import { read, stepElement, type Picked, type Rect } from './pick.js'

/** 원격 화면에서 고른 요소. 그 화면에는 페이지가 창에 놓여 있지 않으므로 그림도 여기서 찍는다. */
export type PickedAt = Picked & { image?: string }

/** 누른 자리의 요소. 자리는 화면의 비율(0..1)이다. 페이지에는 아무 입력도 가지 않는다. */
export async function pickAt(cdp: Cdp, frames: Frames, at: { x: number; y: number }): Promise<PickedAt | undefined> {
  const { cssLayoutViewport: view } = await cdp.send('Page.getLayoutMetrics')
  let x = at.x * view.clientWidth
  let y = at.y * view.clientHeight
  let sessionId: string | undefined
  for (;;) {
    await cdp.send('DOM.enable', {}, sessionId)
    // 이 명령은 화면이 아니라 문서에서의 자리를 받는다.
    const { pageX, pageY } = (await cdp.send('Page.getLayoutMetrics', {}, sessionId)).cssLayoutViewport
    const hit = await cdp
      .send('DOM.getNodeForLocation', { x: Math.floor(x + pageX), y: Math.floor(y + pageY) }, sessionId)
      .catch(() => undefined)
    if (!hit?.backendNodeId) return undefined
    const inner = await frameAt(cdp, frames, sessionId, hit.backendNodeId)
    if (!inner) return shot(cdp, await read(cdp, frames, { node: hit.backendNodeId, sessionId }))
    // 다른 프로세스의 iframe이다. 그 안에서 다시 찾는다.
    sessionId = inner.sessionId
    x -= inner.x
    y -= inner.y
  }
}

/** 고른 요소의 바깥이나 안의 요소를 그림과 함께 준다. */
export async function stepAt(cdp: Cdp, frames: Frames, step: BrowserPickStep): Promise<PickedAt | undefined> {
  const picked = await stepElement(cdp, frames, step)
  return picked && shot(cdp, picked)
}

/** 이 요소가 다른 프로세스의 iframe이면 그 세션과, 부모 화면에서 안쪽이 시작하는 자리. */
async function frameAt(cdp: Cdp, frames: Frames, parent: string | undefined, node: number) {
  for (const s of frames.sessions()) {
    if (s === undefined || frames.parent(s) !== parent) continue
    const [top] = await frames.list(s).catch(() => [])
    if (!top) continue
    const owner = await cdp.send('DOM.getFrameOwner', { frameId: top.id }, parent).catch(() => undefined)
    if (owner?.backendNodeId !== node) continue
    const { model } = await cdp.send('DOM.getBoxModel', { backendNodeId: node }, parent)
    return { sessionId: s, x: model.content[0] as number, y: model.content[1] as number }
  }
  return undefined
}

/** 화면에 보이는 만큼만 찍는다. 비밀 값이 보이는 자리는 찍지 않는다. */
async function shot(cdp: Cdp, picked: Picked): Promise<PickedAt> {
  if (picked.secret || !picked.rect) return picked
  const image = await capture(cdp, picked.rect).catch(() => '')
  return image ? { ...picked, image } : picked
}

async function capture(cdp: Cdp, r: Rect): Promise<string> {
  const { cssLayoutViewport: view, cssVisualViewport } = await cdp.send('Page.getLayoutMetrics')
  const left = Math.max(0, r.x)
  const top = Math.max(0, r.y)
  const width = Math.min(view.clientWidth, r.x + r.width) - left
  const height = Math.min(view.clientHeight, r.y + r.height) - top
  if (width < 1 || height < 1) return ''
  // 찍을 자리는 문서에서의 자리이고, 사이트를 확대했으면 확대한 크기로 센다.
  const zoom: number = cssVisualViewport?.zoom ?? 1
  const clip = {
    x: (view.pageX + left) * zoom,
    y: (view.pageY + top) * zoom,
    width: width * zoom,
    height: height * zoom,
    scale: 1,
  }
  return (await cdp.send('Page.captureScreenshot', { format: 'png', clip })).data ?? ''
}
