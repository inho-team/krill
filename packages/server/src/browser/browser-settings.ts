import { randomBytes } from 'node:crypto'
import { EventEmitter } from 'node:events'
import type { Cdp, Mouse, Rect } from '@pitter/browser'
import {
  BROWSER_IDENTITIES,
  BROWSER_PERMISSIONS,
  BROWSER_PREFS,
  BROWSER_PROFILE_SCOPES,
  BROWSER_SEARCHES,
  BROWSER_ZOOMS,
  DEFAULT_PROFILE,
  isLoopbackHost,
  type BrowserPage,
  type BrowserPermissionSet,
  type BrowserPlace,
  type BrowserPrefs,
  type BrowserPrefsPatch,
  type BrowserProfile,
  type BrowserSearch,
  type BrowserSitePermissions,
  type PasswordMerge,
  type PasswordRow,
  type BrowserDownload,
  type BrowserDownloadAct,
} from '@pitter/protocol'
import type { DocRead } from './browser-docs.js'
import type { SiteDisplay, ImportedCookie, BrowserHost } from './browser-host.js'
import { siteOf } from './browser-page.js'
import type { BrowserRoutes } from './browser-route.js'
import { BrowserError, isAllowedRequest, parseAddress, parseTyped } from './browser-url.js'

const SEARCH_KEY = 'browser.search'
const ZOOM_KEY = 'browser.zoom'
const LOOK_KEY = 'browser.look'
const PERMISSION_KEY = 'browser.permissions'
export const PREFS_KEY = 'browser.prefs'
const PROFILES_KEY = 'browser.profiles'
const MAX_PROFILES = 50
const ZOOMS = BROWSER_ZOOMS

export type BrowserOptions = {
  store: { getSetting<T>(key: string, fallback: T): T; setSetting(key: string, value: unknown): void }
  /** 설정 화면의 '메모리 절약'. 없으면 내리지 않는다. */
  memoryPolicy?: () => { browserGuestWorktreeRetentionBudget: boolean; browserMemorySaverHours: number }
  host?: BrowserHost
  pitterPorts: () => number[]
  /** 워크트리의 파일을 읽는다. 없으면 미리보기를 열지 않는다. */
  readDoc?: DocRead
  /** 다른 기기의 localhost를 여는 길. remote가 거짓인 기기는 이 컴퓨터이거나 모르는 곳이다. */
  routes?: Pick<BrowserRoutes, 'remote' | 'at'>
}

/** 프로필, 사이트마다 기억하는 것, 받은 파일, 주소 규칙. 페이지를 띄우는 쪽에 그대로 넘기는 일도 여기 둔다. */
export abstract class BrowserSettings extends EventEmitter {
  /** 호스트마다 고른 확대 비율. 기본값과 같은 것은 두지 않는다. */
  protected readonly zooms: Map<string, number>

  /** 호스트마다 고른 색 구성과 너비 맞춤. */
  protected readonly looks: Map<string, Omit<SiteDisplay, 'zoom'>>

  /** 출처마다 사용자가 한 답. */
  protected readonly permissions: Map<string, Record<string, boolean>>

  protected downloads: BrowserDownload[] = []
  /** 목록에서 지운 받은 파일. */
  private readonly cleared = new Set<string>()

  constructor(protected readonly opts: BrowserOptions) {
    super()
    this.setMaxListeners(0)
    this.zooms = new Map(
      Object.entries(opts.store.getSetting<Record<string, number>>(ZOOM_KEY, {})).filter(([, z]) => ZOOMS.includes(z)),
    )
    this.looks = new Map(Object.entries(opts.store.getSetting<Record<string, Omit<SiteDisplay, 'zoom'>>>(LOOK_KEY, {})))
    this.permissions = new Map(
      Object.entries(opts.store.getSetting<Record<string, Record<string, boolean>>>(PERMISSION_KEY, {})),
    )
  }

  /** 화면에 다시 알린다. */
  abstract refresh(): void
  /** 바뀐 보기를 열린 탭에 적용한다. host가 없으면 모든 탭이다. */
  protected abstract show(host?: string): void
  /** 내 탭. 없으면 undefined. */
  abstract myPage(pageId: string): BrowserPage | undefined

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

  protected set profiles(all: BrowserProfile[]) {
    this.opts.store.setSetting(PROFILES_KEY, all)
  }

  createProfile(name: string, owner?: string): BrowserProfile {
    const all = this.profiles
    // 자리마다 저절로 생기는 것은 세지 않는다. 막으면 새 자리에서 탭을 열 수 없다.
    if (!owner && all.filter((p) => !p.owner).length >= MAX_PROFILES)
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

  /** 새로 여는 주소의 localhost를 열 기기. 이 컴퓨터면 비운다. */
  protected viaOf(url: string, host: string | undefined): { via?: string } {
    const there = host && isLoopbackHost(URL.parse(url)?.hostname ?? '') && this.opts.routes?.remote(host)
    return there ? { via: host } : {}
  }

  protected knownProfile(id: string): void {
    if (!this.profiles.some((p) => p.id === id)) throw new BrowserError('bad_request', `없는 프로필이다: ${id}`)
  }

  /** 페이지에 적을 프로필. 기본이거나 없어진 것이면 비운다. */
  protected inProfile(id: string | undefined): { profile?: string } {
    return id && this.profiles.some((p) => p.id === id) ? { profile: id } : {}
  }

  /** 새 탭의 프로필: 프로젝트에 고른 것, 자리마다 따로 두는 것, 새 탭에 고른 것 순서다. */
  protected profileFor(at: BrowserPlace): string {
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

  protected setPermission(origin: string, kinds: string[], allow: boolean | null): void {
    const next = { ...this.permissions.get(origin) }
    for (const k of kinds)
      if (allow === null) delete next[k]
      else next[k] = allow
    if (Object.keys(next).length) this.permissions.set(origin, next)
    else this.permissions.delete(origin)
    this.opts.store.setSetting(PERMISSION_KEY, Object.fromEntries(this.permissions))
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

  protected downloadList(): BrowserDownload[] {
    return this.downloads.filter((d) => !this.cleared.has(d.id))
  }

  download(id: string, a: BrowserDownloadAct): void {
    const d = this.downloads.find((x) => x.id === id && !this.cleared.has(id))
    if (!d) throw new BrowserError('request_gone', `목록에 없는 파일이다: ${id}`)
    if (a !== 'clear') return this.host().download(id, a)
    if (d.state === 'active') throw new BrowserError('busy', '아직 받는 중이다.')
    this.cleared.add(id)
    this.refresh()
  }

  protected zoomOf(url: string): number {
    return this.zooms.get(siteOf(url)) ?? this.prefs.zoom
  }

  protected displayOf(url: string): SiteDisplay {
    return { zoom: this.zoomOf(url), ...this.looks.get(siteOf(url)) }
  }

  /** 사이트의 색 구성이나 너비 맞춤을 바꾼다. */
  protected look(page: BrowserPage, p: { scheme?: 'light' | 'dark' | undefined; fit?: true | undefined }): void {
    const host = siteOf(page.url)
    if (!host || !this.myPage(page.id)) return
    const { scheme, fit } = { ...this.looks.get(host), ...p }
    if (scheme || fit) this.looks.set(host, { ...(scheme ? { scheme } : {}), ...(fit ? { fit } : {}) })
    else this.looks.delete(host)
    this.opts.store.setSetting(LOOK_KEY, Object.fromEntries(this.looks))
    this.show(host)
  }

  protected zoom(pageId: string, to: 'in' | 'out' | 'reset'): void {
    const page = this.myPage(pageId)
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
  protected displayed(from: BrowserPage): BrowserPage {
    const { zoom: _, scheme: _s, fit: _f, ...page } = from
    const { zoom, ...look } = this.displayOf(page.url)
    return { ...page, ...look, ...(zoom === 100 ? {} : { zoom }) }
  }

  /** 주소 줄에 적은 글이면 주소가 아닌 것은 검색한다. */
  typed(text: string, typed = true): string {
    return typed ? parseTyped(text, this.search) : text
  }

  resize(id: string, size: { width: number; height: number } | null): void {
    this.host().resize(id, size)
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

  holdMouse(pageId: string, keys?: boolean): Mouse & { done(): void } {
    return this.host().holdMouse(pageId, keys)
  }

  focus(pageId: string): void {
    this.host().focus(pageId)
  }

  shot(pageId: string, rect: Rect): Promise<string> {
    return this.host().shot(pageId, rect)
  }

  protected host(): BrowserHost {
    if (!this.opts.host) throw new BrowserError('browser_unavailable', '이 환경에서는 브라우저를 쓸 수 없다.')
    return this.opts.host
  }

  /** 열 주소와 그 localhost를 열 기기. 서버가 `0.0.0.0`으로 알린 주소는 그 기기의 localhost다. */
  protected routed(address: string, host: string | undefined): { url: string; via?: string } {
    const parsed = parseAddress(address)
    const at = URL.parse(parsed)
    const any = at?.hostname === '0.0.0.0' || at?.hostname === '[::]'
    if (any) at.hostname = 'localhost'
    const local = any ? at.href : parsed
    const { via } = this.viaOf(local, host)
    return via ? { url: this.address(local, true), via } : { url: this.address(parsed) }
  }

  protected address(text: string, routed = false): string {
    const url = parseAddress(text)
    if (!isAllowedRequest(url, this.opts.pitterPorts(), routed))
      throw new BrowserError('blocked_url', 'Pitter 자신의 포트는 열 수 없다.')
    return url
  }
}
