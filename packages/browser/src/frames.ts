import type { Cdp } from './cdp.js'
import type { AxNode, FrameInput } from './tree.js'

/** Points to one document. When the document changes, loaderId changes. */
export type FrameRef = { sessionId: string | undefined; frameId: string; loaderId: string }
export type Page = { root: FrameInput; frames: Map<FrameInput, FrameRef> }

type Rect = { x: number; y: number; w: number; h: number }
type FrameTree = {
  frame: { id: string; loaderId: string; url: string; urlFragment?: string }
  childFrames?: FrameTree[]
}
type DocSnapshot = {
  frameId: number
  scrollOffsetX?: number
  scrollOffsetY?: number
  nodes: {
    nodeName: number[]
    backendNodeId: number[]
    attributes: number[][]
    contentDocumentIndex?: { index: number[]; value: number[] }
  }
  layout: { nodeIndex: number[]; bounds: number[][] }
}

const cross = (a: Rect, b: Rect): Rect => {
  const x = Math.max(a.x, b.x)
  const y = Math.max(a.y, b.y)
  return { x, y, w: Math.min(a.x + a.w, b.x + b.w) - x, h: Math.min(a.y + a.h, b.y + b.h) - y }
}
const flat = (t: FrameTree): FrameTree['frame'][] => [t.frame, ...(t.childFrames ?? []).flatMap(flat)]

/** Treats a page and its iframes in other processes as one bundle. */
export class Frames {
  /** Session of an out-of-process iframe → parent session. Parents always come first. */
  private readonly children = new Map<string, string | undefined>()
  private readonly off: () => void
  private disposed = false

  /** setup is called for each new session before its document runs. open is true when attached to an iframe that was already open. */
  constructor(
    private readonly cdp: Cdp,
    private readonly setup: (sessionId: string | undefined, open: boolean) => Promise<void>,
  ) {
    this.off = cdp.on((method, p, sessionId) => {
      if (method === 'Target.detachedFromTarget') this.children.delete(p.sessionId)
      if (method !== 'Target.attachedToTarget') return
      const id: string = p.sessionId
      this.children.set(id, sessionId || undefined)
      void this.start(id, p.waitingForDebugger === false)
        .catch(() => {})
        .then(() => cdp.send('Runtime.runIfWaitingForDebugger', {}, id))
        .catch(() => {})
    })
  }

  async start(sessionId?: string, open = false): Promise<void> {
    await this.setup(sessionId, open)
    const follow = () =>
      this.cdp.send(
        'Target.setAutoAttach',
        { autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter: [{ type: 'iframe' }] },
        sessionId,
      )
    // Turning this on while an iframe is opening sometimes freezes that iframe and the page never finishes loading (only a reload frees it).
    // While loading, handle the top page first and attach to iframes after everything has opened.
    const loaded = sessionId === undefined ? this.cdp.loaded?.() : undefined
    if (!loaded) return void (await follow())
    void loaded.then(() => (this.disposed ? undefined : follow())).catch(() => {})
  }

  dispose(): void {
    this.disposed = true
    this.off()
  }

  sessions(): (string | undefined)[] {
    return [undefined, ...this.children.keys()]
  }

  parent(sessionId: string): string | undefined {
    return this.children.get(sessionId)
  }

  has(sessionId: string | undefined): boolean {
    return sessionId === undefined || this.children.has(sessionId)
  }

  async list(sessionId: string | undefined): Promise<FrameTree['frame'][]> {
    const { frameTree } = (await this.cdp.send('Page.getFrameTree', {}, sessionId)) as { frameTree: FrameTree }
    return flat(frameTree).map((f) => ({ ...f, url: f.url + (f.urlFragment ?? '') }))
  }

  /** Collects the accessibility trees of all frames and which elements are visible on screen. */
  async read(): Promise<Page> {
    const frames = new Map<FrameInput, FrameRef>()
    const byId = new Map<string, FrameInput>()
    const views = new Map<string, { origin: Rect; clip: Rect }>()
    let root: FrameInput | undefined
    for (const sessionId of this.sessions()) {
      try {
        const list = await this.list(sessionId)
        const found = await Promise.all(
          list.map(async (frame) => {
            const { nodes } = (await this.cdp.send(
              'Accessibility.getFullAXTree',
              { frameId: frame.id },
              sessionId,
            )) as { nodes: AxNode[] }
            const input: FrameInput = {
              id: frame.id,
              url: frame.url,
              nodes,
              passwords: new Set(),
              frames: new Map(),
              visible: new Set(),
            }
            return { frame, input }
          }),
        )
        for (const { frame, input } of found) {
          byId.set(frame.id, input)
          frames.set(input, { sessionId, frameId: frame.id, loaderId: frame.loaderId })
        }
        const top = list[0]!.id
        root ??= byId.get(top)
        const view = sessionId === undefined ? await this.viewport() : await this.ownerView(top, sessionId, byId, views)
        await this.measure(sessionId, top, view, byId, views)
      } catch (e) {
        // Skip iframes that disappeared while reading. Report failures of the top page.
        if (sessionId === undefined) throw e
      }
    }
    return { root: root!, frames }
  }

  private async viewport(): Promise<{ origin: Rect; clip: Rect }> {
    const m = await this.cdp.send('Page.getLayoutMetrics')
    const all = { x: 0, y: 0, w: m.cssLayoutViewport.clientWidth, h: m.cssLayoutViewport.clientHeight }
    return { origin: all, clip: all }
  }

  /** The area an out-of-process iframe takes up inside its parent. Also links it to the parent. */
  private async ownerView(
    frameId: string,
    sessionId: string,
    byId: Map<string, FrameInput>,
    views: Map<string, { origin: Rect; clip: Rect }>,
  ) {
    const parent = this.parent(sessionId)
    const { backendNodeId } = await this.cdp.send('DOM.getFrameOwner', { frameId }, parent)
    for (const [id, f] of byId)
      if (
        id !== frameId &&
        f.nodes.some((n) => n.backendDOMNodeId === backendNodeId) &&
        views.has(`${id}/${backendNodeId}`)
      )
        f.frames.set(backendNodeId, byId.get(frameId)!)
    const key = [...views.keys()].find(
      (k) => k.endsWith(`/${backendNodeId}`) && byId.get(k.split('/')[0]!)?.frames.has(backendNodeId),
    )
    const none = { x: 0, y: 0, w: 0, h: 0 }
    return (key && views.get(key)) || { origin: none, clip: none }
  }

  private async measure(
    sessionId: string | undefined,
    top: string,
    view: { origin: Rect; clip: Rect },
    byId: Map<string, FrameInput>,
    views: Map<string, { origin: Rect; clip: Rect }>,
  ) {
    const [{ documents, strings }, metrics] = await Promise.all([
      this.cdp.send('DOMSnapshot.captureSnapshot', { computedStyles: [] }, sessionId) as Promise<{
        documents: DocSnapshot[]
        strings: string[]
      }>,
      this.cdp.send('Page.getLayoutMetrics', {}, sessionId),
    ])
    // Coordinates are in screen pixels, so divide by the scale.
    const scale = metrics.visualViewport.clientWidth / metrics.cssVisualViewport.clientWidth || 1
    const visit = (index: number, at: { origin: Rect; clip: Rect }): void => {
      const doc = documents[index]
      const frameId = doc && strings[doc.frameId]
      const input = frameId ? byId.get(frameId) : undefined
      if (!doc || !input) return
      const ids = doc.nodes.backendNodeId
      doc.nodes.attributes.forEach((attrs, i) => {
        if (strings[doc.nodes.nodeName[i]!] !== 'INPUT') return
        const get = (name: string) => {
          for (let k = 0; k < attrs.length; k += 2) if (strings[attrs[k]!] === name) return strings[attrs[k + 1]!]
          return undefined
        }
        // Also mask password fields that were switched to show their value.
        if (get('type')?.toLowerCase() === 'password' || /password/i.test(get('autocomplete') ?? ''))
          input.passwords.add(ids[i]!)
      })
      const inner = new Map(
        doc.nodes.contentDocumentIndex?.index.map((n, i) => [n, doc.nodes.contentDocumentIndex!.value[i]!]),
      )
      doc.layout.nodeIndex.forEach((n, i) => {
        const [x, y, w, h] = doc.layout.bounds[i]!.map((v) => v / scale) as [number, number, number, number]
        const box = {
          x: at.origin.x + x - (doc.scrollOffsetX ?? 0) / scale,
          y: at.origin.y + y - (doc.scrollOffsetY ?? 0) / scale,
          w,
          h,
        }
        const seen = cross(box, at.clip)
        const id = ids[n]!
        if (seen.w > 0 && seen.h > 0) input.visible!.add(id)
        if (strings[doc.nodes.nodeName[n]!] !== 'IFRAME' && strings[doc.nodes.nodeName[n]!] !== 'FRAME') return
        const next = { origin: box, clip: seen }
        views.set(`${input.id}/${id}`, next)
        const sub = inner.get(n)
        if (sub === undefined) return
        const subId = strings[documents[sub]!.frameId]
        const child = subId ? byId.get(subId) : undefined
        if (child) input.frames.set(id, child)
        visit(sub, next)
      })
    }
    visit(
      documents.findIndex((d) => strings[d.frameId] === top),
      view,
    )
  }
}
