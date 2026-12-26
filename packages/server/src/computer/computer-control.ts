import { createHash, randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import {
  computerNotSent,
  findElements,
  OrcaRpcError,
  SendOutcomeUnknown,
  showTree,
  treeElements,
  UnexpectedOrcaResponse,
  type ComputerTarget,
  type OrcaApp,
  type OrcaComputer,
  type OrcaComputerState,
  type OrcaConnection,
} from '@pitter/orca-client'
import {
  flat,
  type CliComputerAct,
  type CliComputerActed,
  type CliComputerApps,
  type CliComputerLook,
  type CliComputerOpened,
  type CliComputerTarget,
  type CliComputerUse,
  type CliComputerUsed,
  type CliComputerView,
  type CliComputerWait,
  type CliComputerWaited,
  type CliComputerWindows,
  type ComputerAction,
  type ComputerActionKind,
  type ComputerAppRef,
  type ComputerAsk,
  type ComputerSnapshot,
} from '@pitter/protocol'
import { allow, type CliCaller } from '../callers/cli-caller.js'
import { type CliLookup } from '../callers/cli-lookup.js'
import { LookupError } from '../shared/errors.js'
import { type At } from '../callers/cli-caller.js'
import { reason } from '../shared/errors.js'
import { appToLaunch, blockedApp, isBrowser } from './computer-apps.js'
import { isRevoked, RECONNECT, type ComputerLinks } from './computer-links.js'

/** How long an unused permission or an unanswered request stays. */
const IDLE_MS = 30 * 60_000
/** How long bringing to the front can be used after it is allowed. */
const FRONT_MS = 5 * 60_000
/** How long to wait for the next command after an answer. If none comes, tell the chat. */
const RESUME_MS = 5000
const POLL_MS = 500
/** Screen text returned at a time. */
const TREE_MAX = 20_000
const WINDOWS_MAX = 8
const ROOTS_MAX = 500

export type Chat = { hostId: string; sessionId: string }
type Grant = {
  id: string
  key: string
  chat: Chat
  at: At
  app: ComputerAppRef
  /** Value used to launch an app that is not running. */
  launch?: string
  used: number
  busy: number
  live: boolean
  /** Elements last read per window (number → kind and name). Used to show on the card what will be pressed. */
  seen: Map<number | null, Map<number, string>>
  last?: number | null
  /** Kinds of actions that brought the app to the front by themselves. */
  mustFront: Set<ComputerActionKind>
  /** Actions allowed to bring the window to the front, and when that ends. */
  fronts: Map<string, number>
  noFronts: Set<string>
}
type Outcome = 'allowed' | 'denied' | 'gone'
type Pending = {
  ask: ComputerAsk
  key: string
  made: number
  launch?: string
  /** front: the action to allow. */
  front?: { grant: Grant; print: string }
  outcome?: Outcome
  waiters: Set<() => void>
}
type Denied = { id: string; key: string; chat: Chat; at: At; app: ComputerAppRef; launch?: string }
/** The pids if the app is running, or the value to launch it with if not. */
type Found = { app: ComputerAppRef; pids: number[]; launch?: string }
type Work = { chat: Chat; at: At; conn: OrcaConnection; platform: string; found: Found; key: string }

/** The app or window does not exist yet. Waiting commands look again. */
class NotYet extends LookupError {}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
const chatKey = (c: Chat) => `${c.hostId}\0${c.sessionId}`
const refuse = (message: string) => new LookupError(403, message)
const STOPPED = 'The user stopped this. Do not continue another way; ask the user whether you may go on.'
const DENIED = 'The user refused. Do not use another way; ask the user.'
const READ_AGAIN = 'The element number is old or was never read. Read again with pitter computer read.'
const NEEDS_FRONT =
  'This action cannot be done in the background. First see whether set or action can do it; if not, add --front --reason <reason> to the same command.'
const SELF_FRONT =
  'This app comes to the front by itself on an action like this. If it is really needed, add --front --reason <reason> to the same command.'

export type ComputerControlOptions = {
  links: ComputerLinks
  lookup: Pick<CliLookup, 'pick'>
  computer: OrcaComputer
  /** Session ID sent by the command → the ID shown in the list. */
  root(hostId: string, me: string): Promise<string>
  chats: { has(hostId: string, sessionId: string): boolean; ready(hostId: string): boolean }
  tell(chat: Chat, text: string): Promise<void>
  log(line: string): void
  now?: () => number
  pollMs?: number
}

/**
 * Lets a chat's agent read and control only permitted apps (design: krill-cli-computer).
 * Permissions are per chat, device and app, and live only in memory. Changes emit 'computer' (ComputerSnapshot).
 */
export class ComputerControl extends EventEmitter {
  private readonly grants = new Map<string, Grant>()
  private readonly denied = new Map<string, Denied>()
  private readonly asks = new Map<string, Pending>()
  /** What was stopped, and whether the agent has been told. */
  private readonly stopped = new Map<string, boolean>()
  private readonly roots = new Map<string, string>()
  /** Timer for telling the chat the answer. Cleared when the next command arrives. */
  private readonly telling = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly timer: ReturnType<typeof setInterval>
  private shown = ''

  constructor(private readonly o: ComputerControlOptions) {
    super()
    o.links.on('off', (hostId: string) => this.end((x) => x.at.hostId === hostId))
    this.timer = setInterval(() => this.sweep(), 60_000)
    this.timer.unref()
  }

  // Commands

  async apps(q: { me: string; host?: string | undefined }, caller: CliCaller): Promise<CliComputerApps> {
    const { at, conn, platform } = await this.place(q, caller)
    const apps = await this.list(at, conn)
    const seen = new Set<string>()
    return {
      ...at,
      apps: apps.flatMap((a) => {
        if (!a.id || seen.has(`${a.id}\0${a.pid}`)) return []
        seen.add(`${a.id}\0${a.pid}`)
        return [{ ...refOf(a, platform), pid: a.pid, blocked: blockedApp(a.id, platform) !== undefined }]
      }),
    }
  }

  async use(q: CliComputerUse, caller: CliCaller, signal: AbortSignal): Promise<CliComputerUsed> {
    const { chat, at, found, key } = await this.work(q, caller)
    const done = (state: 'allowed' | 'waiting') => ({ ...at, app: found.app, running: found.pids.length > 0, state })
    const grant = this.grants.get(key)
    if (grant) {
      grant.used = this.now()
      return done('allowed')
    }
    if (this.denied.has(key)) throw refuse(DENIED)
    // An agent that asks again without knowing it was stopped is told first.
    if (this.stopped.get(key) === false) throw this.missing(key)
    this.stopped.delete(key)
    this.free(key, at, found.app)
    let p = [...this.asks.values()].find((x) => x.key === key && x.ask.kind === 'use')
    if (!p) {
      const running = found.pids.length > 0
      p = this.ask(key, {
        id: randomUUID(),
        kind: 'use',
        session: chat,
        ...at,
        app: found.app,
        reason: q.reason,
        running,
        ...(found.launch ? { launch: found.launch } : {}),
        browser: isBrowser(found.app.id),
      })
      if (found.launch) p.launch = found.launch
    }
    const outcome = await this.answered(p, q.timeoutMs, signal)
    if (outcome === 'denied') throw refuse(DENIED)
    if (outcome === 'gone' || (outcome === 'allowed' && !this.grants.has(key))) throw this.missing(key)
    return done(outcome)
  }

  /** Launches an app in the background. If the app that started is not the permitted one, ends the permission. */
  async open(q: CliComputerTarget, caller: CliCaller): Promise<CliComputerOpened> {
    const w = await this.work(q, caller)
    const g = this.granted(w.key)
    if (w.found.pids.length) return { ...w.at, app: g.app, opened: false, front: false }
    // Launch only what the card showed. The path received now is not used.
    const { launch } = launchOf(g, w.platform)
    if (!launch)
      throw new LookupError(
        400,
        'This app is not running, and its executable was not permitted. Ask the user to start it.',
      )
    const r = await this.run(w, g, 'open', () => this.o.computer.launch(w.conn, launch))
    return { ...w.at, app: g.app, opened: r.launched, front: r.front }
  }

  async windows(q: CliComputerTarget, caller: CliCaller): Promise<CliComputerWindows> {
    const w = await this.work(q, caller)
    const g = this.granted(w.key)
    const r = await this.run(w, g, 'windows', () => this.o.computer.windows(w.conn, this.pid(w)))
    return { ...w.at, app: g.app, windows: r.windows }
  }

  async read(q: CliComputerLook, caller: CliCaller): Promise<CliComputerView> {
    const w = await this.work(q, caller)
    const g = this.granted(w.key)
    const t = this.target(w, q.window)
    const s = await this.run(w, g, 'read', () => this.o.computer.read(w.conn, t, { element: q.element, shot: q.shot }))
    return this.view(w, g, s, q.find)
  }

  /** Reads again until the condition holds. Waits even if the app or window does not exist yet. */
  async wait(q: CliComputerWait, caller: CliCaller, signal: AbortSignal): Promise<CliComputerWaited> {
    const { kind, value } = q.until
    const end = this.now() + q.timeoutMs
    for (let first = true; ; first = false) {
      try {
        const w = await this.work(q, caller)
        const g = this.granted(w.key)
        const t = kind === 'title' ? undefined : this.target(w, q.window)
        if (first && kind === 'enabled' && !(await this.o.computer.tellsDisabled(w.conn)))
          throw new LookupError(
            502,
            `${w.at.host}: orca on this device does not report whether an element is usable. Use --text.`,
          )
        if (t) {
          const look = async (target: ComputerTarget, quiet: boolean) => {
            const s = await this.run(w, g, 'read', () => this.o.computer.read(w.conn, target, { shot: false }), quiet)
            const hits = findElements(treeElements(s.treeText), value, s.disabled)
            return hits.found && (kind === 'text' || !hits.disabled) ? s : undefined
          }
          // Every read changes orca's element numbers. Read separately so they do not change to numbers the agent has not seen.
          const s = (await look({ ...t, session: `${t.session}-wait` }, !first)) && (await look(t, true))
          if (s) return { found: true, view: this.view(w, g, s, value) }
        } else {
          const r = await this.run(w, g, 'windows', () => this.o.computer.windows(w.conn, this.pid(w)), !first)
          const windows = r.windows.filter((x) => x.title.toLowerCase().includes(value.toLowerCase()))
          if (windows.length) return { found: true, windows }
        }
      } catch (e) {
        if (!(e instanceof NotYet)) throw e
      }
      const left = end - this.now()
      if (left <= 0) return { found: false }
      await sleep(Math.min(this.o.pollMs ?? POLL_MS, left), signal)
    }
  }

  async act(q: CliComputerAct, caller: CliCaller, signal: AbortSignal): Promise<CliComputerActed> {
    const w = await this.work(q, caller)
    const g = this.granted(w.key)
    const { kind } = q.action
    let window = q.window
    let until: number | undefined
    let print = ''
    if (q.front) {
      const made = this.describe(g, q.action, q.window)
      print = made.print
      window = made.window
      if (g.noFronts.has(print)) throw refuse(DENIED)
      if (!this.frontOk(g, print)) {
        const p =
          [...this.asks.values()].find((x) => x.front?.grant === g && x.front.print === print) ??
          this.ask(
            w.key,
            {
              id: randomUUID(),
              kind: 'front',
              session: w.chat,
              ...w.at,
              app: g.app,
              reason: q.front.reason,
              action: kind,
              ...(made.on ? { on: made.on } : {}),
              ...('text' in q.action ? { chars: [...q.action.text].length } : {}),
            },
            { grant: g, print },
          )
        const outcome = await this.answered(p, q.front.timeoutMs, signal)
        if (outcome === 'waiting') return { state: 'waiting', ...w.at, app: g.app }
        if (outcome === 'denied') throw refuse(DENIED)
        if (!g.live || !this.frontOk(g, print)) throw this.missing(w.key)
        // If it was read again while waiting, the same number may be a different element.
        if (this.describe(g, q.action, window).print !== print) throw new LookupError(400, READ_AGAIN)
      }
      // Clear before sending, so the same permission is not used twice.
      until = g.fronts.get(print)
      g.fronts.delete(print)
    } else if (g.mustFront.has(kind)) throw refuse(SELF_FRONT)
    const t = { ...this.target(w, window), ...(q.front ? { front: true } : {}) }
    const ready = () => {
      signal.throwIfAborted()
      if (!g.live) throw this.missing(w.key)
    }
    try {
      const r = await this.run(w, g, kind, () => this.o.computer.act(w.conn, t, q.action, ready))
      if (r.front && !q.front) g.mustFront.add(kind)
      return {
        state: 'sent',
        verified: r.verified,
        ...(r.why ? { why: r.why } : {}),
        front: r.front,
        view: this.view(w, g, r.state),
      }
    } catch (e) {
      const cause = e instanceof LookupError ? e.cause : undefined
      if (until !== undefined && g.live && cause !== undefined && computerNotSent(cause)) g.fronts.set(print, until)
      throw e
    }
  }

  // Screen

  snapshot(): ComputerSnapshot {
    const row = ({ id, chat, at, app }: Grant | Denied) => ({ id, session: chat, ...at, app })
    return {
      asks: [...this.asks.values()].map((p) => p.ask),
      uses: [
        ...[...this.grants.values()].map((g) => ({ ...row(g), state: 'allowed' as const })),
        ...[...this.denied.values()].map((d) => ({ ...row(d), state: 'denied' as const })),
      ],
    }
  }

  answer(id: string, ok: boolean): void {
    const p = this.asks.get(id)
    if (!p) throw new LookupError(404, 'This request has already ended.')
    const { ask, key, front } = p
    const { hostId, host, app, session } = ask
    if (front) {
      if (ok) front.grant.fronts.set(front.print, this.now() + FRONT_MS)
      else front.grant.noFronts.add(front.print)
    } else if (ok)
      this.grant({ key, chat: session, at: { hostId, host }, app, ...(p.launch ? { launch: p.launch } : {}) })
    else {
      const launch = p.launch ? { launch: p.launch } : {}
      this.denied.set(key, { id: randomUUID(), key, chat: session, at: { hostId, host }, app, ...launch })
    }
    const heard = p.waiters.size > 0
    this.settle(p, ok ? 'allowed' : 'denied')
    this.changed()
    if (heard) return
    const what = front ? 'bringing the window to the front for' : 'control of'
    const next = !ok
      ? 'Do not continue another way.'
      : front
        ? 'Running the same command again within 5 minutes works once.'
        : 'Continue what you were doing.'
    this.tellLater(session, key, `${ok ? 'allowed' : 'refused'} ${what} ${flat(app.name)} on ${flat(host)}. ${next}`)
  }

  /** Ends all permissions and requests of that chat. Actions already sent cannot be undone. */
  stop(chat: Chat): void {
    const mine = (c: Chat) => chatKey(c) === chatKey(chat)
    for (const g of this.grants.values()) if (mine(g.chat)) this.stopped.set(g.key, false)
    for (const p of this.asks.values()) if (mine(p.ask.session)) this.stopped.set(p.key, false)
    this.end((x) => mine(x.chat), false)
    this.o.log(`app control stopped: ${chat.hostId.slice(0, 8)} ${this.time()}`)
  }

  /** Turns a refusal into a permission. */
  permit(id: string): void {
    const d = [...this.denied.values()].find((x) => x.id === id)
    if (!d) throw new LookupError(404, 'This refusal has already ended.')
    this.free(d.key, d.at, d.app)
    this.denied.delete(d.key)
    this.grant(d)
    this.changed()
    this.tellLater(
      d.chat,
      d.key,
      `changed control of ${flat(d.app.name)} on ${flat(d.at.host)} to allowed. Continue what you were doing.`,
    )
  }

  // Ending

  /** The chat list of that device changed. Ends what belongs to closed chats. */
  onAgents(hostId: string): void {
    if (!this.o.chats.ready(hostId)) return
    this.end(({ chat }) => chat.hostId === hostId && !this.o.chats.has(hostId, chat.sessionId))
  }

  sweep(): void {
    const old = this.now() - IDLE_MS
    for (const g of this.grants.values()) if (!g.busy && g.used <= old) this.drop(g)
    for (const p of this.asks.values()) if (p.made <= old) this.settle(p, 'gone')
    this.changed()
  }

  close(): void {
    clearInterval(this.timer)
    for (const t of this.telling.values()) clearTimeout(t)
    this.telling.clear()
    this.end(() => true)
  }

  /** A refusal is forgotten only when the chat or device ends. */
  private end(of: (x: { chat: Chat; at: At }) => boolean, denials = true): void {
    for (const g of this.grants.values()) if (of(g)) this.drop(g)
    for (const p of this.asks.values())
      if (of({ chat: p.ask.session, at: { hostId: p.ask.hostId, host: p.ask.host } })) this.settle(p, 'gone')
    if (denials) for (const d of this.denied.values()) if (of(d)) this.denied.delete(d.key)
    this.changed()
  }

  private drop(g: Grant): void {
    g.live = false
    this.grants.delete(g.key)
    for (const p of this.asks.values()) if (p.front?.grant === g) this.settle(p, 'gone')
  }

  private settle(p: Pending, outcome: Outcome): void {
    p.outcome = outcome
    this.asks.delete(p.ask.id)
    for (const wake of p.waiters) wake()
  }

  private grant(d: Omit<Denied, 'id'>): void {
    this.stopped.delete(d.key)
    this.grants.set(d.key, {
      id: randomUUID(),
      key: d.key,
      chat: d.chat,
      at: d.at,
      app: d.app,
      ...(d.launch ? { launch: d.launch } : {}),
      used: this.now(),
      busy: 0,
      live: true,
      seen: new Map(),
      mustFront: new Set(),
      fronts: new Map(),
      noFronts: new Set(),
    })
  }

  private ask(key: string, ask: ComputerAsk, front?: Pending['front']): Pending {
    const p: Pending = { ask, key, made: this.now(), waiters: new Set(), ...(front ? { front } : {}) }
    this.asks.set(ask.id, p)
    this.changed()
    return p
  }

  private async answered(p: Pending, timeoutMs: number, signal: AbortSignal): Promise<Outcome | 'waiting'> {
    if (p.outcome) return p.outcome
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer)
        signal.removeEventListener('abort', done)
        p.waiters.delete(done)
        resolve()
      }
      const timer = setTimeout(done, timeoutMs)
      signal.addEventListener('abort', done)
      p.waiters.add(done)
      if (signal.aborted) done()
    })
    // The command disconnected. Even if an answer came, this request does nothing.
    signal.throwIfAborted()
    return p.outcome ?? 'waiting'
  }

  private tellLater(chat: Chat, key: string, text: string): void {
    clearTimeout(this.telling.get(key))
    const timer = setTimeout(() => {
      this.telling.delete(key)
      this.o.tell(chat, `[pitter] The user ${text}`).catch((e: unknown) => this.note(chat.hostId, 'notice', e))
    }, RESUME_MS)
    timer.unref()
    this.telling.set(key, timer)
  }

  private changed(): void {
    const snap = this.snapshot()
    const now = JSON.stringify(snap)
    if (now === this.shown) return
    this.shown = now
    this.emit('computer', snap)
  }

  // Finding the target

  /** The calling chat and the target device. */
  private async place(q: { me: string; host?: string | undefined }, caller: CliCaller) {
    const chat = await this.chat(q.me, caller)
    const h = this.o.lookup.pick(q.host ?? caller.hostId)[0]!
    const at: At = { hostId: h.id, host: h.name }
    allow(caller, at)
    return { chat, at, ...this.o.links.get(h.id) }
  }

  private async work(q: { me: string; host?: string | undefined; app: string }, caller: CliCaller): Promise<Work> {
    const { chat, at, conn, platform } = await this.place(q, caller)
    const found = this.find(await this.list(at, conn), q.app, platform, (a) =>
      [...this.grants.values()].find(
        (g) =>
          chatKey(g.chat) === chatKey(chat) &&
          g.at.hostId === at.hostId &&
          [g.app.id, g.app.name, g.launch].some((x) => x !== undefined && same(x, a)),
      ),
    )
    const why = blockedApp(found.app.id, platform)
    if (why) throw refuse(`${found.app.name} cannot be controlled. ${why}.`)
    const key = `${chatKey(chat)}\0${at.hostId}\0${found.app.id.toLowerCase()}`
    clearTimeout(this.telling.get(key))
    this.telling.delete(key)
    return { chat, at, conn, platform, found, key }
  }

  private async chat(me: string, caller: CliCaller): Promise<Chat> {
    const no = () => refuse('App control is available only to an agent running in an open chat in Pitter or orca.')
    const { hostId } = caller
    if (!hostId) throw no()
    const known = `${hostId}\0${me}`
    let sessionId = this.roots.get(known)
    if (sessionId === undefined) {
      sessionId = await this.o.root(hostId, me).catch((e: unknown) => {
        if (e instanceof OrcaRpcError && e.code === 'agent_unknown') throw no()
        this.note(hostId, 'chat check', e)
        throw new LookupError(502, 'Could not confirm which chat this is. Run it again.')
      })
      this.roots.set(known, sessionId)
      if (this.roots.size > ROOTS_MAX) this.roots.delete(this.roots.keys().next().value!)
    }
    if (!this.o.chats.has(hostId, sessionId)) throw no()
    return { hostId, sessionId }
  }

  private async list(at: At, conn: OrcaConnection): Promise<OrcaApp[]> {
    try {
      return await this.o.computer.apps(conn)
    } catch (e) {
      throw this.failed(at, 'app list', e)
    }
  }

  /** Settles on one app by name or ID. If several match, does not choose. */
  private find(apps: OrcaApp[], given: string, platform: string, granted: (app: string) => Grant | undefined): Found {
    const known = apps.flatMap((a) => (a.id ? [{ ...refOf(a, platform), pid: a.pid }] : []))
    const pid = /^pid:(\d+)$/.exec(given)?.[1]
    const closed = appToLaunch(given, platform)
    const by = (f: (a: (typeof known)[number]) => boolean) => known.filter(f)
    const hits = pid
      ? by((a) => a.pid === Number(pid))
      : ([by((a) => same(a.id, closed?.id ?? given)), by((a) => same(a.name, given))].find((x) => x.length) ?? [])
    const ids = [...new Map(hits.map((a) => [a.id.toLowerCase(), a])).values()]
    if (ids.length > 1)
      throw new LookupError(
        400,
        `Several apps have the same name. Choose one by ID: ${ids.map((a) => a.id).join(', ')}`,
      )
    const hit = ids[0]
    if (hit) {
      const launch = platform === 'win32' && closed ? { launch: given } : {}
      return { app: { id: hit.id, name: hit.name }, pids: [...new Set(hits.map((a) => a.pid))], ...launch }
    }
    const g = granted(given)
    if (g) return { app: g.app, pids: [], ...launchOf(g, platform) }
    if (closed) return { app: closed, pids: [], launch: given }
    throw new LookupError(
      404,
      `Not among the running apps: ${given}. For an app that is not running, ask with ${platform === 'win32' ? 'the full path of its executable' : 'its bundle ID'}.`,
    )
  }

  private pid(w: Work): string {
    const { pids, app } = w.found
    if (!pids.length) throw new NotYet(404, `${app.name} is not running. Start it with pitter computer open.`)
    if (pids.length > 1)
      throw new LookupError(
        400,
        `Several copies of the same app are running. Values for --app: ${pids.map((p) => `pid:${p}`).join(', ')}`,
      )
    return `pid:${pids[0]}`
  }

  /** orca keeps element numbers separately for each session. */
  private target(w: Work, window: number | undefined): ComputerTarget {
    const session = createHash('sha256').update(chatKey(w.chat)).digest('hex').slice(0, 16)
    return { app: this.pid(w), session: `krill-${session}`, ...(window === undefined ? {} : { window }) }
  }

  // Checking permission

  private granted(key: string): Grant {
    const g = this.grants.get(key)
    if (!g) throw this.missing(key)
    return g
  }

  private missing(key: string): LookupError {
    if (this.denied.has(key)) return refuse(DENIED)
    if (this.stopped.has(key)) {
      this.stopped.set(key, true)
      return refuse(STOPPED)
    }
    return refuse(
      'You have no permission for this app (it ends after 30 minutes without use). Ask with pitter computer use.',
    )
  }

  /** Only one chat uses an app at a time. */
  private free(key: string, at: At, app: ComputerAppRef): void {
    const taken = (k: string, x: { hostId: string; app: ComputerAppRef }) =>
      k !== key && x.hostId === at.hostId && same(x.app.id, app.id)
    if (
      [...this.grants.values()].some((g) => taken(g.key, { hostId: g.at.hostId, app: g.app })) ||
      [...this.asks.values()].some((p) => taken(p.key, p.ask))
    )
      throw refuse(`Another chat is using ${app.name} on ${at.host}, or asked for it first.`)
  }

  /** Called only while the permission is alive, and returns an answer only if it is from that app. */
  private async run<T extends { app: OrcaApp } | { state: OrcaComputerState }>(
    w: Work,
    g: Grant,
    kind: string,
    call: () => Promise<T>,
    quiet = false,
  ): Promise<T> {
    if (!g.live) throw this.missing(w.key)
    g.busy++
    g.used = this.now()
    try {
      const r = await call()
      const from = 'state' in r ? r.state.app : r.app
      const mine = from.id !== null && same(from.id, g.app.id) && !blockedApp(from.id, w.platform)
      if (!quiet)
        this.record(
          w,
          kind,
          mine ? ('verified' in r ? (r.verified ? 'verified' : 'not verified') : 'done') : 'other app',
        )
      if (!g.live) throw this.missing(w.key)
      if (!mine) {
        this.drop(g)
        this.changed()
        throw refuse(
          `The app that answered is not the permitted one (${g.app.id}), so the permission was ended. The content was discarded.`,
        )
      }
      return r
    } catch (e) {
      // If the action may have happened, do not trust the element numbers read earlier either.
      if (!READS.has(kind) && !computerNotSent(e)) g.seen.clear()
      if (e instanceof LookupError) throw e
      if (!quiet)
        this.record(w, kind, e instanceof OrcaRpcError ? e.code : e instanceof Error ? e.constructor.name : 'failed')
      throw this.failed(w.at, kind, e, true)
    } finally {
      g.busy--
      g.used = this.now()
    }
  }

  private frontOk(g: Grant, print: string): boolean {
    return (g.fronts.get(print) ?? 0) > this.now()
  }

  /** The target shown on the card, and a value to tell whether it is the same action. Element numbers change, so group by kind and name. */
  private describe(g: Grant, a: ComputerAction, window: number | undefined) {
    const at = window ?? g.last
    const label = (n: number) => {
      const found = at === undefined ? undefined : g.seen.get(at)?.get(n)
      if (found === undefined) throw new LookupError(400, READ_AGAIN)
      return found
    }
    const point = (p: { x: number; y: number }) => `(${p.x}, ${p.y})`
    const spot = (x: { element?: number | undefined; at?: { x: number; y: number } | undefined }) =>
      x.at ? point(x.at) : x.element === undefined ? undefined : label(x.element)
    const parts = ((): (string | number | undefined)[] => {
      switch (a.kind) {
        case 'click':
          return [spot(a), a.with, a.button, a.count && `×${a.count}`]
        case 'action':
          return [label(a.element), a.name]
        case 'set':
        case 'type':
          return [spot(a)]
        case 'paste':
          return []
        case 'key':
          return [a.key]
        case 'scroll':
          return [spot(a), a.to, a.pages]
        case 'drag':
          return a.fromAt && a.toAt
            ? [`${point(a.fromAt)} → ${point(a.toAt)}`]
            : [`${label(a.from!)} → ${label(a.to!)}`]
      }
    })()
    const numbered = ('element' in a && a.element !== undefined) || ('from' in a && a.from !== undefined)
    const print = createHash('sha256')
      .update(JSON.stringify([a.kind, parts, 'text' in a ? a.text : null]))
      .digest('hex')
    const on = flat(parts.filter((x) => x !== undefined).join(' · ')).slice(0, 200)
    // Press the number in the window where it was found.
    return { print, on, window: numbered && typeof at === 'number' ? at : window }
  }

  private view(w: Work, g: Grant, s: OrcaComputerState, find?: string): CliComputerView {
    const els = treeElements(s.treeText)
    g.seen.delete(s.window.id)
    g.seen.set(s.window.id, new Map(els.map((e) => [e.index, e.label])))
    if (g.seen.size > WINDOWS_MAX) g.seen.delete(g.seen.keys().next().value!)
    g.last = s.window.id
    const { text, shown, cut } = showTree(els, { find, max: TREE_MAX })
    return {
      ...w.at,
      app: g.app,
      window: s.window,
      tree: text,
      total: els.length,
      shown,
      cut,
      partial: s.partial,
      shot: s.shot,
      ...(s.shotFailed ? { shotFailed: s.shotFailed } : {}),
    }
  }

  // Errors and records

  private failed(at: At, what: string, e: unknown, recorded = false): LookupError {
    if (!recorded) this.note(at.hostId, what, e)
    const make = (status: 502 | 504 | 400 | 403, message: string) =>
      new LookupError(status, `${at.host}: ${message}`, e)
    if (e instanceof SendOutcomeUnknown || (recorded && e instanceof UnexpectedOrcaResponse && !READS.has(what)))
      return make(
        504,
        'It is unknown whether this was processed. Do not send it again; check with pitter computer read.',
      )
    if (isRevoked(e)) return make(403, RECONNECT)
    if (!(e instanceof OrcaRpcError)) return make(502, reason(e))
    const maybe =
      READS.has(what) || computerNotSent(e) ? '' : ' It may have been sent, so check with pitter computer read.'
    switch (e.code) {
      case 'app_not_found':
      case 'window_not_found':
      case 'window_stale':
        return new NotYet(
          404,
          `${at.host}: no such app or window.${maybe || ' Look again with pitter computer windows.'}`,
          e,
        )
      case 'screen_locked':
        return make(502, 'The screen is locked. The user has to wake that device and unlock it.' + maybe)
      case 'permission_denied':
        return make(
          502,
          'orca lacks a required permission. The user has to run orca computer permissions on that device.' + maybe,
        )
      case 'app_blocked':
        return make(403, 'This app cannot be controlled.')
      case 'system_shortcut_blocked':
        return make(
          403,
          'Shortcuts that quit an app or end the login session are not allowed. Use a menu or button, or ask the user.',
        )
      case 'element_not_found':
        return make(400, READ_AGAIN)
      case 'background_unavailable':
        return make(400, NEEDS_FRONT)
      case 'window_not_focused':
        if (computerNotSent(e)) return make(400, NEEDS_FRONT)
    }
    return make(502, `${plain(e.message)}${maybe}`)
  }

  private record(w: Work, kind: string, result: string): void {
    this.o.log(`app control: ${w.at.hostId.slice(0, 8)} ${w.found.app.id} ${kind} ${result} ${this.time()}`)
  }

  /** Raw text that may contain screen text is not kept. */
  private note(hostId: string, what: string, e: unknown): void {
    const code = e instanceof OrcaRpcError ? ` ${e.method} ${e.code}` : ''
    this.o.log(
      `app control failed: ${hostId.slice(0, 8)}: ${what}: ${e instanceof Error ? e.constructor.name : typeof e}${code} ${this.time()}`,
    )
  }

  private time(): string {
    return new Date(this.now()).toISOString()
  }

  private now(): number {
    return (this.o.now ?? Date.now)()
  }
}

/** Calls that change nothing. */
const READS = new Set(['read', 'windows', 'app list'])

/** On Windows the name field holds the window title. Use only the process name. */
const refOf = (a: OrcaApp, platform: string): ComputerAppRef => ({
  id: a.id!,
  name: platform === 'win32' ? a.id! : a.name,
})

const launchOf = (g: Grant, platform: string) => {
  const launch = g.launch ?? (platform === 'win32' ? undefined : g.app.id)
  return launch ? { launch } : {}
}

/** orca's guidance has sentences telling the reader to use orca commands. Drop them, since that would bypass the permission. */
const plain = (message: string) =>
  message
    .split(/(?<=[.;])\s+/)
    .filter((s) => !/restore-window|orca computer/i.test(s))
    .join(' ') || 'It failed.'

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer)
      reject(signal.reason as Error)
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stop)
      resolve()
    }, ms)
    signal.addEventListener('abort', stop, { once: true })
  })
