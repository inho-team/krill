import { randomBytes } from 'node:crypto'
import type { Operator } from '@pitter/browser'
import {
  BrowserDocOpen,
  DEFAULT_PROFILE,
  isLoopbackHost,
  searchUrl,
  type BrowserAct,
  type BrowserFound,
  type BrowserLoginState,
  type BrowserPage,
  type BrowserPlace,
  type BrowserSnapshot,
  type BrowserSpaceView,
} from '@pitter/protocol'
import { BrowserDocs } from './browser-docs.js'
import { BrowserHistory } from './browser-history.js'
import type { PagePatch, BrowserHostEvents } from './browser-host.js'
import {
  checkAwake,
  savedTabs,
  MAX_PAGES,
  moved,
  opening,
  savedOf,
  siteOf,
  savedTab,
  patched,
  type Space,
  type SavedTab,
} from './browser-page.js'
import { BrowserSettings, PREFS_KEY, type BrowserOptions } from './browser-settings.js'
import { BrowserError, isAllowedRequest } from './browser-url.js'

const TABS_KEY = 'browser.tabs'
const MAX_CLOSED = 30

/**
 * 공간과 페이지의 유일한 기준. 바뀌면 'pages'를 낸다.
 * 내 페이지의 콘솔은 'console'로 낸다.
 * 내 탭을 새로 열면 'mineOpened'(새 창이면 붙을 수 있게 된 뒤), 있던 탭의 페이지를 새로 띄우면 'mineWoken'을 낸다.
 * 에이전트 공간에서는 새 창('agentPopup', 붙을 수 있게 되면 'agentOpened')과 스스로 닫힌 페이지('agentClosed')도 알린다.
 */
export class BrowserService extends BrowserSettings {
  private readonly me: Space = { id: 'me', owner: 'user', control: 'user', name: '', seq: 0, pages: new Map() }
  private readonly spaces = new Map<string, Space>([['me', this.me]])
  private closing = false
  private readonly docs: BrowserDocs
  /** 에이전트 공간을 화면에 보일 모양으로. BrowserAgents가 넣는다. */
  views: () => BrowserSpaceView[] = () => []
  /** 에이전트 페이지의 권한 요청에 답한다. BrowserAgents가 넣는다. */
  permission: BrowserHostEvents['permission'] = async () => undefined
  private login: BrowserLoginState | undefined
  /** 마지막으로 저장한 탭 주소. 제목만 바뀔 때는 다시 쓰지 않는다. */
  private saved = ''
  readonly history: BrowserHistory
  /** 사용자가 닫은 탭의 주소. 마지막 것이 뒤다. */
  private readonly closed: SavedTab[] = []
  /** 탭마다 마지막으로 기록한 주소. 새로고침을 새 방문으로 세지 않는다. */
  private readonly visited = new Map<string, string>()

  constructor(opts: BrowserOptions) {
    super(opts)
    this.history = new BrowserHistory(opts.store)
    this.docs = new BrowserDocs(opts.readDoc ?? (async () => 'missing'))
    if (!opts.host) return
    opts.host.bind({
      state: (id, patch) => this.onState(id, patch),
      popup: (openerId, url, background) => this.onPopup(openerId, url, background),
      blocked: (id, url) => {
        const page = this.me.pages.get(id)
        if (!page || !/^https?:/.test(url)) return
        this.me.pages.set(id, { ...page, blocked: url })
        this.changed(this.me)
      },
      openFrom: (id, target, background) => this.openFrom(id, target, background),
      zoomBy: (id, to) => this.zoom(id, to),
      displayOf: (url) => this.displayOf(url),
      identity: () => this.prefs.identity,
      answered: (origin, kind) => this.permissions.get(origin)?.[kind],
      remember: (origin, kinds, allow) => this.setPermission(origin, kinds, allow),
      downloads: (list) => {
        this.downloads = list
        this.refresh()
      },
      readDoc: (req) => this.docs.respond(req),
      docStarted: (id) => {
        const page = this.me.pages.get(id)
        if (!page?.doc?.problem) return
        const { problem: _, ...doc } = page.doc
        this.me.pages.set(id, { ...page, doc })
        this.changed(this.me)
      },
      opened: (id) => void this.emit(this.me.pages.has(id) ? 'mineOpened' : 'agentOpened', id),
      napped: (id) => {
        const page = this.me.pages.get(id)
        if (!page) return
        const { devtools: _, audible: _a, ...rest } = page
        this.me.pages.set(id, { ...rest, loading: false, sleeping: true })
        this.changed(this.me)
      },
      restHours: () => {
        const m = opts.memoryPolicy?.()
        return m?.browserGuestWorktreeRetentionBudget ? m.browserMemorySaverHours : 0
      },
      linked: (id) => {
        const pages = this.spaceOf(id)?.pages
        const by = pages?.get(id)?.openerId
        return (!!by && pages!.has(by)) || [...(pages?.values() ?? [])].some((p) => p.openerId === id)
      },
      closed: (id) => {
        const space = this.spaceOf(id)
        if (!space) return
        this.remove(space, id)
        if (space.owner === 'agent') this.emit('agentClosed', id)
      },
      allows: (url, routed) => isAllowedRequest(url, opts.pitterPorts(), routed),
      route: async (hostId) => {
        if (!opts.routes) throw new BrowserError('browser_unavailable', '다른 기기로 가는 길이 없다.')
        return opts.routes.at(hostId)
      },
      permission: (id, site, what) => this.permission(id, site, what),
      console: (id, m) => void (this.me.pages.has(id) && this.emit('console', id, m)),
      openTab: ({ profile, url, background }) => {
        const inside = /^chrome-extension:\/\/[a-p]{32}\//.test(url)
        this.checkLimit(this.me)
        const page = this.add(this.me, {
          ...this.inProfile(profile),
          url: inside ? url : this.address(url),
          loading: true,
          ...(background ? { background: true as const } : {}),
        })
        this.host().open(opening(this.me, page))
        return page.id
      },
      closeTab: (id) => void (this.me.pages.has(id) && this.closePage(id)),
      profileName: (id) => this.profiles.find((p) => p.id === id)?.name,
      login: (state) => {
        this.login = state === 'ready' ? undefined : state
        this.refresh()
      },
    })
    const saved = opts.store.getSetting<unknown>(TABS_KEY, [])
    for (const raw of Array.isArray(saved) ? saved.slice(0, MAX_PAGES.user) : []) {
      try {
        const { url, profile, doc, via } = savedTab(raw)
        if (doc) this.addDoc(doc, { loading: false, sleeping: true })
        else
          this.add(this.me, {
            ...this.inProfile(profile),
            ...(via ? { via } : {}),
            url: this.address(url, !!via),
            loading: false,
            sleeping: true,
          })
      } catch {
        // 지금은 열 수 없는 주소(막은 포트 등)는 건너뛴다.
      }
    }
  }

  snapshot(): BrowserSnapshot {
    return {
      available: !!this.opts.host,
      pages: [...this.me.pages.values()],
      spaces: this.views(),
      ...(this.login ? { login: this.login } : {}),
      ...(this.opts.host
        ? {
            downloads: this.downloadList(),
            search: this.search,
            prefs: this.prefs,
            profiles: this.profiles,
          }
        : {}),
    }
  }

  isMine(pageId: string): boolean {
    return pageId.startsWith(`${this.me.id}-`)
  }

  /** 프로필을 쓰던 탭도 닫는다. */
  async deleteProfile(id: string): Promise<void> {
    this.knownProfile(id)
    for (const p of this.me.pages.values()) if (p.profile === id) this.closePage(p.id)
    for (let i = this.closed.length; i--;) if (this.closed[i]!.profile === id) this.closed.splice(i, 1)
    this.profiles = this.profiles.filter((p) => p.id !== id)
    // 없앤 프로필을 가리키던 설정은 읽을 때 걸러진다. 다시 적어 남기지 않는다.
    this.opts.store.setSetting(PREFS_KEY, this.prefs)
    this.refresh()
    await this.host().dropProfile(id)
  }

  /** 보던 주소를 다른 프로필로 다시 연다. 적던 글과 앞뒤 기록은 사라진다. */
  switchProfile(pageId: string, id: string): void {
    const page = this.mine(pageId)
    if (page.doc) throw new BrowserError('bad_request', '미리보기 탭에는 프로필이 없다.')
    if (id !== DEFAULT_PROFILE) this.knownProfile(id)
    if ((page.profile ?? DEFAULT_PROFILE) === id) return
    this.restart(page, { ...(page.via ? { via: page.via } : {}), ...this.inProfile(id) })
  }

  /** 쿠키를 두는 곳이 달라져 페이지를 새로 만든다. 앞 페이지와 이어지는 것은 두고 간다. */
  private restart(page: BrowserPage, at: { profile?: string; via?: string }, url = page.url): void {
    if (!page.sleeping) this.host().close(page.id)
    this.me.pages.set(page.id, this.displayed(moved(page, at, url)))
    this.wake(this.me, this.me.pages.get(page.id)!)
  }

  /** 열린 탭이나 방문 기록에 있는 아이콘만 받는다. */
  async icon(url: string): Promise<{ type: string; data: Uint8Array } | undefined> {
    if (!/^https?:/.test(url)) return undefined
    const page = [...this.me.pages.values()].find((p) => p.icon === url)
    if (page?.via) return this.host().icon(url, { ...this.inProfile(page.profile), via: page.via })
    return page || this.history.hasIcon(url) ? this.host().icon(url) : undefined
  }

  openMine(address: string, at: BrowserPlace = {}): BrowserPage {
    const { url, via } = this.routed(address, at.host)
    return this.openIn(this.me, url, { ...this.inProfile(this.profileFor(at)), ...(via ? { via } : {}) })
  }

  /** 워크트리의 파일을 새 탭에서 미리 본다. */
  openDoc(doc: BrowserDocOpen): BrowserPage {
    const host = this.host()
    this.checkLimit(this.me)
    const page = this.addDoc(doc, { loading: true })
    host.open(opening(this.me, page))
    return this.me.pages.get(page.id) ?? page
  }

  private addDoc({ hostId, worktreeId, path }: BrowserDocOpen, init: { loading: boolean; sleeping?: true }) {
    const doc = { hostId, worktreeId, path }
    // 읽지 못한 것 가운데 먼저 것만 알린다. 하나가 풀리면 다음 것을 묻는다.
    const url = this.docs.open(doc, (problem) => {
      const page = this.me.pages.get(id)
      if (!page?.doc || page.doc.problem) return
      this.me.pages.set(id, { ...page, doc: { ...page.doc, problem } })
      this.changed(this.me)
    })
    const page = this.add(this.me, { url, title: path.split('/').at(-1)!, doc, ...init })
    const { id } = page
    return page
  }

  /** 마지막에 닫은 탭을 다시 연다. 없으면 undefined. */
  reopen(): BrowserPage | undefined {
    const last = this.closed.at(-1)
    if (!last) return undefined
    const page = last.doc
      ? this.openDoc(last.doc)
      : this.openIn(this.me, last.url, { ...this.inProfile(last.profile), ...(last.via ? { via: last.via } : {}) })
    this.closed.pop()
    return page
  }

  /** 페이지에 시키는 일. 찾기는 찾은 수를 준다. */
  async act(pageId: string, a: BrowserAct): Promise<BrowserFound | void> {
    const { space, page } = this.operable(pageId)
    if (a.do === 'popup') return this.answerPopup(space, page, a.open)
    if (a.do === 'docAllow') return this.allowDoc(space, page, a.path)
    if (a.do === 'via') return this.moveTo(space, page, a.host ?? undefined)
    if (page.sleeping) return
    if (a.do === 'zoom') return this.zoom(pageId, a.to)
    if (a.do === 'scheme') return this.look(page, { scheme: a.to ?? undefined })
    if (a.do === 'fit') return this.look(page, { fit: a.on || undefined })
    return this.host().act(pageId, a)
  }

  /** 막은 새 창을 열거나 알림만 치운다. */
  private answerPopup(space: Space, page: BrowserPage, open: boolean): void {
    const { blocked, ...rest } = page
    if (!blocked) return
    space.pages.set(page.id, rest)
    this.changed(space)
    if (open) this.openFrom(page.id, { url: blocked }, false)
  }

  private allowDoc(space: Space, page: BrowserPage, path: string): void {
    const { problem, ...doc } = page.doc ?? {}
    // 화면에서 본 것과 다르면 허락하지 않는다.
    if (problem?.why !== 'denied' || problem.path !== path) return
    this.docs.allow(page.url, path)
    space.pages.set(page.id, { ...page, doc: doc as NonNullable<BrowserPage['doc']> })
    this.changed(space)
    this.host().reload(page.id)
  }

  /** 보던 localhost를 다른 기기에서 연다. 비우면 이 컴퓨터다. */
  private moveTo(space: Space, page: BrowserPage, host: string | undefined): void {
    if (space !== this.me || page.doc || page.via === host) return
    const at = { ...this.inProfile(page.profile), ...(host ? this.viaOf(page.url, host) : {}) }
    if (host && !at.via) throw new BrowserError('bad_request', '그 기기에서 열 수 없는 주소다.')
    this.address(page.url, !!at.via)
    this.restart(page, at)
  }

  /** 바뀐 보기를 열린 탭에 적용한다. host가 없으면 모든 탭이다. */
  protected show(host?: string): void {
    for (const [id, p] of this.me.pages) {
      this.me.pages.set(id, this.displayed(p))
      if (!p.sleeping && (!host || siteOf(p.url) === host)) this.host().display(id, this.displayOf(p.url))
    }
    this.changed(this.me)
  }

  private openFrom(pageId: string, target: { url: string } | { search: string }, background: boolean): void {
    const space = this.spaceOf(pageId)
    if (!space || space.control !== 'user') return
    try {
      const url = 'url' in target ? target.url : searchUrl(target.search, this.search)
      const { profile, via } = space.pages.get(pageId)!
      this.openIn(space, url, {
        openerId: pageId,
        ...(profile ? { profile } : {}),
        ...this.viaOf(url, via),
        ...(background ? { background: true } : {}),
      })
    } catch {
      // 한도를 넘었거나 막은 주소다. 새 창과 같이 조용히 거절한다.
    }
  }

  /** typed: 주소 줄에 적은 글이라 주소가 아니면 검색한다. host: 보고 있는 워크트리의 기기. */
  navigate(pageId: string, address: string, typed = false, host?: string): void {
    const { space, page } = this.operable(pageId)
    // localhost끼리 옮길 때는 지금 보는 기기에 머문다. 사용자가 이 컴퓨터를 골랐을 수 있다.
    const here = isLoopbackHost(URL.parse(page.url)?.hostname ?? '')
    const text = this.typed(address, typed)
    const { url, via } =
      // 다시 읽기. 로그인하러 옮겨 간 다른 사이트도 보던 세션에서 다시 연다.
      text === page.url && page.via
        ? { url: this.address(text, true), via: page.via }
        : this.routed(text, space !== this.me ? undefined : here ? page.via : host)
    if (space === this.me && !page.doc && page.via !== via)
      return this.restart(page, { ...this.inProfile(page.profile), ...(via ? { via } : {}) }, url)
    // 미리보기는 밖과 끊겨 있다. 웹 주소는 새로 만든 페이지에서 연다.
    if (page.doc) {
      if (!page.sleeping) this.host().close(pageId)
      this.docs.close(page.url)
      const { doc: _, sleeping: _s, error: _e, prompt: _p, ...rest } = page
      const at = via ? { via } : {}
      return this.wake(space, { ...rest, ...at, title: '', canGoBack: false, canGoForward: false }, url)
    }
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

  /** 내 탭을 폰에 빌려주거나 돌려받는다. 쉬던 탭이면 다시 연다. 누구에게 빌려줬는지는 LentTabs가 안다. */
  lend(pageId: string, on: boolean): void {
    const page = this.mine(pageId)
    if (on && page.sleeping) this.wake(this.me, page)
    this.host().lend(pageId, on)
    const { remote: _, ...rest } = this.mine(pageId)
    this.me.pages.set(pageId, on ? { ...rest, remote: true } : rest)
    this.changed(this.me)
  }

  closePage(pageId: string): void {
    const page = this.mine(pageId)
    if (page.doc || /^https?:/.test(page.url)) this.closed.push(savedOf(page))
    if (this.closed.length > MAX_CLOSED) this.closed.shift()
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
      const { error: _, view: _v, prompt: _p, passkey: _k, audible: _a, ...rest } = page
      space.pages.set(id, { ...rest, loading: false, canGoBack: false, canGoForward: false, sleeping: true })
      this.host().close(id)
    }
    this.changed(space)
  }

  /** 내렸던 페이지를 빈 채로 다시 띄운다. */
  wakePage(spaceId: string, pageId: string): void {
    const space = this.agentSpace(spaceId)
    checkAwake(space, this.spaces.values())
    this.wake(space, space.pages.get(pageId)!)
  }

  /** 조작하는 쪽을 바꾼다. 사용자가 가져오면 쉬던 페이지를 다시 연다. */
  setControl(spaceId: string, who: Operator): void {
    const space = this.agentSpace(spaceId)
    space.control = who === 'agent' ? 'agent' : 'user'
    this.host().control(spaceId, who)
    if (who !== 'agent') for (const p of space.pages.values()) if (p.sleeping) this.wake(space, p)
  }

  /** 에이전트 페이지가 기다리는 패스키 요청을 취소한다. 기다리는 것이 없으면 false. */
  cancelPasskey(spaceId: string, pageId: string): boolean {
    const id = this.agentSpace(spaceId).pages.get(pageId)?.passkey?.id
    if (id) void this.host().act(pageId, { do: 'passkey', id, to: 'cancel' })
    return !!id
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
    this.closing = true
    this.history.flush()
    for (const [id, page] of this.me.pages) if (!page.sleeping) this.opts.host.close(id)
    await Promise.all([...this.spaces.keys()].filter((id) => id !== 'me').map((id) => this.closeSpace(id)))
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

  private openIn(space: Space, address: string, from: Partial<BrowserPage> = {}): BrowserPage {
    const host = this.host()
    const url = this.address(address, !!from.via)
    this.checkLimit(space)
    const page = this.add(space, { ...from, url, loading: true })
    host.open(opening(space, page))
    if (space === this.me) this.emit('mineOpened', page.id)
    return space.pages.get(page.id) ?? page
  }

  private checkLimit(space: Space): void {
    const max = MAX_PAGES[space.owner]
    if (space.pages.size >= max)
      throw new BrowserError('limit_reached', `한 공간에는 페이지를 ${max}개까지 열 수 있다. 쓰지 않는 것을 닫는다.`)
    checkAwake(space, this.spaces.values())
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
    this.host().open(opening(space, { ...page, url }))
    // 새로 띄운 페이지에는 사용자가 고른 것이 없다.
    if (page.view) void this.host().act(page.id, { do: 'view', id: page.view })
    if (page.muted) void this.host().act(page.id, { do: 'mute', on: true })
    this.changed(space)
    if (space === this.me) this.emit('mineWoken', page.id)
  }

  private remove(space: Space, pageId: string): void {
    this.docs.close(space.pages.get(pageId)?.url ?? '')
    this.visited.delete(pageId)
    if (space.pages.delete(pageId)) this.changed(space)
  }

  private onState(pageId: string, patch: PagePatch): void {
    const space = this.spaceOf(pageId)
    const page = space?.pages.get(pageId)
    if (!space || !page) return
    const next = patched(page, patch)
    if (patch.loading && !page.loading) next.loads = (page.loads ?? 0) + 1
    if (space === this.me) this.record(next, patch)
    space.pages.set(pageId, space === this.me ? this.displayed(next) : next)
    this.changed(space)
  }

  /** 방문 기록에 남긴다. */
  private record(next: BrowserPage, patch: PagePatch): void {
    const { id, url } = next
    // 연 뒤의 주소만 남긴다. 주소 줄에 적은 주소는 아직 읽는 중이라 열리지 않을 수 있다.
    if (patch.loading === false && !next.error && this.visited.get(id) !== url) {
      this.visited.set(id, url)
      this.history.visit(url, next.title)
    } else if (patch.title && !next.error && this.visited.get(id) === url) this.history.retitle(url, patch.title)
    // 다른 기기의 아이콘은 방문 기록에서 받을 수 없다.
    if (next.icon && !next.via && this.visited.get(id) === url) this.history.setIcon(url, next.icon)
  }

  private onPopup(openerId: string, raw: string, background: boolean): string | undefined {
    const space = this.spaceOf(openerId)
    if (!space) return undefined
    try {
      // blob은 연 페이지가 만든 문서다(영수증·PDF). 내용은 그 사이트의 것이라 그대로 연다.
      const { profile, via } = space.pages.get(openerId)!
      const url = /^blob:https?:/.test(raw) ? raw : this.address(raw || 'about:blank', !!via)
      this.checkLimit(space)
      const { id } = this.add(space, {
        url,
        loading: true,
        openerId,
        ...(profile ? { profile } : {}),
        // 연 페이지와 같은 세션이다.
        ...(via ? { via } : {}),
        ...(background ? { background: true } : {}),
      })
      if (space.owner === 'agent') this.emit('agentPopup', openerId, id)
      return id
    } catch {
      return undefined
    }
  }

  private changed(space: Space): void {
    if (this.closing) return
    if (space.owner === 'agent') return this.refresh()
    this.opts.host?.listed?.(
      [...space.pages.values()]
        .filter((p) => !p.doc && !p.via)
        .map(({ id, profile, url, title }) => ({ id, profile: profile ?? DEFAULT_PROFILE, url, title })),
    )
    const tabs = savedTabs(space)
    const text = JSON.stringify(tabs)
    if (text !== this.saved) {
      this.saved = text
      this.opts.store.setSetting(TABS_KEY, tabs)
    }
    this.emit('pages', this.snapshot())
  }
}
