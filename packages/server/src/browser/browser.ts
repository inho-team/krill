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
 * The single source of truth for spaces and pages. Emits 'pages' on change.
 * The console of my pages is emitted as 'console'.
 * Opening my tab anew emits 'mineOpened' (for a new window, once it can be attached); creating the page of an existing tab anew emits 'mineWoken'.
 * For agent spaces, also reports new windows ('agentPopup', then 'agentOpened' once attachable) and pages that closed themselves ('agentClosed').
 */
export class BrowserService extends BrowserSettings {
  private readonly me: Space = { id: 'me', owner: 'user', control: 'user', name: '', seq: 0, pages: new Map() }
  private readonly spaces = new Map<string, Space>([['me', this.me]])
  private closing = false
  private readonly docs: BrowserDocs
  /** Turns an agent space into the shape shown on screen. Set by BrowserAgents. */
  views: () => BrowserSpaceView[] = () => []
  /** Answers an agent page's permission request. Set by BrowserAgents. */
  permission: BrowserHostEvents['permission'] = async () => undefined
  private login: BrowserLoginState | undefined
  /** Tab addresses last saved. Not rewritten when only a title changes. */
  private saved = ''
  readonly history: BrowserHistory
  /** Addresses of tabs the user closed. The latest is last. */
  private readonly closed: SavedTab[] = []
  /** Address last recorded per tab. Keeps a reload from counting as a new visit. */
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
        if (!opts.routes) throw new BrowserError('browser_unavailable', 'There is no way to reach other devices.')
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
        // Skip addresses that cannot be opened now (such as blocked ports).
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

  /** Closes the tabs that used the profile too. */
  async deleteProfile(id: string): Promise<void> {
    this.knownProfile(id)
    for (const p of this.me.pages.values()) if (p.profile === id) this.closePage(p.id)
    for (let i = this.closed.length; i--;) if (this.closed[i]!.profile === id) this.closed.splice(i, 1)
    this.profiles = this.profiles.filter((p) => p.id !== id)
    // Settings that pointed to the removed profile are filtered out on reading. They are not rewritten.
    this.opts.store.setSetting(PREFS_KEY, this.prefs)
    this.refresh()
    await this.host().dropProfile(id)
  }

  /** Opens the current address again in another profile. Typed text and the back and forward history are lost. */
  switchProfile(pageId: string, id: string): void {
    const page = this.mine(pageId)
    if (page.doc) throw new BrowserError('bad_request', 'A preview tab has no profile.')
    if (id !== DEFAULT_PROFILE) this.knownProfile(id)
    if ((page.profile ?? DEFAULT_PROFILE) === id) return
    this.restart(page, { ...(page.via ? { via: page.via } : {}), ...this.inProfile(id) })
  }

  /** Creates the page anew because its cookie store changed. What ties it to the previous page is left behind. */
  private restart(page: BrowserPage, at: { profile?: string; via?: string }, url = page.url): void {
    this.host().close(page.id)
    this.me.pages.set(page.id, this.displayed(moved(page, at, url)))
    this.wake(this.me, this.me.pages.get(page.id)!)
  }

  /** Fetches only icons that are in open tabs or the visit history. */
  async icon(url: string): Promise<{ type: string; data: Uint8Array } | undefined> {
    if (!/^https?:/.test(url)) return undefined
    const page = [...this.me.pages.values()].find((p) => p.icon === url)
    if (page) return this.host().icon(url, { ...this.inProfile(page.profile), ...(page.via ? { via: page.via } : {}) })
    return this.history.hasIcon(url) ? this.host().icon(url) : undefined
  }

  openMine(address: string, at: BrowserPlace = {}): BrowserPage {
    const { url, via } = this.routed(address, at.host)
    return this.openIn(this.me, url, { ...this.inProfile(this.profileFor(at)), ...(via ? { via } : {}) })
  }

  /** Previews a worktree file in a new tab. */
  openDoc(doc: BrowserDocOpen): BrowserPage {
    const host = this.host()
    this.checkLimit(this.me)
    const page = this.addDoc(doc, { loading: true })
    host.open(opening(this.me, page))
    return this.me.pages.get(page.id) ?? page
  }

  private addDoc({ hostId, worktreeId, path }: BrowserDocOpen, init: { loading: boolean; sleeping?: true }) {
    const doc = { hostId, worktreeId, path }
    // Of what could not be read, report only the first. Once one is resolved, ask about the next.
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

  /** Reopens the last closed tab. undefined if none. */
  reopen(): BrowserPage | undefined {
    const last = this.closed.at(-1)
    if (!last) return undefined
    const page = last.doc
      ? this.openDoc(last.doc)
      : this.openIn(this.me, last.url, { ...this.inProfile(last.profile), ...(last.via ? { via: last.via } : {}) })
    this.closed.pop()
    return page
  }

  /** Things to tell a page to do. Find gives the number found. */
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

  /** Opens a blocked new window or just clears the notice. */
  private answerPopup(space: Space, page: BrowserPage, open: boolean): void {
    const { blocked, ...rest } = page
    if (!blocked) return
    space.pages.set(page.id, rest)
    this.changed(space)
    if (open) this.openFrom(page.id, { url: blocked }, false)
  }

  private allowDoc(space: Space, page: BrowserPage, path: string): void {
    const { problem, ...doc } = page.doc ?? {}
    // Do not allow it if it differs from what was seen on the screen.
    if (problem?.why !== 'denied' || problem.path !== path) return
    this.docs.allow(page.url, path)
    space.pages.set(page.id, { ...page, doc: doc as NonNullable<BrowserPage['doc']> })
    this.changed(space)
    this.host().reload(page.id)
  }

  /** Opens the localhost being viewed on another device. Empty means this computer. */
  private moveTo(space: Space, page: BrowserPage, host: string | undefined): void {
    if (space !== this.me || page.doc || page.via === host) return
    const at = { ...this.inProfile(page.profile), ...(host ? this.viaOf(page.url, host) : {}) }
    if (host && !at.via) throw new BrowserError('bad_request', 'This address cannot be opened on that device.')
    this.address(page.url, !!at.via)
    this.restart(page, at)
  }

  /** Applies a changed view to open tabs. Without host, to all tabs. */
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
      // The limit was exceeded or the address is blocked. Refuse quietly, as with a new window.
    }
  }

  /** typed: text typed in the address bar, so search if it is not an address. host: the device of the worktree being viewed. */
  navigate(pageId: string, address: string, typed = false, host?: string): void {
    const { space, page } = this.operable(pageId)
    // When moving between localhosts, stay on the device being viewed. The user may have chosen this computer.
    const here = isLoopbackHost(URL.parse(page.url)?.hostname ?? '')
    const text = this.typed(address, typed)
    const { url, via } =
      // Reload. Another site it moved to for sign-in is also reopened in the session being viewed.
      text === page.url && page.via
        ? { url: this.address(text, true), via: page.via }
        : this.routed(text, space !== this.me ? undefined : here ? page.via : host)
    if (space === this.me && !page.doc && page.via !== via)
      return this.restart(page, { ...this.inProfile(page.profile), ...(via ? { via } : {}) }, url)
    // A preview is cut off from the outside. Web addresses open in a newly created page.
    if (page.doc) {
      this.host().close(pageId)
      this.docs.close(page.url)
      const { doc: _, sleeping: _s, error: _e, prompt: _p, ...rest } = page
      const at = via ? { via } : {}
      return this.wake(space, { ...rest, ...at, title: '', canGoBack: false, canGoForward: false }, url)
    }
    if (page.sleeping) return this.wake(space, page, url)
    // Show the new address and loading right away even for a slow page. When the move finishes, the host reports the actual address.
    this.onState(pageId, { url, loading: true, error: null })
    this.host().navigate(pageId, url)
  }

  back(pageId: string): void {
    this.operable(pageId)
    this.host().back(pageId)
  }

  /** Reload. Opens the tab if it is asleep. */
  reload(pageId: string): void {
    const { space, page } = this.operable(pageId)
    if (page.sleeping) return this.wake(space, page)
    this.host().reload(pageId)
  }

  /** Lends my tab to a phone or takes it back. Reopens it if it was idle. LentTabs knows who borrowed it. */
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
    // For a sleeping tab too, the host holds the back and forward history.
    this.opts.host?.close(pageId)
  }

  createSpace(name: string): { id: string } {
    this.host()
    const id = `sp_${randomBytes(12).toString('base64url')}`
    this.spaces.set(id, { id, owner: 'agent', control: 'agent', name, seq: 0, pages: new Map() })
    return { id }
  }

  /** Opens an agent page blank. Navigation is done over CDP (to learn the reason for failures). */
  openPage(spaceId: string, address: string): BrowserPage {
    return this.openIn(this.agentSpace(spaceId), address)
  }

  pagesOf(spaceId: string): BrowserPage[] {
    return [...this.agentSpace(spaceId).pages.values()]
  }

  closeAgentPage(spaceId: string, pageId: string): void {
    const space = this.agentSpace(spaceId)
    const page = space.pages.get(pageId)
    if (!page) throw new BrowserError('page_closed', `This page is closed or does not exist: ${pageId}`)
    this.remove(space, pageId)
    if (!page.sleeping) this.host().close(pageId)
  }

  /** Unloads the pages of an idle space and keeps only addresses and titles. */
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

  /** Opens unloaded pages again, blank. */
  wakePage(spaceId: string, pageId: string): void {
    const space = this.agentSpace(spaceId)
    checkAwake(space, this.spaces.values())
    this.wake(space, space.pages.get(pageId)!)
  }

  /** Changes who is in control. When the user takes over, idle pages are reopened. */
  setControl(spaceId: string, who: Operator): void {
    const space = this.agentSpace(spaceId)
    space.control = who === 'agent' ? 'agent' : 'user'
    this.host().control(spaceId, who)
    if (who !== 'agent') for (const p of space.pages.values()) if (p.sleeping) this.wake(space, p)
  }

  /** Cancels the passkey request an agent page is waiting on. false if none is waiting. */
  cancelPasskey(spaceId: string, pageId: string): boolean {
    const id = this.agentSpace(spaceId).pages.get(pageId)?.passkey?.id
    if (id) void this.host().act(pageId, { do: 'passkey', id, to: 'cancel' })
    return !!id
  }

  /** My tab. undefined if none. */
  myPage(pageId: string): BrowserPage | undefined {
    return this.me.pages.get(pageId)
  }

  /** Tells the screens again (when something outside the pages changed, such as run state). */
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

  /** When the app quits. Saved tab addresses are kept. */
  async close(): Promise<void> {
    if (!this.opts.host) return
    this.closing = true
    this.history.flush()
    for (const [id, page] of this.me.pages) if (!page.sleeping) this.opts.host.close(id)
    await Promise.all([...this.spaces.keys()].filter((id) => id !== 'me').map((id) => this.closeSpace(id)))
  }

  private agentSpace(id: string): Space {
    const space = this.spaces.get(id)
    if (space?.owner !== 'agent')
      throw new BrowserError('space_closed', `This space is closed or does not exist: ${id}`)
    return space
  }

  private mine(pageId: string): BrowserPage {
    const page = this.me.pages.get(pageId)
    if (!page) throw new BrowserError('page_closed', `This page is closed or does not exist: ${pageId}`)
    return page
  }

  /** Pages that can be moved from the screen: my tabs, and pages of spaces taken over. */
  private operable(pageId: string): { space: Space; page: BrowserPage } {
    for (const space of this.spaces.values()) {
      const page = space.control === 'user' ? space.pages.get(pageId) : undefined
      if (page) return { space, page }
    }
    throw new BrowserError('page_closed', `This page is closed or cannot be moved: ${pageId}`)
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
      throw new BrowserError('limit_reached', `Up to ${max} pages can be open in one space. Close ones you do not use.`)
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
    // On a newly created page, nothing chosen by the user remains.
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
    if (space === this.me) this.record(next, patch)
    space.pages.set(pageId, space === this.me ? this.displayed(next) : next)
    this.changed(space)
  }

  /** Records it in the visit history. */
  private record(next: BrowserPage, patch: PagePatch): void {
    const { id, url } = next
    // Record only addresses after they opened. An address typed in the bar is still loading and may not open.
    if (patch.loading === false && !next.error && this.visited.get(id) !== url) {
      this.visited.set(id, url)
      this.history.visit(url, next.title)
    } else if (patch.title && !next.error && this.visited.get(id) === url) this.history.retitle(url, patch.title)
    // Icons on other devices cannot be fetched from the visit history.
    if (next.icon && !next.via && this.visited.get(id) === url) this.history.setIcon(url, next.icon)
  }

  private onPopup(openerId: string, raw: string, background: boolean): string | undefined {
    const space = this.spaceOf(openerId)
    if (!space) return undefined
    try {
      // A blob is a document made by the opening page (receipts, PDFs). Its content belongs to that site, so open it as is.
      const { profile, via } = space.pages.get(openerId)!
      const url = /^blob:https?:/.test(raw) ? raw : this.address(raw || 'about:blank', !!via)
      this.checkLimit(space)
      const { id } = this.add(space, {
        url,
        loading: true,
        openerId,
        ...(profile ? { profile } : {}),
        // The same session as the page that opened it.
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
