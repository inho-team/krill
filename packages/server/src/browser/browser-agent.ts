import { randomBytes } from 'node:crypto'
import {
  ActionError,
  PageDriver,
  type ActionResult,
  type AttachOptions,
  type Cdp,
  type Operator,
  type PageInput,
  type Mouse,
  type Picked,
  type PickedAt,
} from '@pitter/browser'
import {
  parseTicketKey,
  type BrowserActivity,
  type BrowserAsk,
  type BrowserMark,
  type BrowserPage,
  type BrowserPageAction,
  type BrowserPickAt,
  type BrowserPickStep,
  type BrowserPrompt,
  type BrowserReceipt,
  type BrowserScreenInput,
  type BrowserSpaceView,
  type CliBrowserAct,
  type CliBrowserCreate,
  type CliBrowserResult,
  type CliBrowserSpace,
  type CliBrowserWait,
  type DesignSize,
  type Measured,
} from '@pitter/protocol'
import { parseSite, siteOf } from './browser-site.js'
import { BrowserError } from './browser-url.js'
import type { BrowserService } from './browser.js'

export type Driver = {
  run(action: BrowserPageAction, signal: AbortSignal): Promise<ActionResult>
  /** Measures the current screen. */
  measure(size: DesignSize, focus: boolean, signal: AbortSignal): Promise<Measured>
  /** Changes who is in control. */
  control(who: Operator): Promise<void>
  /** Input from a remote screen. */
  input(m: PageInput): void
  /** Lets the user pick one element. */
  pickOne(signal: AbortSignal, mouse?: Mouse): Promise<Picked | undefined>
  stepOne(step: BrowserPickStep): Promise<Picked | undefined>
  mark(marks: BrowserMark[]): Promise<void>
  /** The element at the pressed spot on a remote screen, and the elements outside or inside it. */
  pickAt(at: BrowserPickAt): Promise<PickedAt | undefined>
  stepAt(step: BrowserPickStep): Promise<PickedAt | undefined>
  dispose(): void
  /** A dialog waiting for an answer. */
  readonly waitingDialog?: { type: string; message: string } | undefined
}
export type Run = { id: string; spaceId: string; end(): void }

type Meta = { id: string; name: string; ticket?: string; me?: string }
/** A space where the user answered but no command is listening. handoff: finished controlling and gave it back, answer: answered a request. */
export type Resumed = Meta & { why: 'handoff' | 'answer' }
type Space = Meta & {
  /** sized: the space or pages whose size this run changed. */
  run?: { id: string; stop: AbortController; sized?: string }
  /** Number of unfinished actions and the time of the last work. Used to tell which spaces are idle. */
  busy: number
  used: number
  /** New windows opened in this space so far. Included in the action result, then cleared. */
  popups: { opener: string; page: string }[]
  log: BrowserActivity[]
  state: 'agent' | 'waiting' | 'user'
  ask?: Ask
  /** The user's answer. Cleared once the agent has heard it. */
  answer?: CliBrowserWait['answer']
  denied?: BrowserAsk
  /** A space the agent left to the user when finishing. */
  kept?: true
  /** Who the pages are fitted for. When giving back, this changes before state. */
  operator: Operator
  /** Taken over from a remote screen. */
  remote?: true
  /** A request that was allowed and whose sign-in is being copied. */
  copying?: Ask
  /** Commands waiting for the state to change. */
  waiters: Set<() => void>
}
/** answer: gives the answer to the page that asked for permission. undefined if it ends without one. */
type Ask = BrowserAsk & { answer?: (allow: boolean | undefined) => void }
type Request<T = BrowserAsk> = T extends BrowserAsk ? Omit<T, 'id'> : never

/** Asks the remote screen for files and gives the paths where the chosen files were placed on this computer. */
export type AskFile = (pageId: string, f: { multiple?: boolean }) => Promise<string[] | undefined>
export type Answer = Extract<BrowserScreenInput, { type: 'answer' }>['value']
/** Picks only answers meant for dropdowns and dates. */
export const pickedOf = (v: Answer | undefined) =>
  typeof v === 'boolean' || (Array.isArray(v) && typeof v[0] === 'string')
    ? undefined
    : (v as string | number[] | undefined)
export type Prompt<T = BrowserPrompt> = T extends BrowserPrompt ? Omit<T, 'id'> : never

const SPACES_KEY = 'browser.spaces'
const IDLE_MS = 30 * 60_000
const SWEEP_MS = 60_000
const LOG_MAX = 500
/** Limit for waiting on a page that does not respond. */
const CONTROL_MS = 3000
/** How long to wait for the agent to listen with wait or act. Beyond it, the session is told. */
const RESUME_MS = 5000
/** What to write in the result when an unloaded page was opened again. */
const REOPENED =
  'The page was unloaded while idle and has been opened again. What was being typed is gone and the element numbers changed. Read it again with snapshot.'

const PASSKEY = (from: string) =>
  `${from} is waiting for a passkey or security key. You cannot do this for the user. Ask the user with handoff, or cancel with dismissDialog().`

/** Runs and actions in agent spaces. Who may do what, and when, is decided only here. */
export class BrowserAgents {
  private readonly spaces = new Map<string, Space>()
  private readonly interrupted = new Map<string, Meta>()
  private readonly drivers = new Map<string, Promise<Driver>>()
  private readonly timer: NodeJS.Timeout
  private readonly attach: (cdp: Cdp, opts: AttachOptions) => Promise<Driver>
  private readonly now: () => number
  /** Asks the remote screen. undefined if it ends without an answer. Set by BrowserScreens. */
  prompt: (pageId: string, p: Prompt) => Promise<Answer | undefined> = async () => undefined
  /** Briefly notifies the remote screen. */
  file: AskFile = async () => undefined
  /** Tells watching screens the spot about to be used. undefined if no screen is watching. Set by BrowserScreens. */
  aim: (pageId: string, p: { x: number; y: number; press: boolean }) => Promise<void> | undefined = () => undefined

  constructor(
    private readonly opts: {
      browser: BrowserService
      store: { getSetting<T>(key: string, fallback: T): T; setSetting(key: string, value: unknown): void }
      attach?: (cdp: Cdp, opts: AttachOptions) => Promise<Driver>
      now?: () => number
      /** Member name shown on the space. */
      who?: (s: { me?: string; ticket?: string }) => string | undefined
      /** The session that created the space. */
      session?: (me: string | undefined) => BrowserSpaceView['session']
      /** Nobody listened to the user's answer. */
      resumed?: (s: Resumed) => void
    },
  ) {
    this.attach = opts.attach ?? ((cdp, o) => PageDriver.attach(cdp, o))
    this.now = opts.now ?? Date.now
    opts.browser.views = () => this.views()
    opts.browser.permission = (pageId, site, what) => this.permission(pageId, site, what)
    opts.browser.on('agentClosed', (pageId: string) => this.drop(pageId))
    opts.browser.on('agentPopup', (opener: string, page: string) => {
      this.spaceOf(page)?.popups.push({ opener, page })
    })
    // Attach right away so dialogs opened by a new window are not missed, and printing is blocked from the start.
    opts.browser.on('agentOpened', (page: string) => void this.driver(page).catch(() => {}))
    const saved = opts.store.getSetting<unknown>(SPACES_KEY, [])
    for (const m of Array.isArray(saved) ? (saved as Meta[]) : [])
      if (typeof m?.id === 'string' && typeof m.name === 'string') this.interrupted.set(m.id, m)
    if (this.interrupted.size) this.save()
    this.timer = setInterval(() => this.sweep(), SWEEP_MS)
    this.timer.unref()
  }

  create({ name, ticket, me, login }: CliBrowserCreate): CliBrowserSpace {
    const site = login === undefined ? undefined : parseSite(login)
    const { id } = this.opts.browser.createSpace(name)
    this.spaces.set(id, {
      id,
      name,
      ...(ticket ? { ticket } : {}),
      ...(me ? { me } : {}),
      busy: 0,
      used: this.now(),
      popups: [],
      log: [],
      state: 'agent',
      operator: 'agent',
      waiters: new Set(),
    })
    this.save()
    if (site) this.request(this.get(id), { kind: 'login', site })
    else this.opts.browser.refresh()
    return this.space(id)
  }

  /** Spaces of the same ticket or the same session. If neither is known, shows none. */
  list({ ticket, me }: { ticket?: string | undefined; me?: string | undefined }): CliBrowserSpace[] {
    // Compare by number so spaces saved when keys were KRL-, and old commands, find the same ticket.
    const number = ticket ? parseTicketKey(ticket) : undefined
    const mine = (s: Meta) =>
      ticket ? number !== undefined && !!s.ticket && parseTicketKey(s.ticket) === number : !!me && s.me === me
    return [
      ...[...this.spaces.values()].filter((s) => !s.kept && mine(s)).map((s) => this.space(s.id)),
      ...[...this.interrupted.values()].filter(mine).map((s) => this.ended(s)),
    ]
  }

  space(id: string): CliBrowserSpace {
    const s = this.get(id)
    return {
      ...common(s),
      state: s.state,
      running: !!s.run,
      pages: this.opts.browser.pagesOf(id).map((p) => ({
        page: short(p.id),
        // Addresses and titles during sign-in may contain the user's information.
        url: s.state === 'agent' ? p.url : '',
        title: s.state === 'agent' ? p.title : '',
        ...(p.openerId ? { opener: short(p.openerId) } : {}),
        ...(p.sleeping ? { sleeping: true } : {}),
      })),
    }
  }

  history(id: string): BrowserActivity[] {
    return [...this.get(id).log]
  }

  /** Starts one script. After end is called, remaining actions do not go in. */
  start(id: string): Run {
    const s = this.mine(id)
    if (s.run)
      throw new BrowserError(
        'busy',
        'Another script is running in this space. Try again after it ends, or create a new space.',
      )
    const run: NonNullable<Space['run']> = {
      id: `run_${randomBytes(12).toString('base64url')}`,
      stop: new AbortController(),
    }
    s.run = run
    s.popups = []
    s.used = this.now()
    this.opts.browser.refresh()
    return {
      id: run.id,
      spaceId: id,
      end: () => {
        run.stop.abort()
        if (s.run !== run) return
        delete s.run
        s.used = this.now()
        // If the user took over, the size already fits that side.
        if (run.sized && this.spaces.get(id) === s && s.operator === 'agent') this.opts.browser.resize(run.sized, null)
        this.opts.browser.refresh()
      },
    }
  }

  async act(runId: string, input: CliBrowserAct): Promise<CliBrowserResult> {
    const { s, signal } = this.running(runId)
    s.busy++
    try {
      const done = await this.perform(s, input, signal)
      const popups = s.popups.splice(0).map((p) => short(p.page))
      const receipt: BrowserReceipt = { ...done.receipt, ...(popups.length ? { popups } : {}) }
      return { ...(done.page ? { page: done.page } : {}), receipt, space: this.space(s.id) }
    } finally {
      s.busy--
      s.used = this.now()
    }
  }

  /** Measures a page of a space in a run. Called only by the UI check, not by scripts. */
  async measure(runId: string, name: string, size: DesignSize, focus: boolean): Promise<Measured> {
    const { s, signal } = this.running(runId)
    s.busy++
    try {
      const driver = await this.driver(this.page(s, name).id)
      signal.throwIfAborted()
      return await driver.measure(size, focus, signal)
    } finally {
      s.busy--
      s.used = this.now()
    }
  }

  /** Changes the size of a space in a run, or of one page in it. It goes back when the run ends. */
  setSize(runId: string, size: DesignSize, page?: string): void {
    const { s } = this.running(runId)
    const id = page === undefined ? s.id : this.page(s, page).id
    s.run!.sized = id
    this.opts.browser.resize(id, size)
  }

  private running(runId: string): { s: Space; signal: AbortSignal } {
    const s = [...this.spaces.values()].find((x) => x.run?.id === runId)
    if (!s) throw new BrowserError('run_ended', 'This run has already ended. Run the script again.')
    const { signal } = s.run!.stop
    // A run whose control changed hands does not continue even after control returns.
    signal.throwIfAborted()
    return { s, signal }
  }

  /**
   * The user takes over a space. The action in progress and the remaining ones stop right away.
   * remote: controlled from a screen that is not the Pitter window on the Mac. If already taken over, only changes where it is controlled from.
   */
  async take(id: string, remote = false): Promise<void> {
    const s = this.get(id)
    const who = remote ? 'remote' : 'user'
    if (s.state === 'user' && s.operator === who) return
    this.change(s, 'user')
    s.operator = who
    if (remote) s.remote = true
    else delete s.remote
    this.opts.browser.setControl(id, who)
    this.opts.browser.refresh()
    await this.control(s)
  }

  /** Keeps a late request from a phone from interfering with control on the Mac. */
  onlyRemote(id: string): void {
    if (this.spaces.get(id)?.state === 'user' && !this.remote(id))
      throw new BrowserError('elsewhere', `This space is being controlled from another screen: ${id}`)
  }

  /** The user gives it back. With saveSite, that site's sign-in is saved to my browser. */
  async giveBack(id: string, saveSite?: string): Promise<void> {
    const s = this.get(id)
    if (s.kept) throw new BrowserError('space_closed', 'The agent has already finished its work in this space.')
    if (s.state !== 'user') return
    const who = s.operator
    if (saveSite !== undefined) {
      if (!this.opts.browser.pagesOf(id).some((p) => siteOf(p.url) === saveSite))
        throw new BrowserError('bad_request', `That is not the site of a page open now: ${saveSite}`)
      await this.opts.browser.copyLogin(id, 'me', saveSite)
    }
    // If another screen took over while saving, that side is in control.
    if (this.spaces.get(id) !== s || s.operator !== who) return
    // Detach from the window first and restore the protection, then let the agent act.
    s.operator = 'agent'
    this.opts.browser.setControl(id, 'agent')
    await this.control(s)
    // If another screen took over again meanwhile, that side is in control.
    if (this.spaces.get(id) !== s || s.operator !== 'agent') return
    s.answer = { kind: 'handoff' }
    this.change(s, 'agent')
    this.opts.browser.refresh()
    this.tellLater(s, 'handoff')
  }

  /** Answer to an approval card. Accepted only if it is the same request that was seen on the screen. */
  async answer(id: string, askId: string, allow: boolean, remote = false): Promise<void> {
    const s = this.get(id)
    const { ask } = s
    const gone = () => new BrowserError('request_gone', 'This request has already ended or changed.')
    // If it was allowed and is being copied, it cannot be turned into a refusal.
    if (s.state !== 'waiting' || ask?.id !== askId || s.copying === ask) throw gone()
    if (allow && ask.kind === 'handoff') return this.take(id, remote)
    if (!allow) s.denied = ask
    else if (ask.kind === 'login') {
      s.copying = ask
      const n = await this.opts.browser.copyLogin('me', id, ask.site).finally(() => delete s.copying)
      if (s.ask !== ask) throw gone()
      s.answer = { kind: 'login', site: ask.site, empty: n === 0 }
    } else s.answer = { kind: ask.kind }
    ask.answer?.(allow)
    this.change(s, 'agent')
    this.opts.browser.refresh()
    this.tellLater(s, 'answer')
  }

  /** If the agent ended its turn without waiting, no command will hear the answer. Watches for a moment, then tells the session. */
  private tellLater(s: Space, why: Resumed['why']): void {
    const { resumed } = this.opts
    if (!resumed) return
    const heard = s.answer ?? s.denied
    const { used } = s
    setTimeout(() => {
      const same = this.spaces.get(s.id) === s && s.state === 'agent' && (s.answer ?? s.denied) === heard
      if (!same || s.run || s.used !== used) return
      const { id, name, ticket, me } = s
      resumed({ id, name, ...(ticket ? { ticket } : {}), ...(me ? { me } : {}), why })
    }, RESUME_MS).unref()
  }

  /** Whether it is being controlled from a remote screen. */
  remote(id: string): boolean {
    const s = this.spaces.get(id)
    return s?.state === 'user' && s.operator === 'remote'
  }

  /** Input from a remote screen. Dropped if the space is not being controlled remotely. */
  input(pageId: string, m: PageInput): void {
    const s = this.spaceOf(pageId)
    if (s && this.remote(s.id))
      void this.drivers.get(pageId)?.then(
        (d) => this.remote(s.id) && d.input(m),
        () => {},
      )
  }

  /** Pages where an element can be picked in the Pitter window on the Mac: my tabs, and pages of spaces taken over for control on the Mac. */
  pickable(pageId: string): BrowserPage | undefined {
    if (this.opts.browser.isMine(pageId)) {
      const page = this.opts.browser.myPage(pageId)
      return page?.remote ? undefined : page
    }
    const s = this.spaceOf(pageId)
    return s?.state === 'user' && s.operator === 'user' ? this.find(s, pageId) : undefined
  }

  async pickOne(pageId: string, signal: AbortSignal, mouse: Mouse): Promise<Picked | undefined> {
    const d = await this.driver(pageId)
    return this.pickable(pageId) ? d.pickOne(signal, mouse) : undefined
  }

  async stepOne(pageId: string, step: BrowserPickStep): Promise<Picked | undefined> {
    const d = await this.driver(pageId)
    return this.pickable(pageId) ? d.stepOne(step) : undefined
  }

  async mark(pageId: string, marks: BrowserMark[]): Promise<void> {
    const d = await this.driver(pageId)
    if (this.pickable(pageId)) await d.mark(marks)
  }

  remotePage(pageId: string): BrowserPage | undefined {
    const s = this.spaceOf(pageId)
    return s && this.remote(s.id) ? this.find(s, pageId) : undefined
  }

  /** The hand that works on a page of a remotely controlled space. */
  async remoteHand(pageId: string): Promise<Pick<Driver, 'pickAt' | 'stepAt'>> {
    const s = this.spaceOf(pageId)
    if (!s || !this.remote(s.id)) throw new BrowserError('page_closed', `This page is not being controlled: ${pageId}`)
    return this.driver(pageId)
  }

  /** Changes the page to the size of the remote screen. */
  resize(id: string, size: { width: number; height: number }): void {
    if (this.remote(id)) this.opts.browser.resize(id, size)
  }

  /** The agent hands over to the user. */
  handoff(id: string, reason: string): CliBrowserSpace {
    this.request(this.mine(id), { kind: 'handoff', reason })
    return this.space(id)
  }

  /** The agent asks for a site's sign-in. Nothing is copied before approval. */
  login(id: string, text: string): CliBrowserSpace {
    const site = parseSite(text)
    this.request(this.mine(id), { kind: 'login', site })
    return this.space(id)
  }

  /** Waits until the agent can act again. When time runs out, gives the current state. */
  async wait(id: string, ms: number, signal: AbortSignal): Promise<CliBrowserWait> {
    const until = Date.now() + ms
    for (;;) {
      const s = this.agents(id)
      if (s.state === 'agent') {
        this.tellDenied(s)
        const { answer } = s
        delete s.answer
        return { space: this.space(id), ...(answer ? { answer } : {}) }
      }
      const left = until - Date.now()
      if (left <= 0 || signal.aborted) return { space: this.space(id) }
      await new Promise<void>((done) => {
        const end = () => {
          clearTimeout(timer)
          s.waiters.delete(end)
          signal.removeEventListener('abort', end)
          done()
        }
        const timer = setTimeout(end, left)
        s.waiters.add(end)
        signal.addEventListener('abort', end)
      })
    }
  }

  /** The agent finishes and leaves the pages. The space becomes the user's. */
  async keep(id: string): Promise<void> {
    const s = this.agents(id)
    s.kept = true
    await this.take(id)
    this.opts.browser.refresh()
  }

  /** The agent finishes. It cannot while the user is in control. */
  async end(id: string): Promise<void> {
    if (this.interrupted.has(id)) return this.finish(id)
    const s = this.agents(id)
    if (s.state === 'user') throw blocked(s)
    await this.finish(id)
  }

  async finish(id: string): Promise<void> {
    if (this.interrupted.delete(id)) return this.opts.browser.refresh()
    const s = this.get(id)
    s.run?.stop.abort()
    s.ask?.answer?.(undefined)
    this.spaces.delete(id)
    this.save()
    this.wakeWaiters(s)
    for (const p of this.opts.browser.pagesOf(id)) this.drop(p.id)
    await this.opts.browser.closeSpace(id)
  }

  /** Unloads the pages of spaces that had no command for 30 minutes. */
  sweep(): void {
    for (const s of this.spaces.values()) {
      if (s.state !== 'agent' || s.busy > 0 || this.now() - s.used < IDLE_MS) continue
      const awake = this.opts.browser.pagesOf(s.id).filter((p) => !p.sleeping)
      if (!awake.length) continue
      for (const p of awake) this.drop(p.id)
      this.opts.browser.sleepSpace(s.id)
    }
  }

  /** When the app quits. Spaces that were open show as "interrupted" next time. */
  async close(): Promise<void> {
    clearInterval(this.timer)
    for (const s of this.spaces.values()) s.run?.stop.abort()
    for (const id of this.drivers.keys()) this.drop(id)
  }

  /** Changes the state and stops the current run. Unanswered requests end without an answer. */
  private change(s: Space, state: Space['state'], ask?: Ask): void {
    const old = s.ask
    delete s.ask
    s.state = state
    if (ask) s.ask = ask
    s.used = this.now()
    if (state === 'user') delete s.answer
    if (state !== 'agent') s.run?.stop.abort(blocked(s))
    old?.answer?.(undefined)
    this.wakeWaiters(s)
  }

  private wakeWaiters(s: Space): void {
    for (const done of s.waiters) done()
  }

  private request(s: Space, ask: Request, answer?: Ask['answer']): void {
    delete s.answer
    const id = `ask_${randomBytes(9).toString('base64url')}`
    this.change(s, 'waiting', { ...ask, id, ...(answer ? { answer } : {}) } as Ask)
    this.opts.browser.refresh()
  }

  /** If a page asks for permission while the agent is acting, asks the user. Otherwise it gives no answer. */
  private permission(pageId: string, site: string, what: string[]): Promise<boolean | undefined> {
    const s = this.spaceOf(pageId)
    if (!s || s.state !== 'agent' || !s.run || s.run.stop.signal.aborted) return Promise.resolve(undefined)
    return new Promise((done) => this.request(s, { kind: 'permission', site, what }, done))
  }

  /** Hands all open pages to the user, or takes them back. */
  private async control(s: Space): Promise<void> {
    const who = s.operator
    const all = this.opts.browser.pagesOf(s.id).map((p) =>
      // A page attached late is fitted only to whoever is in control at that time.
      this.driver(p.id).then((d) => (s.operator === who ? d.control(who) : undefined)),
    )
    // Keep a page that closed or hung meanwhile from holding on to control.
    let limit: NodeJS.Timeout | undefined
    await Promise.race([Promise.allSettled(all), new Promise((r) => (limit = setTimeout(r, CONTROL_MS)))])
    clearTimeout(limit)
  }

  /** Spaces the agent can use. A space left to the user has already ended. */
  private agents(id: string): Space {
    const s = this.get(id)
    if (s.kept)
      throw new BrowserError('space_closed', 'This space was left to the user when finishing. Create a new space.')
    return s
  }

  /** A space the agent can act in now. If something was refused, says so first. */
  private mine(id: string): Space {
    const s = this.agents(id)
    if (s.state !== 'agent') throw blocked(s)
    this.tellDenied(s)
    return s
  }

  private tellDenied(s: Space): void {
    const { denied } = s
    if (!denied) return
    delete s.denied
    const what =
      denied.kind === 'login'
        ? `to let you use the ${denied.site} sign-in`
        : denied.kind === 'permission'
          ? `the permission request of ${denied.site}`
          : 'to take over'
    throw new BrowserError('denied', `The user refused ${what}. Do not ask again. You can keep using the space.`)
  }

  private async perform(s: Space, input: CliBrowserAct, signal: AbortSignal) {
    if ('close' in input) {
      const { id } = this.page(s, input.close)
      this.drop(id)
      this.opts.browser.closeAgentPage(s.id, id)
      this.record(s, 'close', id)
      return { receipt: {} }
    }
    if ('open' in input) {
      const url = this.opts.browser.checkAddress(input.open)
      const { id } = this.opts.browser.openPage(s.id, url)
      try {
        const r = await this.drive(s, id, { do: 'goto', url, timeout: input.timeout }, signal)
        return { page: short(id), receipt: r.receipt }
      } catch (e) {
        // Keep pages that failed to open from using up the limit. If it stopped because control changed hands, it is a page the user will see.
        const handed = signal.reason instanceof ActionError
        if (!handed && this.spaces.get(s.id) === s && this.find(s, id)) {
          this.drop(id)
          this.opts.browser.closeAgentPage(s.id, id)
        }
        throw e
      }
    }
    const action: BrowserPageAction =
      input.action.do === 'goto'
        ? { ...input.action, url: this.opts.browser.checkAddress(input.action.url) }
        : input.action
    const page = this.page(s, input.page)
    // In Chrome a passkey request would have opened a window. The agent can only cancel it.
    if (action.do === 'dialog' && !action.accept && !(await this.dialogOf(page.id)))
      if (this.opts.browser.cancelPasskey(s.id, page.id)) return { receipt: {} }
    const notes: string[] = []
    if (page.sleeping) {
      this.opts.browser.wakePage(s.id, page.id)
      if (action.do !== 'goto' && page.url !== 'about:blank')
        await this.drive(s, page.id, { do: 'goto', url: page.url }, signal)
      notes.push(REOPENED)
    }
    const r = await this.drive(s, page.id, action, signal)
    const asked = this.find(s, page.id)?.passkey
    if (asked) notes.push(PASSKEY(asked.from))
    const all = [...notes, ...(r.receipt.notes ?? [])]
    return { receipt: { ...r.receipt, ...(all.length ? { notes: all } : {}) } }
  }

  private async drive(s: Space, pageId: string, action: BrowserPageAction, signal: AbortSignal): Promise<ActionResult> {
    try {
      const driver = await this.driver(pageId)
      if (signal.aborted)
        throw signal.reason instanceof ActionError
          ? signal.reason
          : new ActionError('run_ended', 'The run ended, so the remaining actions were not done.')
      const r = await driver.run(action, signal)
      this.record(s, action.do, pageId, r.point ? { point: r.point } : {})
      return r
    } catch (cause) {
      const stuck =
        cause instanceof ActionError && cause.code === 'timeout' ? await this.dialogElsewhere(s, pageId) : undefined
      const e = stuck ?? cause
      const error = e instanceof ActionError || e instanceof BrowserError ? e.code : 'internal'
      this.record(s, action.do, pageId, { error })
      throw e
    }
  }

  private async dialogOf(pageId: string) {
    return (await this.drivers.get(pageId)?.catch(() => undefined))?.waitingDialog
  }

  /** A dialog in a new window also stops the page that opened it. Tells where to answer. */
  private async dialogElsewhere(s: Space, pageId: string): Promise<ActionError | undefined> {
    for (const { id } of this.opts.browser.pagesOf(s.id)) {
      if (id === pageId) continue
      const d = await this.dialogOf(id)
      if (d)
        return new ActionError(
          'dialog_open',
          `${short(id)} has an open ${d.type} dialog, so this page stopped too: ${JSON.stringify(d.message)}. Answer with acceptDialog() or dismissDialog() of space.page('${short(id)}').`,
        )
    }
    return undefined
  }

  private driver(pageId: string): Promise<Driver> {
    let d = this.drivers.get(pageId)
    if (!d) {
      const s = this.spaceOf(pageId)
      d = this.opts.browser.cdp(pageId).then((cdp) =>
        this.attach(cdp, {
          who: s?.operator ?? 'agent',
          onDialog: async (x) => {
            if (s?.operator !== 'remote') return this.opts.browser.message(pageId, x)
            const ok = await this.prompt(pageId, { kind: 'dialog', dialog: x.type, message: x.message })
            // Dialogs that take text (prompt) are not accepted.
            return ok === undefined ? undefined : ok !== false && x.type !== 'prompt'
          },
          onPick: async (pick) => {
            const v = await this.prompt(pageId, pick)
            return pickedOf(v)
          },
          onFile: (f) => this.file(pageId, f),
          onAim: (p) => this.aim(pageId, p),
        }),
      )
      this.drivers.set(pageId, d)
      // If it could not attach, try again on the next action.
      d.catch(() => this.drivers.get(pageId) === d && this.drivers.delete(pageId))
    }
    return d
  }

  private drop(pageId: string): void {
    const d = this.drivers.get(pageId)
    this.drivers.delete(pageId)
    void d?.then(
      (x) => x.dispose(),
      () => {},
    )
  }

  private record(s: Space, what: string, pageId: string, more: Pick<BrowserActivity, 'point' | 'error'> = {}): void {
    const site = URL.parse(this.find(s, pageId)?.url ?? '')?.host
    s.log.push({ at: this.now(), do: what, pageId, ...(site ? { site } : {}), ...more })
    if (s.log.length > LOG_MAX) s.log.shift()
    this.opts.browser.refresh()
  }

  private get(id: string): Space {
    const s = this.spaces.get(id)
    if (s) return s
    throw new BrowserError(
      'space_closed',
      this.interrupted.has(id)
        ? 'This space was interrupted when Pitter quit. It cannot be continued, so create a new one.'
        : `This space is closed or does not exist: ${id}`,
    )
  }

  private find(s: Space, pageId: string): BrowserPage | undefined {
    return this.spaces.get(s.id) === s ? this.opts.browser.pagesOf(s.id).find((p) => p.id === pageId) : undefined
  }

  private page(s: Space, name: string): BrowserPage {
    const page = this.find(s, `${s.id}-${name}`)
    if (!page) throw new BrowserError('page_closed', `This page is closed or does not exist: ${name}`)
    return page
  }

  private spaceOf(pageId: string): Space | undefined {
    return [...this.spaces.values()].find((s) => pageId.startsWith(`${s.id}-`))
  }

  private ended(m: Meta): CliBrowserSpace {
    return { ...common(m), state: 'interrupted', running: false, pages: [] }
  }

  private views(): BrowserSpaceView[] {
    const view = (m: Meta) => {
      const who = this.opts.who?.(m)
      const session = this.opts.session?.(m.me)
      return { ...common(m), ...(who ? { who } : {}), ...(session ? { session } : {}) }
    }
    return [
      ...[...this.spaces.values()].map((s): BrowserSpaceView => {
        const last = s.log.at(-1)
        return {
          ...view(s),
          state: s.state,
          ...(s.state === 'user' && s.remote ? { remote: true } : {}),
          running: s.state === 'agent' && !!s.run,
          pages: this.opts.browser.pagesOf(s.id).map((p) => {
            const site = s.state === 'user' ? siteOf(p.url) : undefined
            return site ? { ...p, site } : p
          }),
          ...(s.ask ? { ask: plain(s.ask) } : {}),
          ...(s.kept ? { kept: true } : {}),
          ...(last ? { last } : {}),
        }
      }),
      ...[...this.interrupted.values()].map((m): BrowserSpaceView => ({
        ...view(m),
        state: 'interrupted',
        running: false,
        pages: [],
      })),
    ]
  }

  private save(): void {
    const list = [...this.spaces.values()].map(({ id, name, ticket, me }) => ({ id, name, ticket, me }))
    this.opts.store.setSetting(SPACES_KEY, list)
  }
}

const common = ({ id, name, ticket }: Meta) => ({ id, name, ...(ticket ? { ticket } : {}) })
const plain = (ask: Ask): BrowserAsk => {
  const { answer, ...rest } = ask
  void answer
  return rest
}
const blocked = (s: Space) =>
  s.state === 'user'
    ? new ActionError(
        'user_in_control',
        `The user is controlling this space. Wait with pitter browser wait ${s.id} until it is returned.`,
      )
    : new ActionError('waiting_approval', `Waiting for the user's answer. Wait with pitter browser wait ${s.id}.`)
/** `sp_x-p1` → `p1`. The space id contains `-` too. */
const short = (pageId: string) => pageId.slice(pageId.lastIndexOf('-p') + 1)
