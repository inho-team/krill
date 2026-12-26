import type { Cdp } from '@pitter/browser'
import {
  BROWSER_AGENT_SIZE,
  encodeDeviceFrame,
  type BrowserPrompt,
  type BrowserScreenInput,
  type BrowserScreenMessage,
} from '@pitter/protocol'
import type { Answer, BrowserAgents, Prompt } from './browser-agent.js'
import type { LentTabs } from './browser-lent.js'
import type { BrowserUploads } from './browser-uploads.js'
import { BrowserError } from './browser-url.js'
import type { BrowserService } from './browser.js'

export type ScreenViewer = {
  frame(b: Uint8Array): void
  message(m: BrowserScreenMessage): void
  /** Bytes not sent yet. */
  bufferedAmount(): number
  /** The page closed. */
  gone(): void
  /** Can upload files the page asks for. */
  files?: boolean
  /** A screen that said it draws the cursor and answers arrived when it gets there. */
  arrives?: boolean
}
type View = {
  viewer: ScreenViewer
  pageId: string
  /** The unit that is controlled together and shares a size: the id of an agent space, or of my lent tab. */
  spaceId: string
  size?: { width: number; height: number }
  /** The next image for a slow screen. Replaced when a newer one arrives. */
  pending?: Uint8Array
  timer?: NodeJS.Timeout
}
type Cast = {
  views: Set<View>
  stop?: () => void
  last?: Uint8Array
  /** Size of the last image (page coordinates). 0 if there is none yet. */
  width: number
  height: number
  /** Waiting to make it draw again. */
  redraw?: NodeJS.Timeout
}
type Waiting = { pageId: string; prompt: BrowserPrompt; done(v: Answer | undefined): void }

const CAST = { format: 'jpeg', quality: 60, maxWidth: 1600, maxHeight: 1600 }
const FLUSH_MS = 20
/** If no matching image arrives within this long, the page is made to draw again. */
const REDRAW_MS = 150
const REDRAW_TRIES = 5
/** Waits only this long for the cursor to arrive, so a disconnected screen cannot hold up the agent. */
const ARRIVE_MS = 1500

/** Sends the screen of an agent space to viewers, and takes input and answers from the screen controlling it remotely. */
export class BrowserScreens {
  private readonly casts = new Map<string, Cast>()
  /** The screen that set the space's size: the one that controlled it last. */
  private readonly sizer = new Map<string, View>()
  private readonly waiting = new Map<string, Waiting[]>()
  /** Screens whose cursor arrival is being awaited. */
  private readonly aiming = new Map<number, { left: Set<View>; done(): void }>()
  private aims = 0
  private last = 0
  /** Closed because the app is ending. Spaces are not read after this. */
  private closed = false

  constructor(
    private readonly browser: BrowserService,
    private readonly agents: BrowserAgents,
    private readonly lent: LentTabs,
    private readonly uploads?: Pick<BrowserUploads, 'put'>,
  ) {
    agents.prompt = (pageId, p) => this.prompt(pageId, p)
    agents.aim = (pageId, p) => this.aim(pageId, p)
    agents.file = lent.file = (pageId, f) => this.file(pageId, f)
    lent.prompt = agents.prompt
    browser.on('pages', () => this.sync())
  }

  /** Closed before the spaces when the app ends. Collects transfers and timers and tells watching screens it is over. */
  close(): void {
    if (this.closed) return
    this.closed = true
    for (const cast of this.casts.values()) {
      cast.stop?.()
      delete cast.stop
      clearTimeout(cast.redraw)
      delete cast.redraw
      for (const v of cast.views) {
        clearTimeout(v.timer)
        v.viewer.gone()
      }
    }
    for (const a of this.aiming.values()) a.done()
    this.casts.clear()
    this.sizer.clear()
    for (const [id, all] of this.waiting) for (const w of all.slice()) this.drop(id, w)
  }

  private groupOf(pageId: string): string {
    return this.browser.isMine(pageId) ? pageId : spaceOf(pageId)
  }
  /** Whoever lets this group be controlled. */
  private hand(group: string): BrowserAgents | LentTabs {
    return this.browser.isMine(group) ? this.lent : this.agents
  }
  private remote(group: string): boolean {
    return this.hand(group).remote(group)
  }

  /** Starts viewing one page. Only pages of agent spaces and my tabs borrowed by device can be viewed. */
  attach(pageId: string, viewer: ScreenViewer, device?: string): { input(m: BrowserScreenInput): void; close(): void } {
    const others = this.browser.isMine(pageId) && this.lent.holder(pageId) !== device
    if (this.closed || others || !this.page(pageId))
      throw new BrowserError('page_closed', `This page is closed or cannot be viewed: ${pageId}`)
    const view: View = { viewer, pageId, spaceId: this.groupOf(pageId) }
    this.lent.watched(pageId, true)
    let cast = this.casts.get(pageId)
    if (!cast) this.casts.set(pageId, (cast = { views: new Set(), width: 0, height: 0 }))
    cast.views.add(view)
    if (cast.last) viewer.frame(cast.last)
    const ask = this.waiting.get(view.spaceId)?.[0]
    // A screen that disconnected while choosing a file and came back does not know about prompts that ended meanwhile.
    if (ask || viewer.files) this.show(view, ask?.prompt ?? null)
    this.start(pageId, cast)
    return { input: (m) => this.input(view, m), close: () => this.detach(view) }
  }

  private detach(view: View): void {
    const cast = this.casts.get(view.pageId)
    if (!cast?.views.delete(view)) return
    for (const n of this.aiming.keys()) this.arrived(n, view)
    clearTimeout(view.timer)
    // Keep a press from staying down when the pressing screen disconnects.
    if (this.sizer.get(view.spaceId) === view) {
      this.sizer.delete(view.spaceId)
      this.hand(view.spaceId).input(view.pageId, { type: 'touch', phase: 'cancel', x: 0, y: 0 })
    }
    if (cast.views.size) return
    this.casts.delete(view.pageId)
    this.lent.watched(view.pageId, false)
    cast.stop?.()
  }

  private input(view: View, m: BrowserScreenInput): void {
    const { pageId, spaceId } = view
    if (m.type === 'arrived') return this.arrived(m.n, view)
    if (m.type === 'size') {
      view.size = { width: m.width, height: m.height }
      const now = this.sizer.get(spaceId)
      if (!now || now === view) this.resize(view)
      return
    }
    if (!this.remote(spaceId)) return
    if (m.type === 'answer') return this.answer(spaceId, m.id, m.value)
    if (this.sizer.get(spaceId) !== view) this.resize(view)
    if (m.type === 'text' || m.type === 'key') return this.hand(spaceId).input(pageId, m)
    const cast = this.casts.get(pageId)
    // Before an image arrives, it is not known what is being pressed.
    if (!cast?.width) return
    this.hand(spaceId).input(pageId, { ...m, x: m.x * cast.width, y: m.y * cast.height })
  }

  /** Sends the spot to screens that have an image, and completes when all answering screens have arrived or time runs out. */
  private aim(pageId: string, p: { x: number; y: number; press: boolean }): Promise<void> | undefined {
    const cast = this.casts.get(pageId)
    if (this.closed || !cast?.width || !cast.views.size) return undefined
    const n = ++this.aims
    const at = (v: number, all: number) => Math.min(1, Math.max(0, v / all))
    const m: BrowserScreenMessage = {
      type: 'cursor',
      n,
      x: at(p.x, cast.width),
      y: at(p.y, cast.height),
      ...(p.press ? { press: true } : {}),
    }
    // If only screens that do not answer (phones) are watching, do not wait.
    const left = new Set([...cast.views].filter((v) => v.viewer.arrives))
    const shown = left.size ? this.waitFor(n, left) : undefined
    for (const v of cast.views) v.viewer.message(m)
    return shown
  }

  private waitFor(n: number, left: Set<View>): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer)
        this.aiming.delete(n)
        resolve()
      }
      const timer = setTimeout(done, ARRIVE_MS)
      this.aiming.set(n, { left, done })
    })
  }

  private arrived(n: number, view: View): void {
    const a = this.aiming.get(n)
    if (a?.left.delete(view) && !a.left.size) a.done()
  }

  private resize(view: View): void {
    if (!view.size || !this.remote(view.spaceId)) return
    this.sizer.set(view.spaceId, view)
    this.hand(view.spaceId).resize(view.spaceId, view.size)
    for (const [id, cast] of this.casts) if (this.groupOf(id) === view.spaceId) this.redraw(id, cast)
  }

  private page(pageId: string) {
    if (this.browser.isMine(pageId)) return this.lent.page(pageId)
    const space = this.browser.snapshot().spaces.find((s) => s.id === spaceOf(pageId))
    return space?.pages.find((p) => p.id === pageId)
  }

  /** Adjusts whenever spaces and pages change. */
  private sync(): void {
    if (this.closed) return
    for (const [pageId, cast] of this.casts) {
      const page = this.page(pageId)
      if (page && !page.sleeping) {
        this.start(pageId, cast)
        this.redraw(pageId, cast)
        continue
      }
      cast.stop?.()
      delete cast.stop
      delete cast.last
      cast.width = 0
      // If my tab was created anew, fit the size again.
      if (page && this.browser.isMine(pageId)) this.sizer.delete(pageId)
      if (page) continue
      this.casts.delete(pageId)
      for (const v of cast.views) {
        clearTimeout(v.timer)
        if (this.sizer.get(v.spaceId) === v) this.sizer.delete(v.spaceId)
        v.viewer.gone()
      }
    }
    for (const id of this.sizer.keys()) if (!this.remote(id)) this.sizer.delete(id)
    // If remote control was just taken, fit to a screen that already reported its size.
    for (const { views } of this.casts.values()) for (const v of views) if (!this.sizer.has(v.spaceId)) this.resize(v)
    for (const [id, all] of this.waiting)
      for (const w of all.slice()) if (!this.remote(id) || !this.page(w.pageId)) this.drop(id, w)
  }

  private cdp(pageId: string): Promise<Cdp> {
    return this.browser.isMine(pageId) ? this.lent.cdp(pageId) : this.browser.cdp(pageId)
  }

  private start(pageId: string, cast: Cast): void {
    if (cast.stop || !this.page(pageId) || this.page(pageId)!.sleeping) return
    let cdp: Cdp | undefined
    let off = () => {}
    const stop = () => {
      off()
      void cdp?.send('Page.stopScreencast').catch(() => {})
    }
    cast.stop = stop
    const live = () => cast.stop === stop && this.casts.get(pageId) === cast
    void (async () => {
      const c = await this.cdp(pageId)
      if (!live()) return
      cdp = c
      off = c.on((method, p, sessionId) => {
        if (sessionId !== undefined) return
        if (method === 'Page.javascriptDialogClosed') return this.dropPage(pageId, 'dialog')
        if (method === 'Page.frameNavigated' && !p.frame.parentId) return this.dropPage(pageId, 'pick')
        if (method !== 'Page.screencastFrame') return
        void c.send('Page.screencastFrameAck', { sessionId: p.sessionId }).catch(() => {})
        cast.width = p.metadata.deviceWidth
        cast.height = p.metadata.deviceHeight
        cast.last = encodeDeviceFrame(1, 0, 0, Date.now(), Buffer.from(p.data, 'base64'))
        for (const v of cast.views) this.push(v, cast.last)
      })
      await c.send('Page.startScreencast', CAST)
      this.redraw(pageId, cast)
    })().catch(() => {
      // Turned on again the next time the space changes.
      if (!live()) return
      off()
      delete cast.stop
    })
  }

  /** Whether the image due now has arrived. The size of a page in the Mac window is unknown, so having one is enough. */
  private fits(pageId: string, { width, height }: Cast): boolean {
    const id = this.groupOf(pageId)
    const placed = this.browser.snapshot().spaces.find((s) => s.id === id)?.state === 'user' && !this.remote(id)
    const want = this.remote(id) ? this.sizer.get(id)?.size : placed ? undefined : BROWSER_AGENT_SIZE
    return want ? width === want.width && height === want.height : width > 0
  }

  /** A still screen that was just opened or resized sometimes misses an image. Capturing once makes it draw again (stage 4 test). */
  private redraw(pageId: string, cast: Cast, tries = REDRAW_TRIES): void {
    if (this.closed || cast.redraw || !tries || this.fits(pageId, cast)) return
    cast.redraw = setTimeout(() => {
      delete cast.redraw
      if (this.closed || this.casts.get(pageId) !== cast || !cast.stop || this.fits(pageId, cast)) return
      void this.cdp(pageId)
        .then((c) => c.send('Page.captureScreenshot', { format: 'jpeg', quality: 1 }))
        .catch(() => {})
      this.redraw(pageId, cast, tries - 1)
    }, REDRAW_MS)
  }

  /** Sent only to screens that finished sending the previous image. For a screen that fell behind, only the newest image is kept. */
  private push(view: View, b: Uint8Array): void {
    if (view.viewer.bufferedAmount() === 0) {
      delete view.pending
      return view.viewer.frame(b)
    }
    view.pending = b
    view.timer ??= setTimeout(() => {
      delete view.timer
      if (view.pending) this.push(view, view.pending)
    }, FLUSH_MS)
  }

  private tell(spaceId: string, m: BrowserScreenMessage): void {
    for (const { views } of this.casts.values()) for (const v of views) if (v.spaceId === spaceId) v.viewer.message(m)
  }

  /** A prompt for files is shown only to screens that can upload. */
  private show(v: View, prompt: BrowserPrompt | null): void {
    if (prompt?.kind === 'file' && !v.viewer.files) return v.viewer.message({ type: 'notice', code: 'file' })
    v.viewer.message({ type: 'prompt', prompt })
  }

  private ask(spaceId: string, prompt: BrowserPrompt | null): void {
    for (const { views } of this.casts.values()) for (const v of views) if (v.spaceId === spaceId) this.show(v, prompt)
  }

  private async file(pageId: string, { multiple }: { multiple?: boolean }): Promise<string[] | undefined> {
    const id = this.groupOf(pageId)
    const able = [...this.casts.values()].some((c) => [...c.views].some((v) => v.spaceId === id && v.viewer.files))
    if (!this.uploads || multiple === undefined || !able) {
      this.tell(id, { type: 'notice', code: 'file' })
      return undefined
    }
    const held = await this.prompt(pageId, { kind: 'file', multiple })
    return Array.isArray(held) ? this.uploads.put(pageId, held as string[]) : undefined
  }

  private prompt(pageId: string, p: Prompt): Promise<Answer | undefined> {
    const id = this.groupOf(pageId)
    if (this.closed || !this.remote(id)) return Promise.resolve(undefined)
    const all = this.waiting.get(id) ?? []
    this.waiting.set(id, all)
    return new Promise((done) => {
      all.push({ pageId, prompt: { ...p, id: `q${++this.last}` } as BrowserPrompt, done })
      if (all.length === 1) this.ask(id, all[0]!.prompt)
    })
  }

  private answer(spaceId: string, id: string, value: Answer): void {
    const w = this.waiting.get(spaceId)?.find((x) => x.prompt.id === id)
    if (!w) return
    if (value === false || fits(w.prompt, value)) this.drop(spaceId, w, value)
  }

  /** Ends the prompt and shows the next one. */
  private drop(spaceId: string, w: Waiting, value?: Answer): void {
    const all = this.waiting.get(spaceId)!
    const first = all[0] === w
    all.splice(all.indexOf(w), 1)
    if (!all.length) this.waiting.delete(spaceId)
    w.done(value)
    if (first) this.ask(spaceId, all[0]?.prompt ?? null)
  }

  /** Withdraws a prompt that already ended on the page side. */
  private dropPage(pageId: string, what: 'dialog' | 'pick'): void {
    const id = this.groupOf(pageId)
    for (const w of (this.waiting.get(id) ?? []).slice())
      if (w.pageId === pageId && (w.prompt.kind === 'dialog') === (what === 'dialog')) this.drop(id, w)
  }
}

function fits(p: BrowserPrompt, v: Answer): boolean {
  if (p.kind === 'dialog') return v === true
  if (p.kind === 'input') return typeof v === 'string'
  if (!Array.isArray(v)) return false
  if (p.kind === 'select') return v.every((x) => typeof x === 'number')
  return v.length > 0 && (p.multiple || v.length === 1) && v.every((x) => typeof x === 'string')
}

/** `sp_x-p1` → `sp_x`. The space id contains `-` too. */
export const spaceOf = (pageId: string) => pageId.slice(0, Math.max(0, pageId.lastIndexOf('-p')))
