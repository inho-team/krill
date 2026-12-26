import type {
  BrowserPage,
  BrowserPrompt,
  BrowserScreenInput,
  BrowserScreenMessage,
  DeviceInput,
} from '@pitter/protocol'
import type { FromPage, ToPage } from '../device/bridge'
import type { ScreenSocket } from './screen'

/** live만 정상이다: 지금 연결의 그림을 그렸다. lost는 사람이 다시 이어야 한다. */
export type BrowserState = 'opening' | 'live' | 'retrying' | 'lost'
export type BrowserView = {
  state: BrowserState
  /** 페이지가 묻는 것. 답할 때까지 보인다. */
  prompt: BrowserPrompt | null
  /** 페이지가 파일을 달라고 한 횟수. 바뀔 때마다 잠깐 알린다. */
  files: number
}
export type PromptAnswer = Extract<BrowserScreenInput, { type: 'answer' }>['value']
export type Point = { x: number; y: number }

export type BrowserDeps = {
  socket(): ScreenSocket
  toPage(m: ToPage): void
  encode(b: ArrayBuffer): string
}

/** 페이지가 없거나(4404) 해제된 기기다(4401): 다시 붙어도 소용없다. */
const FINAL = new Set([4404, 4401])
const RETRY_DELAYS = [1000, 2000, 3000, 5000, 5000, 7000, 7000]
/** 자판이 올라오는 동안처럼 크기가 이어서 바뀌면 멈춘 뒤에 알린다. */
const SIZE_MS = 150
/** 서버가 받는 한 변의 크기. */
const side = (n: number) => Math.round(Math.min(2000, Math.max(200, n)))

/**
 * 에이전트 공간의 페이지 하나를 보는 연결. 연결은 앱이 쥐고, 그리는 일은 기기 화면 페이지가 한다.
 * 조작하는 동안에만 칸의 크기와 입력을 보낸다. 보기만 하는 폰이 조작하는 쪽의 크기를 바꾸지 않게 한다.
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
  /** 이 연결에 마지막으로 알린 크기. */
  private told = ''
  private sizing: ReturnType<typeof setTimeout> | undefined
  private timer: ReturnType<typeof setTimeout> | undefined
  private retries = 0
  /** 요소를 고르는 중이면 누른 자리를 받는 곳. */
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

  /** 파일을 고르는 창이 뜨면 앱이 잠깐 뒤로 가 끊긴다. 고른 것을 잃지 않게 물음을 두고, 다시 이으면 서버가 알려 준 것을 따른다. */
  private kept(): BrowserPrompt | null {
    return this.view.prompt?.kind === 'file' ? this.view.prompt : null
  }

  reopen(): void {
    this.retries = 0
    if (this.running && this.pageReady) this.connect()
  }

  /** 이 폰이 조작하는지, 에이전트가 마지막으로 누른 자리(0..1)가 어디인지. */
  mark(control: boolean, point: Point | undefined): void {
    this.control = control
    this.point = point
    // 다시 가져오면 크기를 새로 알린다. 그 사이 다른 화면이 바꿨을 수 있다.
    if (!control) this.told = ''
    this.tellPage()
    this.tellSize()
  }

  /** 페이지를 보여 줄 칸의 크기(px). */
  resize(width: number, height: number): void {
    if (width <= 0 || height <= 0) return
    this.size = { width: side(width), height: side(height) }
    clearTimeout(this.sizing)
    this.sizing = setTimeout(() => this.tellSize(), SIZE_MS)
  }

  send(inputs: DeviceInput[]): void {
    for (const m of inputs) if (m.type === 'touch' || m.type === 'text' || m.type === 'key') this.post(m)
  }

  /** 요소 고르기를 켜거나 끈다. 켠 동안 손가락은 페이지에 가지 않는다. */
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

/** 공간에서 지금 보는 페이지. picked는 사람이 고른 것이다. */
export type Track = {
  seen: { id: string; openerId?: string | undefined }[]
  picked?: string | undefined
  shown?: string | undefined
}

/**
 * 페이지 목록이 바뀐 뒤 무엇을 볼지 정한다. 내가 조작하는 동안 열린 새 창(로그인 팝업 등)은 앞으로 오고,
 * 닫히면 그 창을 연 페이지로 돌아간다. 바뀐 것이 없으면 받은 것을 그대로 준다.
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

/** 탭 이름: 제목, 없으면 주소의 호스트. */
export const pageLabel = (p: Pick<BrowserPage, 'title' | 'url'>) => p.title || hostOf(p.url)
/** 주소의 호스트. 읽지 못하면 주소 그대로다. */
export const hostOf = (url: string) => /^https?:\/\/(?:[^/?#]*@)?([^/?#]+)/i.exec(url)?.[1] ?? url
