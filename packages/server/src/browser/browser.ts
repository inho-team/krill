import { randomBytes } from 'node:crypto'
import { EventEmitter } from 'node:events'
import type { Cdp, Mouse, Operator, Rect } from '@pitter/browser'
import type { BrowserLoginState, BrowserPage, BrowserSnapshot, BrowserSpaceView, LogLevel } from '@pitter/protocol'
import { BrowserError, isAllowedRequest, parseAddress } from './browser-url.js'

/** 페이지를 실제로 띄우는 쪽(Electron). 공간과 한도는 모르고 시키는 일만 한다. */
export interface BrowserHost {
  bind(events: BrowserHostEvents): void
  open(p: { pageId: string; spaceId: string; owner: BrowserOwner; url: string }): void
  navigate(pageId: string, url: string): void
  back(pageId: string): void
  reload(pageId: string): void
  /** 마지막 검사 뒤 경과한 시간을 더하고, 화면 밖에 오래 있었고 복원해도 되는 내 탭을 돌려준다. */
  idlePages?(limitMs: number): string[]
  close(pageId: string): void
  /** 에이전트 페이지의 CDP 통로. 페이지가 명령을 받을 수 있을 때 끝난다. 내 페이지는 거절한다. */
  cdp(pageId: string): Promise<Cdp>
  /** 요소를 고르는 동안만 내 페이지에 CDP로 붙는다. 다 쓰면 done을 부른다. 에이전트 페이지는 거절한다. */
  inspect(pageId: string): Promise<{ cdp: Cdp; done(): void }>
  /** 요소를 고르는 동안 마우스의 누름과 뗌이 페이지에 가지 않게 막고, 왼쪽 누름의 자리를 알린다. 다 쓰면 done을 부른다. */
  holdMouse(pageId: string): Mouse & { done(): void }
  /** 페이지에 입력 초점을 준다. */
  focus(pageId: string): void
  /** 화면에 보이는 자리의 그림(base64 PNG). 찍지 못하면 빈 글. 자리는 페이지의 CSS px다. */
  shot(pageId: string, rect: Rect): Promise<string>
  /** 공간을 조작하는 쪽을 바꾼다. 사용자면 Pitter 창에 놓을 수 있고, 에이전트나 원격이면 바로 창에서 뗀다. */
  control(spaceId: string, who: Operator): void
  /** 원격 화면에 맞춘 페이지 크기. 조작하는 쪽이 바뀌면 원래대로 돌아간다. */
  resize(spaceId: string, size: { width: number; height: number }): void
  /** 사용자가 조작하는 페이지의 경고 창을 사용자에게 묻는다. */
  message(pageId: string, d: { type: string; message: string }): Promise<boolean>
  /** 한 사이트의 쿠키와 localStorage만 다른 공간으로 복사하고 옮긴 수를 준다. */
  copyLogin(from: string, to: string, site: string): Promise<number>
  /** 열지 못한 로그인 파일을 지우고 새로 저장하기 시작한다. */
  resetLogin(): void
  /** 공간의 로그인 저장소와 받은 파일을 지운다. 페이지를 모두 닫은 뒤 부른다. */
  dropSpace(spaceId: string): Promise<void>
}

export type BrowserOwner = 'user' | 'agent'
export type PagePatch = Partial<Pick<BrowserPage, 'url' | 'title' | 'loading' | 'canGoBack'>> & {
  /** null이면 오류를 지운다. */
  error?: BrowserPage['error'] | null
}

/** from은 줄을 남긴 파일과 줄 번호. */
export type PageConsole = { level: LogLevel; text: string; from?: string }

export interface BrowserHostEvents {
  state(pageId: string, patch: PagePatch): void
  /** 페이지가 새 창을 연다. 같은 공간의 새 페이지 id를 주거나, 거절하면 undefined. */
  popup(openerId: string, url: string, background: boolean): string | undefined
  /** 새 창의 페이지가 만들어져 CDP로 붙을 수 있다. */
  opened(pageId: string): void
  /** 페이지가 스스로 닫혔다. */
  closed(pageId: string): void
  allows(url: string): boolean
  /** 에이전트 페이지가 권한을 요청한다. 사용자가 답하지 않으면 undefined. */
  permission(pageId: string, site: string, what: string[]): Promise<boolean | undefined>
  /** 내 페이지가 콘솔에 남긴 줄. */
  console(pageId: string, m: PageConsole): void
  /** 저장한 내 로그인을 쓸 수 있는지. */
  login(state: BrowserLoginState | 'ready'): void
}

type Space = {
  id: string
  owner: BrowserOwner
  /** 지금 조작하는 쪽. 내 공간은 늘 나다. */
  control: BrowserOwner
  name: string
  seq: number
  pages: Map<string, BrowserPage>
}

const TABS_KEY = 'browser.tabs'
const MAX_PAGES: Record<BrowserOwner, number> = { user: 20, agent: 5 }
/** 페이지가 떠 있는 에이전트 공간의 최대 수. 하나에 80~90MB쯤 든다(0단계 측정). */
const MAX_AGENT_SPACES = 4

/**
 * 공간과 페이지의 유일한 기준. 바뀌면 'pages'를 낸다.
 * 내 페이지의 콘솔은 'console'로 낸다.
 * 에이전트 공간에서는 새 창('agentPopup', 붙을 수 있게 되면 'agentOpened')과 스스로 닫힌 페이지('agentClosed')도 알린다.
 */
export class BrowserService extends EventEmitter {
  private readonly me: Space = { id: 'me', owner: 'user', control: 'user', name: '', seq: 0, pages: new Map() }
  private readonly spaces = new Map<string, Space>([['me', this.me]])
  private idleTimer?: ReturnType<typeof setInterval>
  private closing = false
  /** 에이전트 공간을 화면에 보일 모양으로. BrowserAgents가 넣는다. */
  views: () => BrowserSpaceView[] = () => []
  /** 에이전트 페이지의 권한 요청에 답한다. BrowserAgents가 넣는다. */
  permission: BrowserHostEvents['permission'] = async () => undefined
  private login: BrowserLoginState | undefined
  /** 마지막으로 저장한 탭 주소. 제목만 바뀔 때는 다시 쓰지 않는다. */
  private saved = ''

  constructor(
    private readonly opts: {
      store: { getSetting<T>(key: string, fallback: T): T; setSetting(key: string, value: unknown): void }
      memoryPolicy?: () => { browserGuestWorktreeRetentionBudget: boolean; browserMemorySaverHours: number }
      host?: BrowserHost
      pitterPorts: () => number[]
    },
  ) {
    super()
    this.setMaxListeners(0)
    if (!opts.host) return
    opts.host.bind({
      state: (id, patch) => this.onState(id, patch),
      popup: (openerId, url, background) => this.onPopup(openerId, url, background),
      opened: (id) => void this.emit('agentOpened', id),
      closed: (id) => {
        const space = this.spaceOf(id)
        if (!space) return
        this.remove(space, id)
        if (space.owner === 'agent') this.emit('agentClosed', id)
      },
      allows: (url) => isAllowedRequest(url, opts.pitterPorts()),
      permission: (id, site, what) => this.permission(id, site, what),
      console: (id, m) => void (this.me.pages.has(id) && this.emit('console', id, m)),
      login: (state) => {
        this.login = state === 'ready' ? undefined : state
        this.refresh()
      },
    })
    if (opts.host.idlePages && opts.memoryPolicy) this.idleTimer = setInterval(() => this.unloadIdle(), 60_000).unref()
    const saved = opts.store.getSetting<unknown>(TABS_KEY, [])
    for (const raw of Array.isArray(saved) ? saved.slice(0, MAX_PAGES.user) : []) {
      try {
        this.add(this.me, { url: this.address(String(raw)), loading: false, sleeping: true })
      } catch {
        // 지금은 열 수 없는 주소(막은 포트 등)는 건너뛴다.
      }
    }
  }

  private unloadIdle() {
    if (this.closing || !this.opts.host?.idlePages || !this.me.pages.size) return
    const policy = this.opts.memoryPolicy?.()
    const enabled = policy?.browserGuestWorktreeRetentionBudget
    const limit = enabled ? policy.browserMemorySaverHours * 3_600_000 : Infinity
    const ids = this.opts.host.idlePages(limit)
    if (!enabled) return
    for (const id of ids) {
      const page = this.me.pages.get(id)
      if (!page || page.sleeping || page.loading || page.error || page.openerId || !/^https?:\/\//.test(page.url))
        continue
      if ([...this.me.pages.values()].some((other) => other.openerId === id)) continue
      this.me.pages.set(id, { ...page, sleeping: true, canGoBack: false })
      this.opts.host.close(id)
      this.changed(this.me)
    }
  }

  snapshot(): BrowserSnapshot {
    return {
      available: !!this.opts.host,
      pages: [...this.me.pages.values()],
      spaces: this.views(),
      ...(this.login ? { login: this.login } : {}),
    }
  }

  isMine(pageId: string): boolean {
    return pageId.startsWith(`${this.me.id}-`)
  }

  openMine(address: string): BrowserPage {
    return this.openIn(this.me, address)
  }

  navigate(pageId: string, address: string): void {
    const { space, page } = this.operable(pageId)
    const url = this.address(address)
    if (page.sleeping) return this.wake(space, page, url)
    // 느린 페이지도 바로 새 주소와 읽는 중을 보인다. 이동이 끝나면 호스트가 실제 주소를 알린다.
    this.onState(pageId, { url, loading: true, error: null })
    this.host().navigate(pageId, url)
  }

  back(pageId: string): void {
    this.operable(pageId)
    this.host().back(pageId)
  }

  /** 새로고침. 잠든 탭이면 연다. */
  reload(pageId: string): void {
    const { space, page } = this.operable(pageId)
    if (page.sleeping) return this.wake(space, page)
    this.host().reload(pageId)
  }

  closePage(pageId: string): void {
    const page = this.mine(pageId)
    this.remove(this.me, pageId)
    if (!page.sleeping) this.host().close(pageId)
  }

  createSpace(name: string): { id: string } {
    this.host()
    const id = `sp_${randomBytes(12).toString('base64url')}`
    this.spaces.set(id, { id, owner: 'agent', control: 'agent', name, seq: 0, pages: new Map() })
    return { id }
  }

  /** 에이전트 페이지를 빈 채로 띄운다. 주소로 옮기는 일은 CDP로 한다(실패 이유를 알기 위해). */
  openPage(spaceId: string, address: string): BrowserPage {
    return this.openIn(this.agentSpace(spaceId), address)
  }

  pagesOf(spaceId: string): BrowserPage[] {
    return [...this.agentSpace(spaceId).pages.values()]
  }

  closeAgentPage(spaceId: string, pageId: string): void {
    const space = this.agentSpace(spaceId)
    const page = space.pages.get(pageId)
    if (!page) throw new BrowserError('page_closed', `닫혔거나 없는 페이지다: ${pageId}`)
    this.remove(space, pageId)
    if (!page.sleeping) this.host().close(pageId)
  }

  /** 쉬는 공간의 페이지를 내리고 주소와 제목만 남긴다. */
  sleepSpace(spaceId: string): void {
    const space = this.agentSpace(spaceId)
    for (const [id, page] of space.pages) {
      if (page.sleeping) continue
      const { error: _, ...rest } = page
      space.pages.set(id, { ...rest, loading: false, canGoBack: false, sleeping: true })
      this.host().close(id)
    }
    this.changed(space)
  }

  /** 내렸던 페이지를 빈 채로 다시 띄운다. */
  wakePage(spaceId: string, pageId: string): void {
    const space = this.agentSpace(spaceId)
    this.checkSpaces(space)
    this.wake(space, space.pages.get(pageId)!)
  }

  /** 조작하는 쪽을 바꾼다. 사용자가 가져오면 쉬던 페이지를 다시 연다. */
  setControl(spaceId: string, who: Operator): void {
    const space = this.agentSpace(spaceId)
    space.control = who === 'agent' ? 'agent' : 'user'
    this.host().control(spaceId, who)
    if (who !== 'agent') for (const p of space.pages.values()) if (p.sleeping) this.wake(space, p)
  }

  resize(spaceId: string, size: { width: number; height: number }): void {
    this.host().resize(spaceId, size)
  }

  copyLogin(from: string, to: string, site: string): Promise<number> {
    return this.host().copyLogin(from, to, site)
  }

  resetLogin(): void {
    this.host().resetLogin()
  }

  message(pageId: string, d: { type: string; message: string }): Promise<boolean> {
    return this.host().message(pageId, d)
  }

  /** 에이전트가 적은 주소를 확인한다. */
  checkAddress(text: string): string {
    return this.address(text)
  }

  cdp(pageId: string): Promise<Cdp> {
    return this.host().cdp(pageId)
  }

  inspect(pageId: string): Promise<{ cdp: Cdp; done(): void }> {
    return this.host().inspect(pageId)
  }

  holdMouse(pageId: string): Mouse & { done(): void } {
    return this.host().holdMouse(pageId)
  }

  focus(pageId: string): void {
    this.host().focus(pageId)
  }

  shot(pageId: string, rect: Rect): Promise<string> {
    return this.host().shot(pageId, rect)
  }

  /** 내 탭. 없으면 undefined. */
  myPage(pageId: string): BrowserPage | undefined {
    return this.me.pages.get(pageId)
  }

  /** 화면에 다시 알린다(실행 상태처럼 페이지 밖의 것이 바뀌었을 때). */
  refresh(): void {
    if (!this.closing) this.emit('pages', this.snapshot())
  }

  async closeSpace(spaceId: string): Promise<void> {
    const space = this.agentSpace(spaceId)
    this.spaces.delete(spaceId)
    for (const [id, page] of space.pages) if (!page.sleeping) this.host().close(id)
    this.refresh()
    await this.host().dropSpace(spaceId)
  }

  /** 앱을 끌 때. 저장한 탭 주소는 남긴다. */
  async close(): Promise<void> {
    if (!this.opts.host) return
    clearInterval(this.idleTimer)
    this.closing = true
    for (const [id, page] of this.me.pages) if (!page.sleeping) this.opts.host.close(id)
    await Promise.all([...this.spaces.keys()].filter((id) => id !== 'me').map((id) => this.closeSpace(id)))
  }

  private host(): BrowserHost {
    if (!this.opts.host) throw new BrowserError('browser_unavailable', '이 환경에서는 브라우저를 쓸 수 없다.')
    return this.opts.host
  }

  private address(text: string): string {
    const url = parseAddress(text)
    if (!isAllowedRequest(url, this.opts.pitterPorts()))
      throw new BrowserError('blocked_url', 'Pitter 자신의 포트는 열 수 없다.')
    return url
  }

  private agentSpace(id: string): Space {
    const space = this.spaces.get(id)
    if (space?.owner !== 'agent') throw new BrowserError('space_closed', `닫혔거나 없는 공간이다: ${id}`)
    return space
  }

  private mine(pageId: string): BrowserPage {
    const page = this.me.pages.get(pageId)
    if (!page) throw new BrowserError('page_closed', `닫혔거나 없는 페이지다: ${pageId}`)
    return page
  }

  /** 화면에서 움직일 수 있는 페이지: 내 탭과, 가져온 공간의 페이지. */
  private operable(pageId: string): { space: Space; page: BrowserPage } {
    for (const space of this.spaces.values()) {
      const page = space.control === 'user' ? space.pages.get(pageId) : undefined
      if (page) return { space, page }
    }
    throw new BrowserError('page_closed', `닫혔거나 움직일 수 없는 페이지다: ${pageId}`)
  }

  private spaceOf(pageId: string): Space | undefined {
    if (this.closing) return undefined
    for (const s of this.spaces.values()) if (s.pages.has(pageId)) return s
    return undefined
  }

  private openIn(space: Space, address: string): BrowserPage {
    const host = this.host()
    const url = this.address(address)
    this.checkLimit(space)
    const page = this.add(space, { url, loading: true })
    host.open({ pageId: page.id, spaceId: space.id, owner: space.owner, url: startUrl(space, url) })
    return space.pages.get(page.id) ?? page
  }

  private checkLimit(space: Space): void {
    const max = MAX_PAGES[space.owner]
    if (space.pages.size >= max)
      throw new BrowserError('limit_reached', `한 공간에는 페이지를 ${max}개까지 열 수 있다. 쓰지 않는 것을 닫는다.`)
    this.checkSpaces(space)
  }

  private checkSpaces(space: Space): void {
    const awake = (s: Space) => [...s.pages.values()].some((p) => !p.sleeping)
    if (space.owner === 'user' || awake(space)) return
    const busy = [...this.spaces.values()].filter((s) => s.owner === 'agent' && awake(s)).length
    if (busy >= MAX_AGENT_SPACES)
      throw new BrowserError(
        'limit_reached',
        `에이전트 공간은 ${MAX_AGENT_SPACES}개까지 쓸 수 있다. 다른 공간이 끝난 뒤 연다.`,
      )
  }

  private add(space: Space, init: Pick<BrowserPage, 'url' | 'loading'> & Partial<BrowserPage>): BrowserPage {
    const page: BrowserPage = { id: `${space.id}-p${++space.seq}`, title: '', canGoBack: false, ...init }
    space.pages.set(page.id, page)
    this.changed(space)
    return page
  }

  private wake(space: Space, page: BrowserPage, url = page.url): void {
    const { sleeping: _, ...rest } = page
    space.pages.set(page.id, { ...rest, url, loading: true })
    this.host().open({ pageId: page.id, spaceId: space.id, owner: space.owner, url: startUrl(space, url) })
    this.changed(space)
  }

  private remove(space: Space, pageId: string): void {
    if (space.pages.delete(pageId)) this.changed(space)
  }

  private onState(pageId: string, { error, ...patch }: PagePatch): void {
    const space = this.spaceOf(pageId)
    const page = space?.pages.get(pageId)
    if (!space || !page) return
    const next: BrowserPage = { ...page, ...patch }
    if (error) next.error = error
    else if (error === null) delete next.error
    space.pages.set(pageId, next)
    this.changed(space)
  }

  private onPopup(openerId: string, raw: string, background: boolean): string | undefined {
    const space = this.spaceOf(openerId)
    if (!space) return undefined
    try {
      // blob은 연 페이지가 만든 문서다(영수증·PDF). 내용은 그 사이트의 것이라 그대로 연다.
      const url = /^blob:https?:/.test(raw) ? raw : this.address(raw || 'about:blank')
      this.checkLimit(space)
      const { id } = this.add(space, { url, loading: true, openerId, ...(background ? { background: true } : {}) })
      if (space.owner === 'agent') this.emit('agentPopup', openerId, id)
      return id
    } catch {
      return undefined
    }
  }

  private changed(space: Space): void {
    if (this.closing) return
    if (space.owner === 'agent') return this.refresh()
    const urls = [...space.pages.values()].map((p) => p.url).filter((u) => /^https?:/.test(u))
    const text = JSON.stringify(urls)
    if (text !== this.saved) {
      this.saved = text
      this.opts.store.setSetting(TABS_KEY, urls)
    }
    this.emit('pages', this.snapshot())
  }
}

/** 에이전트 페이지는 빈 채로 띄운 뒤 CDP로 옮긴다. */
const startUrl = (space: Space, url: string) => (space.control === 'agent' ? 'about:blank' : url)
