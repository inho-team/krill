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
  /** 'Memory saver' on the settings screen. Without it, nothing is unloaded. */
  memoryPolicy?: () => { browserGuestWorktreeRetentionBudget: boolean; browserMemorySaverHours: number }
  host?: BrowserHost
  pitterPorts: () => number[]
  /** Reads worktree files. Without it, previews do not open. */
  readDoc?: DocRead
  /** The way to open localhost on other devices. A device whose remote is false is this computer or an unknown place. */
  routes?: Pick<BrowserRoutes, 'remote' | 'at'>
}

/** Profiles, what is remembered per site, downloaded files, and address rules. Passing work straight to the side showing pages is here too. */
export abstract class BrowserSettings extends EventEmitter {
  /** Zoom chosen per host. Values equal to the default are not kept. */
  protected readonly zooms: Map<string, number>

  /** Color scheme and width fitting chosen per host. */
  protected readonly looks: Map<string, Omit<SiteDisplay, 'zoom'>>

  /** Answers the user gave per origin. */
  protected readonly permissions: Map<string, Record<string, boolean>>

  protected downloads: BrowserDownload[] = []
  /** Downloaded files removed from the list. */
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

  /** Tells the screens again. */
  abstract refresh(): void
  /** Applies a changed view to open tabs. Without host, to all tabs. */
  protected abstract show(host?: string): void
  /** My tab. undefined if none. */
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
    // Ones created automatically per place are not counted. If blocked, no tab could open in a new place.
    if (!owner && all.filter((p) => !p.owner).length >= MAX_PROFILES)
      throw new BrowserError('limit_reached', `You can create up to ${MAX_PROFILES} profiles.`)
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

  /** The device on which localhost opens for a newly opened address. Empty for this computer. */
  protected viaOf(url: string, host: string | undefined): { via?: string } {
    const there = host && isLoopbackHost(URL.parse(url)?.hostname ?? '') && this.opts.routes?.remote(host)
    return there ? { via: host } : {}
  }

  protected knownProfile(id: string): void {
    if (!this.profiles.some((p) => p.id === id)) throw new BrowserError('bad_request', `No such profile: ${id}`)
  }

  /** The profile to record on a page. Empty if it is the default or no longer exists. */
  protected inProfile(id: string | undefined): { profile?: string } {
    return id && this.profiles.some((p) => p.id === id) ? { profile: id } : {}
  }

  /** The profile of a new tab, in order: chosen for the project, separate per place, chosen for new tabs. */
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
      // Sites that became equal to the default now follow the default.
      for (const [host, z] of this.zooms) if (z === next.zoom) this.zooms.delete(host)
      this.opts.store.setSetting(ZOOM_KEY, Object.fromEntries(this.zooms))
    }
    this.show()
  }

  /** Permissions answered per site. */
  sitePermissions(): BrowserSitePermissions[] {
    return [...this.permissions].map(([origin, answers]) => ({ origin, answers: { ...answers } }))
  }

  permit({ origin, kind, allow }: BrowserPermissionSet): void {
    const known = (BROWSER_PERMISSIONS as readonly string[]).includes(kind) || /^app:[a-z][a-z0-9+.-]*$/.test(kind)
    if (!known || !/^https?:/.test(origin) || URL.parse(origin)?.origin !== origin)
      throw new BrowserError('bad_request', 'Unknown permission.')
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

  /** Pitter's own ports are not asked about. */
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
    if (!d) throw new BrowserError('request_gone', `This file is not in the list: ${id}`)
    if (a !== 'clear') return this.host().download(id, a)
    if (d.state === 'active') throw new BrowserError('busy', 'It is still downloading.')
    this.cleared.add(id)
    this.refresh()
  }

  protected zoomOf(url: string): number {
    return this.zooms.get(siteOf(url)) ?? this.prefs.zoom
  }

  protected displayOf(url: string): SiteDisplay {
    return { zoom: this.zoomOf(url), ...this.looks.get(siteOf(url)) }
  }

  /** Changes a site's color scheme or width fitting. */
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

  /** A page with the view that matches its address. */
  protected displayed(from: BrowserPage): BrowserPage {
    const { zoom: _, scheme: _s, fit: _f, ...page } = from
    const { zoom, ...look } = this.displayOf(page.url)
    return { ...page, ...look, ...(zoom === 100 ? {} : { zoom }) }
  }

  /** For text typed in the address bar, searches if it is not an address. */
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

  /** Checks an address written by an agent. */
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
    if (!this.opts.host)
      throw new BrowserError('browser_unavailable', 'The browser is not available in this environment.')
    return this.opts.host
  }

  /** The address to open and the device whose localhost it is. An address the server reported as `0.0.0.0` is that device's localhost. */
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
      throw new BrowserError('blocked_url', "Pitter's own port cannot be opened.")
    return url
  }
}
