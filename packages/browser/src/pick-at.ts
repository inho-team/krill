import type { BrowserPickStep } from '@pitter/protocol'
import type { Cdp } from './cdp.js'
import type { Frames } from './frames.js'
import { read, stepElement, viewSize, type Picked, type Rect } from './pick.js'

/** An element picked on a remote screen. The page is not placed in a window there, so the image is captured here too. */
export type PickedAt = Picked & { image?: string }

/** The element at the tapped spot. The spot is a ratio of the screen (0..1). The page gets no input. */
export async function pickAt(cdp: Cdp, frames: Frames, at: { x: number; y: number }): Promise<PickedAt | undefined> {
  const view = await viewSize(cdp, frames)
  let x = at.x * view.width
  let y = at.y * view.height
  let sessionId: string | undefined
  for (;;) {
    await cdp.send('DOM.enable', {}, sessionId)
    // This command takes a position in the document, not on the screen.
    const { pageX, pageY } = (await cdp.send('Page.getLayoutMetrics', {}, sessionId)).cssLayoutViewport
    const hit = await cdp
      .send('DOM.getNodeForLocation', { x: Math.floor(x + pageX), y: Math.floor(y + pageY) }, sessionId)
      .catch(() => undefined)
    if (!hit?.backendNodeId) return undefined
    const inner = await frameAt(cdp, frames, sessionId, hit.backendNodeId)
    if (!inner) return shot(cdp, await read(cdp, frames, { node: hit.backendNodeId, sessionId }))
    // It is an iframe in another process. Search again inside it.
    sessionId = inner.sessionId
    x -= inner.x
    y -= inner.y
  }
}

/** Returns an element outside or inside the picked one, with an image. */
export async function stepAt(cdp: Cdp, frames: Frames, step: BrowserPickStep): Promise<PickedAt | undefined> {
  const picked = await stepElement(cdp, frames, step)
  return picked && shot(cdp, picked)
}

/** If this element is an out-of-process iframe: its session, and where its inside starts on the parent's screen. */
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

/** Captures only what is visible on screen. Does not capture a spot where a secret value shows. */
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
  // The capture area is a position in the document, and if the site is zoomed, it is counted at the zoomed size.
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
