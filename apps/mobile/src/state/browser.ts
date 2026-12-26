import type {
  BrowserPage,
  BrowserPrompt,
  BrowserScreenInput,
  BrowserScreenMessage,
  DeviceInput,
} from '@pitter/protocol'
import type { FromPage, ToPage } from '../device/bridge'
import type { ScreenSocket } from './screen'

/** Only live is normal: an image from the current connection was drawn. With lost, the person must reconnect. */
export type BrowserState = 'opening' | 'live' | 'retrying' | 'lost'
export type BrowserView = {
  state: BrowserState
  /** What the page asks. Shown until answered. */
  prompt: BrowserPrompt | null
  /** How many times the page has asked for a file. A brief notice shows on each change. */
  files: number
}
export type PromptAnswer = Extract<BrowserScreenInput, { type: 'answer' }>['value']
export type Point = { x: number; y: number }

export type BrowserDeps = {
  socket(): ScreenSocket
  toPage(m: ToPage): void
  encode(b: ArrayBuffer): string
}

/** The page is gone (4404) or the device was removed (4401): reconnecting will not help. */
const FINAL = new Set([4404, 4401])
const RETRY_DELAYS = [1000, 2000, 3000, 5000, 5000, 7000, 7000]
/** When the size keeps changing, as while the keyboard rises, report it after it settles. */
const SIZE_MS = 150
/** The side length the server accepts. */
const side = (n: number) => Math.round(Math.min(2000, Math.max(200, n)))

/**
 * The connection for viewing one page of an agent space. The app holds the connection; the device screen page does the drawing.
 * The area's size and input are sent only while in control, so a phone that is only watching does not change the controlling side's size.
 */
export class BrowserSession {
  view: BrowserView = { state: 'opening', prompt: null, files: 0 }
  private listeners = new Set<() => void>()
  private deps: BrowserDeps | undefined
  private socket: ScreenSocket | undefined
  private open = false
  private running = false
  private pageReady = false
  private control = false
  private point: Point | undefined
  private size: { width: number; height: number } | undefined
  /** The size last reported on this connection. */
  private told = ''
  private sizing: ReturnType<typeof setTimeout> | undefined
  private timer: ReturnType<typeof setTimeout> | undefined
  private retries = 0
  /** Where the pressed spot goes while picking an element. */
  private choose: ((at: Point) => void) | undefined

  use(deps: BrowserDeps): void {
    this.deps = deps
  }

  subscribe = (run: () => void) => {
    this.listeners.add(run)
    return () => void this.listeners.delete(run)
  }

  start(): void {
    if (this.running) return
    this.running = true
    this.reopen()
  }

  stop(): void {
    this.running = false
    this.drop()
    this.set({ state: 'opening', prompt: this.kept() })
  }

  /** When the file picker opens, the app goes to the background briefly and disconnects. Keep the question so the choice is not lost, and after reconnecting follow what the server reports. */
  private kept(): BrowserPrompt | null {
    return this.view.prompt?.kind === 'file' ? this.view.prompt : null
  }

  reopen(): void {
    this.retries = 0
    if (this.running && this.pageReady) this.connect()
  }

  /** Whether this phone is in control, and where the agent last pressed (0..1). */
  mark(control: boolean, point: Point | undefined): void {
    this.control = control
    this.point = point
    // After taking over again, report the size anew. Another screen may have changed it meanwhile.
    if (!control) this.told = ''
    this.tellPage()
    this.tellSize()
  }

  /** The size of the area that shows the page (px). */
  resize(width: number, height: number): void {
    if (width <= 0 || height <= 0) return
    this.size = { width: side(width), height: side(height) }
    clearTimeout(this.sizing)
    this.sizing = setTimeout(() => this.tellSize(), SIZE_MS)
  }

  send(inputs: DeviceInput[]): void {
    for (const m of inputs) if (m.type === 'touch' || m.type === 'text' || m.type === 'key') this.post(m)
  }

  /** Turns element picking on or off. While on, fingers do not reach the page. */
  pick = (choose: ((at: Point) => void) | undefined): void => {
    this.choose = choose
  }

  answer(id: string, value: PromptAnswer): void {
    this.post({ type: 'answer', id, value })
  }

  fromPage(m: FromPage): void {
    switch (m.type) {
      case 'ready':
        this.pageReady = true
        if (this.running) this.connect()
        return
      case 'send':
        if (m.input.type !== 'touch') return
        if (this.choose) return this.chose(m.input, m.cancelled)
        return this.post(m.cancelled ? { ...m.input, phase: 'cancel' } : m.input)
      case 'drawn':
        this.retries = 0
        return this.set({ state: 'live' })
    }
  }

  private chose(m: Point & { phase: string }, cancelled: boolean | undefined): void {
    if (m.phase === 'end' && !cancelled && this.control && this.open) this.choose?.({ x: m.x, y: m.y })
  }

  private post(m: BrowserScreenInput): void {
    if (this.control && this.open) this.socket?.send(JSON.stringify(m))
  }

  private tellPage(): void {
    if (!this.pageReady) return
    this.deps?.toPage({ type: 'allow', on: this.control })
    this.deps?.toPage({ type: 'point', at: this.control ? null : (this.point ?? null) })
  }

  private tellSize(): void {
    if (!this.size || !this.control || !this.open) return
    const key = `${this.size.width}x${this.size.height}`
    if (key === this.told) return
    this.told = key
    this.post({ type: 'size', ...this.size })
  }

  private connect(): void {
    this.drop()
    const { deps } = this
    if (!deps) return
    if (this.view.state !== 'retrying') this.set({ state: 'opening' })
    const socket = deps.socket()
    socket.binaryType = 'arraybuffer'
    this.socket = socket
    deps.toPage({ type: 'open' })
    this.tellPage()
    socket.onopen = () => {
      if (this.socket !== socket) return
      this.open = true
      this.tellSize()
    }
    socket.onmessage = (e) => {
      if (this.socket !== socket) return
      if (typeof e.data === 'string') return this.heard(e.data)
      if (e.data instanceof ArrayBuffer) deps.toPage({ type: 'frame', data: deps.encode(e.data) })
    }
    socket.onerror = () => undefined
    socket.onclose = (e) => {
      if (this.socket === socket) this.lost(e.code ?? 1006)
    }
  }

  private heard(text: string): void {
    let m: BrowserScreenMessage
    try {
      m = JSON.parse(text) as BrowserScreenMessage
    } catch {
      return
    }
    if (m.type === 'prompt') this.set({ prompt: m.prompt })
    else if (m.type === 'notice') this.set({ files: this.view.files + 1 })
  }

  private lost(code: number): void {
    this.drop()
    const delay = FINAL.has(code) ? undefined : RETRY_DELAYS[this.retries++]
    this.set(delay === undefined ? { state: 'lost', prompt: null } : { state: 'retrying', prompt: this.kept() })
    if (delay !== undefined) this.timer = setTimeout(() => this.running && this.pageReady && this.connect(), delay)
  }

  private drop(): void {
    clearTimeout(this.timer)
    clearTimeout(this.sizing)
    const { socket } = this
    this.socket = undefined
    this.open = false
    this.told = ''
    if (!socket) return
    socket.onopen = socket.onmessage = socket.onclose = null
    socket.close()
    this.deps?.toPage({ type: 'close' })
  }

  private set(next: Partial<BrowserView>): void {
    const view = { ...this.view, ...next }
    if ((Object.keys(view) as (keyof BrowserView)[]).every((k) => view[k] === this.view[k])) return
    this.view = view
    for (const run of this.listeners) run()
  }
}

/** The page being viewed in a space. picked is the one the person chose. */
export type Track = {
  seen: { id: string; openerId?: string | undefined }[]
  picked?: string | undefined
  shown?: string | undefined
}

/**
 * Decides what to view after the page list changes. A new window opened while I am in control (such as a sign-in popup) comes to the front,
 * and closing it returns to the page that opened it. If nothing changed, returns what it was given.
 */
export function follow(t: Track, pages: BrowserPage[], mine: boolean, last: string | undefined): Track {
  const has = (id: string | undefined) => id !== undefined && pages.some((p) => p.id === id)
  const changed = pages.length !== t.seen.length || pages.some((p, i) => p.id !== t.seen[i]?.id)
  let { picked } = t
  if (changed) {
    const fresh = pages.filter((p) => p.openerId && !p.background && !t.seen.some((s) => s.id === p.id)).at(-1)
    if (mine && t.seen.length > 0 && fresh) picked = fresh.id
    else if (t.shown !== undefined && !has(t.shown)) {
      const opener = (id: string | undefined) => t.seen.find((s) => s.id === id)?.openerId
      let back = opener(t.shown)
      while (back !== undefined && !has(back)) back = opener(back)
      picked = back
    }
  }
  const shown = has(picked) ? picked : has(last) ? last : pages.at(-1)?.id
  if (!changed && picked === t.picked && shown === t.shown) return t
  return { seen: pages.map((p) => ({ id: p.id, openerId: p.openerId })), picked, shown }
}

/** The tab name: the title, or the address's host if there is none. */
export const pageLabel = (p: Pick<BrowserPage, 'title' | 'url'>) => p.title || hostOf(p.url)
/** The host of an address. The address as is if it cannot be read. */
export const hostOf = (url: string) => /^https?:\/\/(?:[^/?#]*@)?([^/?#]+)/i.exec(url)?.[1] ?? url
