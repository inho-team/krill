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

/** 쓰지 않는 허용과 답 없는 부탁이 남는 시간. */
const IDLE_MS = 30 * 60_000
/** 앞으로 가져오기를 허용한 뒤 쓸 수 있는 시간. */
const FRONT_MS = 5 * 60_000
/** 답한 뒤 다음 명령을 기다리는 시간. 오지 않으면 채팅에 알린다. */
const RESUME_MS = 5000
const POLL_MS = 500
/** 한 번에 내는 화면 글. */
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
  /** 꺼진 앱을 켤 때 쓸 값. */
  launch?: string
  used: number
  busy: number
  live: boolean
  /** 창마다 마지막으로 읽은 요소(번호 → 종류와 이름). 카드에 무엇을 누르는지 보이는 데 쓴다. */
  seen: Map<number | null, Map<number, string>>
  last?: number | null
  /** 스스로 앞으로 나온 동작 종류. */
  mustFront: Set<ComputerActionKind>
  /** 앞으로 가져오기를 허용한 동작과 끝나는 시각. */
  fronts: Map<string, number>
  noFronts: Set<string>
}
type Outcome = 'allowed' | 'denied' | 'gone'
type Pending = {
  ask: ComputerAsk
  key: string
  made: number
  launch?: string
  /** front: 허용할 동작. */
  front?: { grant: Grant; print: string }
  outcome?: Outcome
  waiters: Set<() => void>
}
type Denied = { id: string; key: string; chat: Chat; at: At; app: ComputerAppRef; launch?: string }
/** 실행 중인 앱이면 pid들, 꺼진 앱이면 켤 때 쓸 값. */
type Found = { app: ComputerAppRef; pids: number[]; launch?: string }
type Work = { chat: Chat; at: At; conn: OrcaConnection; platform: string; found: Found; key: string }

/** 앱이나 창이 아직 없다. 기다리는 명령은 다시 본다. */
class NotYet extends LookupError {}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
const chatKey = (c: Chat) => `${c.hostId}\0${c.sessionId}`
const refuse = (message: string) => new LookupError(403, message)
const STOPPED = '사용자가 멈췄다. 다른 방법으로 이어 하지 말고, 계속해도 되는지 사용자에게 묻는다.'
const DENIED = '사용자가 거절했다. 다른 방법을 쓰지 말고 사용자에게 묻는다.'
const READ_AGAIN = '요소 번호가 옛것이거나 읽은 적이 없다. pitter computer read로 다시 읽는다.'
const NEEDS_FRONT =
  '뒤에서 할 수 없는 동작이다. set이나 action으로 할 수 있는지 먼저 보고, 없으면 같은 명령에 --front --reason <이유>를 붙인다.'
const SELF_FRONT =
  '이 앱은 이런 동작을 하면 스스로 화면 앞으로 나온다. 꼭 필요하면 같은 명령에 --front --reason <이유>를 붙인다.'

export type ComputerControlOptions = {
  links: ComputerLinks
  lookup: Pick<CliLookup, 'pick'>
  computer: OrcaComputer
  /** 명령이 보낸 세션 ID → 목록에 나오는 ID. */
  root(hostId: string, me: string): Promise<string>
  chats: { has(hostId: string, sessionId: string): boolean; ready(hostId: string): boolean }
  tell(chat: Chat, text: string): Promise<void>
  log(line: string): void
  now?: () => number
  pollMs?: number
}

/**
 * 채팅의 에이전트가 허용받은 앱만 읽고 조작하게 한다(설계: krill-cli-computer).
 * 허용은 채팅·기기·앱 단위로 메모리에만 둔다. 바뀌면 'computer'(ComputerSnapshot)를 낸다.
 */
export class ComputerControl extends EventEmitter {
  private readonly grants = new Map<string, Grant>()
  private readonly denied = new Map<string, Denied>()
  private readonly asks = new Map<string, Pending>()
  /** 멈춘 것과, 에이전트가 그 말을 들었는지. */
  private readonly stopped = new Map<string, boolean>()
  private readonly roots = new Map<string, string>()
  /** 답을 채팅에 알릴 타이머. 다음 명령이 오면 지운다. */
  private readonly telling = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly timer: ReturnType<typeof setInterval>
  private shown = ''

  constructor(private readonly o: ComputerControlOptions) {
    super()
    o.links.on('off', (hostId: string) => this.end((x) => x.at.hostId === hostId))
    this.timer = setInterval(() => this.sweep(), 60_000)
    this.timer.unref()
  }

  // 명령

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
    // 멈춘 줄 모르고 다시 부탁하는 에이전트에게 먼저 알린다.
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

  /** 앱을 뒤에서 켠다. 켜진 앱이 허용한 앱이 아니면 허용을 끝낸다. */
  async open(q: CliComputerTarget, caller: CliCaller): Promise<CliComputerOpened> {
    const w = await this.work(q, caller)
    const g = this.granted(w.key)
    if (w.found.pids.length) return { ...w.at, app: g.app, opened: false, front: false }
    // 카드에 보인 것만 켠다. 지금 받은 경로는 쓰지 않는다.
    const { launch } = launchOf(g, w.platform)
    if (!launch)
      throw new LookupError(400, '이 앱은 꺼져 있고, 켤 실행 파일은 허용받지 않았다. 사용자에게 켜 달라고 한다.')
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

  /** 조건이 맞을 때까지 다시 읽는다. 앱이나 창이 아직 없어도 기다린다. */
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
            `${w.at.host}: 이 기기의 orca는 쓸 수 있는 요소인지 알려 주지 않는다. --text를 쓴다.`,
          )
        if (t) {
          const look = async (target: ComputerTarget, quiet: boolean) => {
            const s = await this.run(w, g, 'read', () => this.o.computer.read(w.conn, target, { shot: false }), quiet)
            const hits = findElements(treeElements(s.treeText), value, s.disabled)
            return hits.found && (kind === 'text' || !hits.disabled) ? s : undefined
          }
          // 읽을 때마다 orca의 요소 번호가 바뀐다. 에이전트가 보지 못한 번호로 바뀌지 않게 따로 읽는다.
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
        // 기다리는 동안 다시 읽었으면 같은 번호가 다른 요소일 수 있다.
        if (this.describe(g, q.action, window).print !== print) throw new LookupError(400, READ_AGAIN)
      }
      // 보내기 전에 지운다. 같은 허용으로 두 번 나가지 않는다.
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

  // 화면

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
    if (!p) throw new LookupError(404, '이미 끝난 부탁이다.')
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
    const what = front ? '창을 앞으로 가져오는 동작' : '조작'
    const next = !ok
      ? '다른 방법으로 이어 하지 않습니다.'
      : front
        ? '5분 안에 같은 명령을 다시 실행하면 한 번 쓸 수 있습니다.'
        : '하던 일을 이어서 합니다.'
    this.tellLater(session, key, `${flat(host)}의 ${flat(app.name)} ${what}을 ${ok ? '허용' : '거절'}했습니다. ${next}`)
  }

  /** 그 채팅의 허용과 부탁을 모두 끝낸다. 이미 보낸 동작은 되돌릴 수 없다. */
  stop(chat: Chat): void {
    const mine = (c: Chat) => chatKey(c) === chatKey(chat)
    for (const g of this.grants.values()) if (mine(g.chat)) this.stopped.set(g.key, false)
    for (const p of this.asks.values()) if (mine(p.ask.session)) this.stopped.set(p.key, false)
    this.end((x) => mine(x.chat), false)
    this.o.log(`앱 조작 멈춤: ${chat.hostId.slice(0, 8)} ${this.time()}`)
  }

  /** 거절을 허용으로 바꾼다. */
  permit(id: string): void {
    const d = [...this.denied.values()].find((x) => x.id === id)
    if (!d) throw new LookupError(404, '이미 끝난 거절이다.')
    this.free(d.key, d.at, d.app)
    this.denied.delete(d.key)
    this.grant(d)
    this.changed()
    this.tellLater(
      d.chat,
      d.key,
      `${flat(d.at.host)}의 ${flat(d.app.name)} 조작을 허용으로 바꿨습니다. 하던 일을 이어서 합니다.`,
    )
  }

  // 끝내기

  /** 그 기기의 채팅 목록이 바뀌었다. 닫힌 채팅의 것을 끝낸다. */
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

  /** 거절은 채팅이나 기기가 끝날 때만 잊는다. */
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
    // 명령이 끊겼다. 답이 왔더라도 이 요청으로는 아무것도 하지 않는다.
    signal.throwIfAborted()
    return p.outcome ?? 'waiting'
  }

  private tellLater(chat: Chat, key: string, text: string): void {
    clearTimeout(this.telling.get(key))
    const timer = setTimeout(() => {
      this.telling.delete(key)
      this.o.tell(chat, `[pitter] 사용자가 ${text}`).catch((e: unknown) => this.note(chat.hostId, '알림', e))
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

  // 대상 찾기

  /** 부른 채팅과 대상 기기. */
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
    if (why) throw refuse(`${found.app.name}은(는) 조작할 수 없는 앱이다. ${why}.`)
    const key = `${chatKey(chat)}\0${at.hostId}\0${found.app.id.toLowerCase()}`
    clearTimeout(this.telling.get(key))
    this.telling.delete(key)
    return { chat, at, conn, platform, found, key }
  }

  private async chat(me: string, caller: CliCaller): Promise<Chat> {
    const no = () => refuse('앱 조작은 Pitter나 orca의 열린 채팅에서 도는 에이전트만 쓸 수 있다.')
    const { hostId } = caller
    if (!hostId) throw no()
    const known = `${hostId}\0${me}`
    let sessionId = this.roots.get(known)
    if (sessionId === undefined) {
      sessionId = await this.o.root(hostId, me).catch((e: unknown) => {
        if (e instanceof OrcaRpcError && e.code === 'agent_unknown') throw no()
        this.note(hostId, '채팅 확인', e)
        throw new LookupError(502, '어느 채팅인지 확인하지 못했다. 다시 실행한다.')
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
      throw this.failed(at, '앱 목록', e)
    }
  }

  /** 이름이나 ID로 앱 하나를 정한다. 여럿에 맞으면 고르지 않는다. */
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
      throw new LookupError(400, `이름이 같은 앱이 여럿이다. ID로 지정한다: ${ids.map((a) => a.id).join(', ')}`)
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
      `실행 중인 앱에 없다: ${given}. 꺼진 앱은 ${platform === 'win32' ? '실행 파일의 전체 경로' : '번들 ID'}로 부탁한다.`,
    )
  }

  private pid(w: Work): string {
    const { pids, app } = w.found
    if (!pids.length) throw new NotYet(404, `${app.name}이(가) 꺼져 있다. pitter computer open으로 켠다.`)
    if (pids.length > 1)
      throw new LookupError(400, `같은 앱이 여럿 켜져 있다. --app에 쓸 값: ${pids.map((p) => `pid:${p}`).join(', ')}`)
    return `pid:${pids[0]}`
  }

  /** orca는 요소 번호를 session마다 따로 관리한다. */
  private target(w: Work, window: number | undefined): ComputerTarget {
    const session = createHash('sha256').update(chatKey(w.chat)).digest('hex').slice(0, 16)
    return { app: this.pid(w), session: `krill-${session}`, ...(window === undefined ? {} : { window }) }
  }

  // 허용 확인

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
    return refuse('이 앱을 쓸 허용이 없다(30분 동안 쓰지 않으면 끝난다). pitter computer use로 부탁한다.')
  }

  /** 한 앱은 한 채팅만 쓴다. */
  private free(key: string, at: At, app: ComputerAppRef): void {
    const taken = (k: string, x: { hostId: string; app: ComputerAppRef }) =>
      k !== key && x.hostId === at.hostId && same(x.app.id, app.id)
    if (
      [...this.grants.values()].some((g) => taken(g.key, { hostId: g.at.hostId, app: g.app })) ||
      [...this.asks.values()].some((p) => taken(p.key, p.ask))
    )
      throw refuse(`${at.host}의 ${app.name}은(는) 다른 채팅이 쓰고 있거나 먼저 부탁했다.`)
  }

  /** 허용이 살아 있을 때만 부르고, 그 앱의 답일 때만 돌려준다. */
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
        this.record(w, kind, mine ? ('verified' in r ? (r.verified ? '확인됨' : '확인 못 함') : '됨') : '다른 앱')
      if (!g.live) throw this.missing(w.key)
      if (!mine) {
        this.drop(g)
        this.changed()
        throw refuse(`답한 앱이 허용한 앱(${g.app.id})이 아니어서 허용을 끝냈다. 내용은 버렸다.`)
      }
      return r
    } catch (e) {
      // 동작했을 수 있으면 읽어 둔 요소 번호도 믿지 않는다.
      if (!READS.has(kind) && !computerNotSent(e)) g.seen.clear()
      if (e instanceof LookupError) throw e
      if (!quiet)
        this.record(w, kind, e instanceof OrcaRpcError ? e.code : e instanceof Error ? e.constructor.name : '실패')
      throw this.failed(w.at, kind, e, true)
    } finally {
      g.busy--
      g.used = this.now()
    }
  }

  private frontOk(g: Grant, print: string): boolean {
    return (g.fronts.get(print) ?? 0) > this.now()
  }

  /** 카드에 보일 대상과, 같은 동작인지 가릴 값. 요소 번호는 바뀌므로 종류와 이름으로 묶는다. */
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
    // 번호를 찾은 창에서 그 번호를 누르게 한다.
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

  // 오류와 기록

  private failed(at: At, what: string, e: unknown, recorded = false): LookupError {
    if (!recorded) this.note(at.hostId, what, e)
    const make = (status: 502 | 504 | 400 | 403, message: string) =>
      new LookupError(status, `${at.host}: ${message}`, e)
    if (e instanceof SendOutcomeUnknown || (recorded && e instanceof UnexpectedOrcaResponse && !READS.has(what)))
      return make(504, '처리됐는지 알 수 없다. 다시 보내지 말고 pitter computer read로 확인한다.')
    if (isRevoked(e)) return make(403, RECONNECT)
    if (!(e instanceof OrcaRpcError)) return make(502, reason(e))
    const maybe = READS.has(what) || computerNotSent(e) ? '' : ' 보냈을 수도 있으니 pitter computer read로 확인한다.'
    switch (e.code) {
      case 'app_not_found':
      case 'window_not_found':
      case 'window_stale':
        return new NotYet(404, `${at.host}: 앱이나 창이 없다.${maybe || ' pitter computer windows로 다시 본다.'}`, e)
      case 'screen_locked':
        return make(502, '화면이 잠겨 있다. 사용자가 그 기기를 깨워 잠금을 풀어야 한다.' + maybe)
      case 'permission_denied':
        return make(
          502,
          'orca에 필요한 권한이 없다. 사용자가 그 기기에서 orca computer permissions를 실행해야 한다.' + maybe,
        )
      case 'app_blocked':
        return make(403, '조작할 수 없는 앱이다.')
      case 'system_shortcut_blocked':
        return make(403, '앱이나 로그인을 끝내는 단축키는 쓸 수 없다. 메뉴나 단추를 쓰거나 사용자에게 부탁한다.')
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
    this.o.log(`앱 조작: ${w.at.hostId.slice(0, 8)} ${w.found.app.id} ${kind} ${result} ${this.time()}`)
  }

  /** 화면 글이 섞일 수 있는 원문은 남기지 않는다. */
  private note(hostId: string, what: string, e: unknown): void {
    const code = e instanceof OrcaRpcError ? ` ${e.method} ${e.code}` : ''
    this.o.log(
      `앱 조작 실패: ${hostId.slice(0, 8)}: ${what}: ${e instanceof Error ? e.constructor.name : typeof e}${code} ${this.time()}`,
    )
  }

  private time(): string {
    return new Date(this.now()).toISOString()
  }

  private now(): number {
    return (this.o.now ?? Date.now)()
  }
}

/** 아무것도 바꾸지 않는 호출. */
const READS = new Set(['read', 'windows', '앱 목록'])

/** Windows의 이름 자리에는 창 제목이 온다. 프로세스 이름만 쓴다. */
const refOf = (a: OrcaApp, platform: string): ComputerAppRef => ({
  id: a.id!,
  name: platform === 'win32' ? a.id! : a.name,
})

const launchOf = (g: Grant, platform: string) => {
  const launch = g.launch ?? (platform === 'win32' ? undefined : g.app.id)
  return launch ? { launch } : {}
}

/** orca의 안내에는 orca 명령을 쓰라는 문장이 있다. 허용을 우회하게 되므로 뺀다. */
const plain = (message: string) =>
  message
    .split(/(?<=[.;])\s+/)
    .filter((s) => !/restore-window|orca computer/i.test(s))
    .join(' ') || '실패했다.'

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
