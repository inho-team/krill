import { randomBytes } from 'node:crypto'
import { EventEmitter } from 'node:events'
import type { Cdp, Mouse, Operator, Rect } from '@pitter/browser'
import {
  BROWSER_IDENTITIES,
  BROWSER_PERMISSIONS,
  BROWSER_PREFS,
  BROWSER_PROFILE_SCOPES,
  BROWSER_SEARCHES,
  BROWSER_ZOOMS,
  BrowserDocOpen,
  DEFAULT_PROFILE,
  DOC_SCHEME,
  isLoopbackHost,
  searchUrl,
  type BrowserAct,
  type BrowserDownload,
  type BrowserDownloadAct,
  type BrowserFound,
  type BrowserIdentity,
  type BrowserLoginState,
  type BrowserPage,
  type BrowserPermissionSet,
  type BrowserPlace,
  type BrowserPrefs,
  type BrowserPrefsPatch,
  type BrowserProfile,
  type BrowserSearch,
  type BrowserSitePermissions,
  type BrowserSnapshot,
  type BrowserSpaceView,
  type LogLevel,
  type PasswordMerge,
  type PasswordRow,
} from '@pitter/protocol'
import { BrowserDocs, readDocUrl, type DocRead } from './browser-docs.js'
import { BrowserHistory } from './browser-history.js'
import type { BrowserRoutes, RouteProxy } from './browser-route.js'
import { BrowserError, isAllowedRequest, parseAddress, parseTyped } from './browser-url.js'

/** 사이트마다 기억하는 것과 막은 새 창은 서비스가 정한다. 나머지는 페이지를 띄운 쪽이 그대로 한다. */
export type HostAct = Exclude<BrowserAct, { do: 'zoom' | 'popup' | 'scheme' | 'fit' | 'docAllow' | 'via' }>
/** 사이트마다 기억하는 보기. zoom은 확대 비율(%)이다. */
export type SiteDisplay = { zoom: number; scheme?: 'light' | 'dark'; fit?: true }

/** 페이지를 실제로 띄우는 쪽(Electron). 공간과 한도는 모르고 시키는 일만 한다. */
/** 다른 브라우저나 파일에서 읽은 쿠키. 값은 로그와 오류에 담지 않는다. */
export type ImportedCookie = {
  name: string
  value: string
  domain: string
  path: string
  hostOnly?: boolean
  secure?: boolean
  httpOnly?: boolean
  sameSite?: 'unspecified' | 'no_restriction' | 'lax' | 'strict'
  expirationDate?: number
}

export interface BrowserHost {
  bind(events: BrowserHostEvents): void
  /** profile은 내 페이지에만 있다. 없으면 기본 프로필이다. doc이면 워크트리의 파일을 밖과 끊어 보인다. */
  open(p: {
    pageId: string
    spaceId: string
    owner: BrowserOwner
    url: string
    profile?: string
    doc?: true
    /** localhost를 이 기기에서 연다. */
    via?: string
  }): void
  navigate(pageId: string, url: string): void
  back(pageId: string): void
  reload(pageId: string): void
  act(pageId: string, a: HostAct): void | Promise<BrowserFound | void>
  /** 사이트의 보기를 이 페이지에 적용한다. */
  display(pageId: string, d: SiteDisplay): void
  /** 사이트에 알리는 브라우저 정보가 바뀌었다. 열린 페이지는 다음에 읽을 때부터 쓴다. */
  identify(): void
  /** 사이트 아이콘을 내 브라우저의 통신으로 받는다. 그림이 아니면 undefined. */
  icon(url: string, at?: { profile?: string; via?: string }): Promise<{ type: string; data: Uint8Array } | undefined>
  /** 한 프로필의 쿠키와 사이트 데이터를 모두 지운다. */
  clearData(profile?: string): Promise<void>
  /** 쿠키를 프로필에 넣고 넣은 수를 준다. 같은 자리의 것은 덮는다. */
  addCookies(cookies: ImportedCookie[], profile?: string): Promise<number>
  /** 비밀번호를 프로필에 넣는다. 이 앱이 비밀번호를 저장하지 않으면 undefined다. */
  addPasswords(rows: PasswordRow[], profile?: string): Promise<PasswordMerge | undefined>
  /** 프로필과 저장한 로그인을 없앤다. 페이지를 모두 닫은 뒤 부른다. */
  dropProfile(profile: string): Promise<void>
  download(id: string, a: Exclude<BrowserDownloadAct, 'clear'>): void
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
  /** 공간을 조작하는 쪽을 바꾼다. 사용자면 krill 창에 놓을 수 있고, 에이전트나 원격이면 바로 창에서 뗀다. */
  control(spaceId: string, who: Operator): void
  /** 원격 화면에 맞춘 페이지 크기. 조작하는 쪽이 바뀌면 원래대로 돌아간다. */
  resize(spaceId: string, size: { width: number; height: number }): void
  /** 사용자가 조작하는 페이지의 경고 창을 사용자에게 묻는다. */
  message(pageId: string, d: { type: string; message: string }): Promise<boolean>
  /** 한 사이트의 쿠키와 localStorage만 다른 공간으로 복사하고 옮긴 수를 준다. */
  copyLogin(from: string, to: string, site: string): Promise<number>
  /** 열지 못한 로그인 파일을 지우고 새로 저장하기 시작한다. */
  resetLogin(): void
  /** 이 컴퓨터에서 여는 내 탭. 잠든 것도 들어 있다. 확장 프로그램이 탭의 목록으로 본다. */
  listed?(tabs: { id: string; profile: string; url: string; title: string }[]): void
  /** 공간의 로그인 저장소와 받은 파일을 지운다. 페이지를 모두 닫은 뒤 부른다. */
  dropSpace(spaceId: string): Promise<void>
}

export type BrowserOwner = 'user' | 'agent'
export type PagePatch = Partial<
  Pick<BrowserPage, 'url' | 'title' | 'loading' | 'canGoBack' | 'canGoForward' | 'icon'>
> & {
  /** null이면 오류를 지운다. */
  error?: BrowserPage['error'] | null
  trustable?: true
  /** 없앨 때는 null. */
  view?: BrowserPage['view'] | null
  prompt?: BrowserPage['prompt'] | null
  passkey?: BrowserPage['passkey'] | null
  devtools?: boolean
  audible?: boolean
  muted?: boolean
}

/** from은 줄을 남긴 파일과 줄 번호. */
export type PageConsole = { level: LogLevel; text: string; from?: string }

export interface BrowserHostEvents {
  state(pageId: string, patch: PagePatch): void
  /** 페이지가 새 창을 연다. 같은 공간의 새 페이지 id를 주거나, 거절하면 undefined. */
  popup(openerId: string, url: string, background: boolean): string | undefined
  /** 사용자가 누르지 않아 새 창을 막았다. */
  blocked(pageId: string, url: string): void
  /** 우클릭 메뉴에서 고른 링크나 찾을 말을 새 탭으로 연다. */
  openFrom(pageId: string, target: { url: string } | { search: string }, background: boolean): void
  /** 단축키로 확대를 바꾼다. */
  zoomBy(pageId: string, to: 'in' | 'out' | 'reset'): void
  /** 이 주소의 사이트에서 쓸 보기. */
  displayOf(url: string): SiteDisplay
  identity(): BrowserIdentity
  /** 내 탭에서 사용자가 전에 한 답. 물은 적이 없으면 undefined. */
  answered(origin: string, kind: string): boolean | undefined
  remember(origin: string, kinds: string[], allow: boolean): void
  downloads(list: BrowserDownload[]): void
  /** 미리보기 주소의 파일을 준다. */
  readDoc(req: { url: string; range?: string | undefined; signal: AbortSignal }): Promise<Response>
  /** 미리보기 탭이 문서를 새로 읽기 시작했다. 앞서 읽지 못한 것은 지운다. */
  docStarted(pageId: string): void
  /** 새 창의 페이지가 만들어져 CDP로 붙을 수 있다. */
  opened(pageId: string): void
  /** 오래 보지 않은 내 페이지를 메모리에서 내렸다. 다시 볼 때 open을 받으면 앞뒤 기록까지 되살린다. */
  napped(pageId: string): void
  /** 보지 않은 탭을 내릴 때까지의 시간. 0이면 내리지 않는다. */
  restHours(): number
  /** 이 탭을 연 탭이나 이 탭이 연 탭이 남아 있다. 내리면 둘 사이가 끊긴다. */
  linked(pageId: string): boolean
  /** 페이지가 스스로 닫혔다. */
  closed(pageId: string): void
  /** routed: localhost를 다른 기기에서 여는 페이지의 요청이다. */
  allows(url: string, routed?: boolean): boolean
  /** 이 기기로 가는 프록시. */
  route(hostId: string): Promise<RouteProxy>
  /** 에이전트 페이지가 권한을 요청한다. 사용자가 답하지 않으면 undefined. */
  permission(pageId: string, site: string, what: string[]): Promise<boolean | undefined>
  /** 내 페이지가 콘솔에 남긴 줄. */
  console(pageId: string, m: PageConsole): void
  /** 확장 프로그램이 여는 탭. 확장의 화면도 연다. 한도를 넘으면 던진다. */
  openTab(o: { profile: string; url: string; background: boolean }): string
  closeTab(pageId: string): void
  profileName(profile: string): string | undefined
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
const MAX_CLOSED = 30
const SEARCH_KEY = 'browser.search'
const ZOOM_KEY = 'browser.zoom'
const LOOK_KEY = 'browser.look'
const PERMISSION_KEY = 'browser.permissions'
const PREFS_KEY = 'browser.prefs'
const PROFILES_KEY = 'browser.profiles'
const MAX_PROFILES = 50
const ZOOMS = BROWSER_ZOOMS
/** 웹 주소이거나 페이지에 든 작은 그림만 아이콘으로 쓴다. */
const isIcon = (url: string) =>
  /^https?:/.test(url) ? url.length < 4096 : url.startsWith('data:image/') && url.length < 32_768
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
  private downloads: BrowserDownload[] = []
  /** 사용자가 닫은 탭의 주소. 마지막 것이 뒤다. */
  private readonly closed: SavedTab[] = []
  /** 탭마다 마지막으로 기록한 주소. 새로고침을 새 방문으로 세지 않는다. */
  private readonly visited = new Map<string, string>()
  /** 목록에서 지운 받은 파일. */
  private readonly cleared = new Set<string>()
  /** 호스트마다 고른 확대 비율. 기본값과 같은 것은 두지 않는다. */
  private readonly zooms: Map<string, number>
  /** 호스트마다 고른 색 구성과 너비 맞춤. */
  private readonly looks: Map<string, Omit<SiteDisplay, 'zoom'>>
  /** 출처마다 사용자가 한 답. */
  private readonly permissions: Map<string, Record<string, boolean>>

  constructor(
    private readonly opts: {
      store: { getSetting<T>(key: string, fallback: T): T; setSetting(key: string, value: unknown): void }
      /** 설정 화면의 '메모리 절약'. 없으면 내리지 않는다. */
      memoryPolicy?: () => { browserGuestWorktreeRetentionBudget: boolean; browserMemorySaverHours: number }
      host?: BrowserHost
      pitterPorts: () => number[]
      /** 워크트리의 파일을 읽는다. 없으면 미리보기를 열지 않는다. */
      readDoc?: DocRead
      /** 다른 기기의 localhost를 여는 길. remote가 거짓인 기기는 이 컴퓨터이거나 모르는 곳이다. */
      routes?: Pick<BrowserRoutes, 'remote' | 'at'>
    },
  ) {
    super()
    this.setMaxListeners(0)
    this.history = new BrowserHistory(opts.store)
    this.docs = new BrowserDocs(opts.readDoc ?? (async () => 'missing'))
    this.zooms = new Map(
      Object.entries(opts.store.getSetting<Record<string, number>>(ZOOM_KEY, {})).filter(([, z]) => ZOOMS.includes(z)),
    )
    this.looks = new Map(Object.entries(opts.store.getSetting<Record<string, Omit<SiteDisplay, 'zoom'>>>(LOOK_KEY, {})))
    this.permissions = new Map(
      Object.entries(opts.store.getSetting<Record<string, Record<string, boolean>>>(PERMISSION_KEY, {})),
    )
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
      opened: (id) => void this.emit('agentOpened', id),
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
            downloads: this.downloads.filter((d) => !this.cleared.has(d.id)),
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

  get search(): BrowserSearch {
    const saved = this.opts.store.getSetting<BrowserSearch>(SEARCH_KEY, 'google')
    return BROWSER_SEARCHES.includes(saved) ? saved : 'google'
  }

  set search(engine: BrowserSearch) {
    this.opts.store.setSetting(SEARCH_KEY, engine)
    this.refresh()
  }

  get prefs(): BrowserPrefs {
    const saved = this.opts.store.getSetting<Partial<BrowserPrefs>>(PREFS_KEY, {})
    const known = (id: unknown): id is string => id === DEFAULT_PROFILE || this.profiles.some((p) => p.id === id)
    return {
      home: saved.home ?? '',
      zoom: ZOOMS.includes(saved.zoom ?? 0) ? saved.zoom! : 100,
      profile: known(saved.profile) ? saved.profile : DEFAULT_PROFILE,
      scope: BROWSER_PROFILE_SCOPES.includes(saved.scope!) ? saved.scope! : BROWSER_PREFS.scope,
      projects: Object.fromEntries(Object.entries(saved.projects ?? {}).filter(([, id]) => known(id))),
      identity: BROWSER_IDENTITIES.includes(saved.identity!) ? saved.identity! : BROWSER_PREFS.identity,
    }
  }

  get profiles(): BrowserProfile[] {
    return this.opts.store.getSetting<BrowserProfile[]>(PROFILES_KEY, [])
  }

  private set profiles(all: BrowserProfile[]) {
    this.opts.store.setSetting(PROFILES_KEY, all)
  }

  createProfile(name: string, owner?: string): BrowserProfile {
    const all = this.profiles
    if (all.length >= MAX_PROFILES)
      throw new BrowserError('limit_reached', `프로필은 ${MAX_PROFILES}개까지 만들 수 있다.`)
    const made = { id: randomBytes(6).toString('hex'), name, ...(owner ? { owner } : {}) }
    this.profiles = [...all, made]
    this.refresh()
    return made
  }

  renameProfile(id: string, name: string): void {
    this.knownProfile(id)
    this.profiles = this.profiles.map((p) => (p.id === id ? { ...p, name } : p))
    this.refresh()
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
    const { id, title, view, muted } = page
    if (!page.sleeping) this.host().close(id)
    const next: BrowserPage = {
      id,
      url,
      title: url === page.url ? title : '',
      loading: false,
      canGoBack: false,
      ...(view ? { view } : {}),
      ...(muted ? { muted } : {}),
      ...at,
    }
    this.me.pages.set(id, this.displayed(next))
    this.wake(this.me, this.me.pages.get(id)!)
  }

  /** 새로 여는 주소의 localhost를 열 기기. 이 컴퓨터면 비운다. */
  private viaOf(url: string, host: string | undefined): { via?: string } {
    const there = host && isLoopbackHost(URL.parse(url)?.hostname ?? '') && this.opts.routes?.remote(host)
    return there ? { via: host } : {}
  }

  private knownProfile(id: string): void {
    if (!this.profiles.some((p) => p.id === id)) throw new BrowserError('bad_request', `없는 프로필이다: ${id}`)
  }

  /** 페이지에 적을 프로필. 기본이거나 없어진 것이면 비운다. */
  private inProfile(id: string | undefined): { profile?: string } {
    return id && this.profiles.some((p) => p.id === id) ? { profile: id } : {}
  }

  /** 새 탭의 프로필: 프로젝트에 고른 것, 자리마다 따로 두는 것, 새 탭에 고른 것 순서다. */
  private profileFor(at: BrowserPlace): string {
    const { projects, scope, profile } = this.prefs
    const picked = at.project && projects[at.project.id]
    if (picked) return picked
    const place = scope === 'shared' ? undefined : (at[scope] ?? at.worktree)
    if (!place) return profile
    const key = `${scope}:${place.id}`
    return (this.profiles.find((p) => p.owner === key) ?? this.createProfile(place.name || place.id, key)).id
  }

  setPrefs(p: BrowserPrefsPatch): void {
    const old = this.prefs
    const home = p.home?.trim()
    const { project, ...rest } = p
    for (const id of [p.profile, project?.profile]) if (id && id !== DEFAULT_PROFILE) this.knownProfile(id)
    const projects = { ...old.projects }
    if (project?.profile) projects[project.id] = project.profile
    else if (project) delete projects[project.id]
    const next = { ...old, ...rest, projects, ...(home === undefined ? {} : { home: home && this.address(home) }) }
    this.opts.store.setSetting(PREFS_KEY, next)
    if (next.identity !== old.identity) this.host().identify()
    if (next.zoom !== old.zoom) {
      // 기본값과 같아진 사이트는 이제 기본값을 따른다.
      for (const [host, z] of this.zooms) if (z === next.zoom) this.zooms.delete(host)
      this.opts.store.setSetting(ZOOM_KEY, Object.fromEntries(this.zooms))
    }
    this.show()
  }

  /** 사이트마다 답한 권한. */
  sitePermissions(): BrowserSitePermissions[] {
    return [...this.permissions].map(([origin, answers]) => ({ origin, answers: { ...answers } }))
  }

  permit({ origin, kind, allow }: BrowserPermissionSet): void {
    const known = (BROWSER_PERMISSIONS as readonly string[]).includes(kind) || /^app:[a-z][a-z0-9+.-]*$/.test(kind)
    if (!known || !/^https?:/.test(origin) || URL.parse(origin)?.origin !== origin)
      throw new BrowserError('bad_request', '모르는 권한이다.')
    this.setPermission(origin, [kind], allow)
  }

  private setPermission(origin: string, kinds: string[], allow: boolean | null): void {
    const next = { ...this.permissions.get(origin) }
    for (const k of kinds)
      if (allow === null) delete next[k]
      else next[k] = allow
    if (Object.keys(next).length) this.permissions.set(origin, next)
    else this.permissions.delete(origin)
    this.opts.store.setSetting(PERMISSION_KEY, Object.fromEntries(this.permissions))
  }

  /** 열린 탭이나 방문 기록에 있는 아이콘만 받는다. */
  async icon(url: string): Promise<{ type: string; data: Uint8Array } | undefined> {
    if (!/^https?:/.test(url)) return undefined
    const page = [...this.me.pages.values()].find((p) => p.icon === url)
    if (page?.via) return this.host().icon(url, { ...this.inProfile(page.profile), via: page.via })
    return page || this.history.hasIcon(url) ? this.host().icon(url) : undefined
  }

  /** Pitter 자신의 포트에는 묻지 않는다. */
  mayProbe(port: number): boolean {
    return !this.opts.pitterPorts().includes(port)
  }

  clearData(profile?: string): Promise<void> {
    if (profile) this.knownProfile(profile)
    return this.host().clearData(profile)
  }

  addCookies(cookies: ImportedCookie[], profile: string): Promise<number> {
    if (profile === DEFAULT_PROFILE) return this.host().addCookies(cookies)
    this.knownProfile(profile)
    return this.host().addCookies(cookies, profile)
  }

  addPasswords(rows: PasswordRow[], profile: string): Promise<PasswordMerge | undefined> {
    if (profile === DEFAULT_PROFILE) return this.host().addPasswords(rows)
    this.knownProfile(profile)
    return this.host().addPasswords(rows, profile)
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
    if (a.do === 'popup') {
      const { blocked, ...rest } = page
      if (!blocked) return
      space.pages.set(pageId, rest)
      this.changed(space)
      if (a.open) this.openFrom(pageId, { url: blocked }, false)
      return
    }
    if (a.do === 'docAllow') {
      const { problem, ...doc } = page.doc ?? {}
      // 화면에서 본 것과 다르면 허락하지 않는다.
      if (problem?.why !== 'denied' || problem.path !== a.path) return
      this.docs.allow(page.url, a.path)
      space.pages.set(pageId, { ...page, doc: doc as NonNullable<BrowserPage['doc']> })
      this.changed(space)
      return this.host().reload(pageId)
    }
    if (a.do === 'via') {
      if (space !== this.me || page.doc || page.via === (a.host ?? undefined)) return
      const at = { ...this.inProfile(page.profile), ...(a.host ? this.viaOf(page.url, a.host) : {}) }
      if (a.host && !at.via) throw new BrowserError('bad_request', '그 기기에서 열 수 없는 주소다.')
      this.address(page.url, !!at.via)
      return this.restart(page, at)
    }
    if (page.sleeping) return
    if (a.do === 'zoom') return this.zoom(pageId, a.to)
    if (a.do === 'scheme') return this.look(page, { scheme: a.to ?? undefined })
    if (a.do === 'fit') return this.look(page, { fit: a.on || undefined })
    return this.host().act(pageId, a)
  }

  download(id: string, a: BrowserDownloadAct): void {
    const d = this.downloads.find((x) => x.id === id && !this.cleared.has(id))
    if (!d) throw new BrowserError('request_gone', `목록에 없는 파일이다: ${id}`)
    if (a !== 'clear') return this.host().download(id, a)
    if (d.state === 'active') throw new BrowserError('busy', '아직 받는 중이다.')
    this.cleared.add(id)
    this.refresh()
  }

  private zoomOf(url: string): number {
    return this.zooms.get(siteOf(url)) ?? this.prefs.zoom
  }

  private displayOf(url: string): SiteDisplay {
    return { zoom: this.zoomOf(url), ...this.looks.get(siteOf(url)) }
  }

  /** 사이트의 색 구성이나 너비 맞춤을 바꾼다. */
  private look(page: BrowserPage, p: { scheme?: 'light' | 'dark' | undefined; fit?: true | undefined }): void {
    const host = siteOf(page.url)
    if (!host || !this.me.pages.has(page.id)) return
    const { scheme, fit } = { ...this.looks.get(host), ...p }
    if (scheme || fit) this.looks.set(host, { ...(scheme ? { scheme } : {}), ...(fit ? { fit } : {}) })
    else this.looks.delete(host)
    this.opts.store.setSetting(LOOK_KEY, Object.fromEntries(this.looks))
    this.show(host)
  }

  /** 바뀐 보기를 열린 탭에 적용한다. host가 없으면 모든 탭이다. */
  private show(host?: string): void {
    for (const [id, p] of this.me.pages) {
      this.me.pages.set(id, this.displayed(p))
      if (!p.sleeping && (!host || siteOf(p.url) === host)) this.host().display(id, this.displayOf(p.url))
    }
    this.changed(this.me)
  }

  private zoom(pageId: string, to: 'in' | 'out' | 'reset'): void {
    const page = this.me.pages.get(pageId)
    const host = siteOf(page?.url ?? '')
    if (!page || !host) return
    const at = ZOOMS.indexOf(this.zoomOf(page.url)) + (to === 'in' ? 1 : -1)
    const base = this.prefs.zoom
    const percent = to === 'reset' ? base : ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, at))]!
    if (percent === base) this.zooms.delete(host)
    else this.zooms.set(host, percent)
    this.opts.store.setSetting(ZOOM_KEY, Object.fromEntries(this.zooms))
    this.show(host)
  }

  /** 주소에 맞는 보기를 담은 페이지. */
  private displayed(from: BrowserPage): BrowserPage {
    const { zoom: _, scheme: _s, fit: _f, ...page } = from
    const { zoom, ...look } = this.displayOf(page.url)
    return { ...page, ...look, ...(zoom === 100 ? {} : { zoom }) }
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
    const text = typed ? parseTyped(address, this.search) : address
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

  /** 에이전트 페이지가 기다리는 패스키 요청을 취소한다. 기다리는 것이 없으면 false. */
  cancelPasskey(spaceId: string, pageId: string): boolean {
    const id = this.agentSpace(spaceId).pages.get(pageId)?.passkey?.id
    if (id) void this.host().act(pageId, { do: 'passkey', id, to: 'cancel' })
    return !!id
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
    this.closing = true
    this.history.flush()
    for (const [id, page] of this.me.pages) if (!page.sleeping) this.opts.host.close(id)
    await Promise.all([...this.spaces.keys()].filter((id) => id !== 'me').map((id) => this.closeSpace(id)))
  }

  private host(): BrowserHost {
    if (!this.opts.host) throw new BrowserError('browser_unavailable', '이 환경에서는 브라우저를 쓸 수 없다.')
    return this.opts.host
  }

  /** 열 주소와 그 localhost를 열 기기. 서버가 `0.0.0.0`으로 알린 주소는 그 기기의 localhost다. */
  private routed(address: string, host: string | undefined): { url: string; via?: string } {
    const parsed = parseAddress(address)
    const at = URL.parse(parsed)
    const any = at?.hostname === '0.0.0.0' || at?.hostname === '[::]'
    if (any) at.hostname = 'localhost'
    const local = any ? at.href : parsed
    const { via } = this.viaOf(local, host)
    return via ? { url: this.address(local, true), via } : { url: this.address(parsed) }
  }

  private address(text: string, routed = false): string {
    const url = parseAddress(text)
    if (!isAllowedRequest(url, this.opts.pitterPorts(), routed))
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

  private openIn(space: Space, address: string, from: Partial<BrowserPage> = {}): BrowserPage {
    const host = this.host()
    const url = this.address(address, !!from.via)
    this.checkLimit(space)
    const page = this.add(space, { ...from, url, loading: true })
    host.open(opening(space, page))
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
    this.host().open(opening(space, { ...page, url }))
    // 새로 띄운 페이지에는 사용자가 고른 것이 없다.
    if (page.view) void this.host().act(page.id, { do: 'view', id: page.view })
    if (page.muted) void this.host().act(page.id, { do: 'mute', on: true })
    this.changed(space)
  }

  private remove(space: Space, pageId: string): void {
    this.docs.close(space.pages.get(pageId)?.url ?? '')
    this.visited.delete(pageId)
    if (space.pages.delete(pageId)) this.changed(space)
  }

  private onState(
    pageId: string,
    { error, trustable, view, prompt, passkey, devtools, audible, muted, icon, ...patch }: PagePatch,
  ): void {
    const space = this.spaceOf(pageId)
    const page = space?.pages.get(pageId)
    if (!space || !page) return
    const next: BrowserPage = { ...page, ...patch }
    if (page.doc) {
      const path = (patch.url && readDocUrl(patch.url)?.path) || page.doc.path
      next.doc = { ...page.doc, path }
      // 제목이 없는 그림이나 PDF는 주소가 제목으로 온다.
      if (!next.title || next.title.startsWith(`${DOC_SCHEME}:`)) next.title = path.split('/').at(-1)!
    }
    if (error) next.error = error
    else if (error === null) {
      delete next.error
      delete next.trustable
      delete next.blocked
    }
    if (trustable) next.trustable = true
    if (view) next.view = view
    else if (view === null) delete next.view
    if (prompt) next.prompt = prompt
    else if (prompt === null) delete next.prompt
    if (passkey) next.passkey = passkey
    else if (passkey === null) delete next.passkey
    if (devtools) next.devtools = true
    else if (devtools === false) delete next.devtools
    if (audible) next.audible = true
    else if (audible === false) delete next.audible
    if (muted) next.muted = true
    else if (muted === false) delete next.muted
    // 다른 사이트로 옮기면 앞 사이트의 아이콘을 보이지 않는다.
    if (patch.url && URL.parse(patch.url)?.host !== URL.parse(page.url)?.host) delete next.icon
    if (icon && isIcon(icon)) next.icon = icon
    if (space === this.me) {
      // 연 뒤의 주소만 남긴다. 주소 줄에 적은 주소는 아직 읽는 중이라 열리지 않을 수 있다.
      if (patch.loading === false && !next.error && this.visited.get(pageId) !== next.url) {
        this.visited.set(pageId, next.url)
        this.history.visit(next.url, next.title)
      } else if (patch.title && !next.error && this.visited.get(pageId) === next.url)
        this.history.retitle(next.url, patch.title)
      // 다른 기기의 아이콘은 방문 기록에서 받을 수 없다.
      if (next.icon && !next.via && this.visited.get(pageId) === next.url) this.history.setIcon(next.url, next.icon)
    }
    space.pages.set(pageId, space === this.me ? this.displayed(next) : next)
    this.changed(space)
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
    const tabs = [...space.pages.values()]
      .filter((p) => p.doc || /^https?:/.test(p.url))
      .map((p) => (p.doc || p.profile || p.via ? savedOf(p) : p.url))
    const text = JSON.stringify(tabs)
    if (text !== this.saved) {
      this.saved = text
      this.opts.store.setSetting(TABS_KEY, tabs)
    }
    this.emit('pages', this.snapshot())
  }
}

/** 에이전트 페이지는 빈 채로 띄운 뒤 CDP로 옮긴다. */
const opening = (space: Space, { id, url, profile, doc, via }: BrowserPage) => ({
  pageId: id,
  spaceId: space.id,
  owner: space.owner,
  url: space.control === 'agent' ? 'about:blank' : url,
  ...(profile ? { profile } : {}),
  ...(doc ? { doc: true as const } : {}),
  ...(via ? { via } : {}),
})

type SavedTab = { url: string; profile?: string; via?: string; doc?: BrowserDocOpen }
/** 미리보기 주소의 이름은 앱을 끄면 쓸 수 없다. 파일만 적어 두고 다시 열 때 새로 만든다. */
const savedOf = ({ url, profile, doc, via }: BrowserPage): SavedTab =>
  doc
    ? { url: '', doc: { hostId: doc.hostId, worktreeId: doc.worktreeId, path: doc.path } }
    : { url, ...(profile ? { profile } : {}), ...(via ? { via } : {}) }
/** 사이트마다 기억하는 값의 이름. 미리보기는 모두 같은 곳으로 본다. */
const siteOf = (url: string) => (readDocUrl(url) ? 'preview' : (URL.parse(url)?.host ?? ''))
/** 기본 프로필의 탭은 주소만 적어 둔다. */
function savedTab(raw: unknown): SavedTab {
  const v = (typeof raw === 'object' && raw ? raw : { url: raw }) as {
    url?: unknown
    profile?: unknown
    doc?: unknown
    via?: unknown
  }
  const doc = BrowserDocOpen.safeParse(v.doc)
  if (doc.success) return { url: '', doc: doc.data }
  return {
    url: String(v.url),
    ...(typeof v.profile === 'string' ? { profile: v.profile } : {}),
    ...(typeof v.via === 'string' ? { via: v.via } : {}),
  }
}
