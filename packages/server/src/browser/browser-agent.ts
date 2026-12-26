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
  /** 지금 화면을 잰다. */
  measure(size: DesignSize, focus: boolean, signal: AbortSignal): Promise<Measured>
  /** 조작하는 쪽을 바꾼다. */
  control(who: Operator): Promise<void>
  /** 원격 화면의 입력. */
  input(m: PageInput): void
  /** 사용자가 요소 하나를 고르게 한다. */
  pickOne(signal: AbortSignal, mouse?: Mouse): Promise<Picked | undefined>
  stepOne(step: BrowserPickStep): Promise<Picked | undefined>
  mark(marks: BrowserMark[]): Promise<void>
  /** 원격 화면에서 누른 자리의 요소와, 그 바깥이나 안의 요소. */
  pickAt(at: BrowserPickAt): Promise<PickedAt | undefined>
  stepAt(step: BrowserPickStep): Promise<PickedAt | undefined>
  dispose(): void
  /** 답을 기다리는 경고 창. */
  readonly waitingDialog?: { type: string; message: string } | undefined
}
export type Run = { id: string; spaceId: string; end(): void }

type Meta = { id: string; name: string; ticket?: string; me?: string }
/** 사용자가 답했는데 듣는 명령이 없는 공간. handoff: 조작을 마치고 돌려줬다, answer: 요청에 답했다. */
export type Resumed = Meta & { why: 'handoff' | 'answer' }
type Space = Meta & {
  /** sized: 이 실행이 크기를 바꾼 공간이나 페이지. */
  run?: { id: string; stop: AbortController; sized?: string }
  /** 끝나지 않은 동작 수와, 마지막으로 일한 시각. 쉬는 공간을 가릴 때 쓴다. */
  busy: number
  used: number
  /** 이 공간에서 지금까지 열린 새 창. 동작 결과에 담고 비운다. */
  popups: { opener: string; page: string }[]
  log: BrowserActivity[]
  state: 'agent' | 'waiting' | 'user'
  ask?: Ask
  /** 사용자의 답. 에이전트가 한 번 들으면 비운다. */
  answer?: CliBrowserWait['answer']
  denied?: BrowserAsk
  /** 에이전트가 끝내며 사용자에게 남긴 공간. */
  kept?: true
  /** 페이지를 맞춰 둘 쪽. 돌려줄 때는 state보다 먼저 바뀐다. */
  operator: Operator
  /** 원격 화면에서 가져갔다. */
  remote?: true
  /** 허용해서 로그인을 복사하는 중인 요청. */
  copying?: Ask
  /** 상태가 바뀌기를 기다리는 명령. */
  waiters: Set<() => void>
}
/** answer: 권한을 요청한 페이지에 답을 준다. 답 없이 끝나면 undefined. */
type Ask = BrowserAsk & { answer?: (allow: boolean | undefined) => void }
type Request<T = BrowserAsk> = T extends BrowserAsk ? Omit<T, 'id'> : never

/** 원격 화면에 파일을 묻고, 고른 파일을 이 컴퓨터에 둔 경로를 준다. */
export type AskFile = (pageId: string, f: { multiple?: boolean }) => Promise<string[] | undefined>
export type Answer = Extract<BrowserScreenInput, { type: 'answer' }>['value']
/** 드롭다운과 날짜에 온 답만 고른다. */
export const pickedOf = (v: Answer | undefined) =>
  typeof v === 'boolean' || (Array.isArray(v) && typeof v[0] === 'string')
    ? undefined
    : (v as string | number[] | undefined)
export type Prompt<T = BrowserPrompt> = T extends BrowserPrompt ? Omit<T, 'id'> : never

const SPACES_KEY = 'browser.spaces'
const IDLE_MS = 30 * 60_000
const SWEEP_MS = 60_000
const LOG_MAX = 500
/** 답하지 않는 페이지를 기다리는 한도. */
const CONTROL_MS = 3000
/** 에이전트가 wait로 듣거나 움직이기를 기다리는 시간. 넘으면 세션에 알린다. */
const RESUME_MS = 5000
/** 내린 페이지를 다시 열었을 때 결과에 적는 말. */
const REOPENED =
  '쉬는 동안 내렸던 페이지를 다시 열었다. 입력하던 내용은 사라졌고 요소 번호도 바뀌었다. snapshot으로 다시 읽는다.'

const PASSKEY = (from: string) =>
  `${from}에서 패스키나 보안 키를 기다린다. 대신할 수 없다. handoff로 사용자에게 부탁하거나 dismissDialog()로 취소한다.`

/** 에이전트 공간의 실행과 동작. 누가 언제 무엇을 해도 되는지는 여기서만 정한다. */
export class BrowserAgents {
  private readonly spaces = new Map<string, Space>()
  private readonly interrupted = new Map<string, Meta>()
  private readonly drivers = new Map<string, Promise<Driver>>()
  private readonly timer: NodeJS.Timeout
  private readonly attach: (cdp: Cdp, opts: AttachOptions) => Promise<Driver>
  private readonly now: () => number
  /** 원격 화면에 묻는다. 답 없이 끝나면 undefined. BrowserScreens가 넣는다. */
  prompt: (pageId: string, p: Prompt) => Promise<Answer | undefined> = async () => undefined
  /** 원격 화면에 잠깐 알린다. */
  file: AskFile = async () => undefined
  /** 곧 조작할 자리를 보는 화면에 알린다. 보는 화면이 없으면 undefined. BrowserScreens가 넣는다. */
  aim: (pageId: string, p: { x: number; y: number; press: boolean }) => Promise<void> | undefined = () => undefined

  constructor(
    private readonly opts: {
      browser: BrowserService
      store: { getSetting<T>(key: string, fallback: T): T; setSetting(key: string, value: unknown): void }
      attach?: (cdp: Cdp, opts: AttachOptions) => Promise<Driver>
      now?: () => number
      /** 공간에 보일 팀원 이름. */
      who?: (s: { me?: string; ticket?: string }) => string | undefined
      /** 공간을 만든 세션. */
      session?: (me: string | undefined) => BrowserSpaceView['session']
      /** 사용자의 답을 아무도 듣지 않았다. */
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
    // 바로 붙어야 새 창이 띄우는 경고 창을 놓치지 않고, 인쇄도 처음부터 막는다.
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

  /** 같은 티켓이나 같은 세션의 공간. 어느 쪽도 모르면 보여 주지 않는다. */
  list({ ticket, me }: { ticket?: string | undefined; me?: string | undefined }): CliBrowserSpace[] {
    // 키가 KRL-이던 때 저장한 공간과 옛 명령도 같은 티켓으로 찾도록 번호로 견준다.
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
        // 로그인하는 동안의 주소와 제목에는 사용자의 정보가 있을 수 있다.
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

  /** 스크립트 하나를 시작한다. end를 부르면 남은 동작이 들어가지 않는다. */
  start(id: string): Run {
    const s = this.mine(id)
    if (s.run)
      throw new BrowserError('busy', '이 공간에서 다른 스크립트가 실행 중이다. 끝난 뒤 다시 하거나 새 공간을 만든다.')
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
        // 사용자가 가져갔으면 크기는 이미 그쪽에 맞춰졌다.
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

  /** 실행 중인 공간의 페이지를 잰다. 스크립트가 아니라 UI 검사만 부른다. */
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

  /** 실행 중인 공간이나 그 안의 한 페이지의 크기를 바꾼다. 실행이 끝나면 원래대로 돌아간다. */
  setSize(runId: string, size: DesignSize, page?: string): void {
    const { s } = this.running(runId)
    const id = page === undefined ? s.id : this.page(s, page).id
    s.run!.sized = id
    this.opts.browser.resize(id, size)
  }

  private running(runId: string): { s: Space; signal: AbortSignal } {
    const s = [...this.spaces.values()].find((x) => x.run?.id === runId)
    if (!s) throw new BrowserError('run_ended', '이 실행은 이미 끝났다. 스크립트를 다시 실행한다.')
    const { signal } = s.run!.stop
    // 제어권이 바뀐 실행은 돌려받은 뒤에도 이어지지 않는다.
    signal.throwIfAborted()
    return { s, signal }
  }

  /**
   * 사용자가 공간을 가져온다. 하던 동작과 남은 동작이 바로 멈춘다.
   * remote: 맥의 Pitter 창이 아닌 화면에서 조작한다. 이미 가져왔으면 조작하는 곳만 바꾼다.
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

  /** 폰의 늦은 요청이 맥에서 하는 조작에 끼어들지 못하게 한다. */
  onlyRemote(id: string): void {
    if (this.spaces.get(id)?.state === 'user' && !this.remote(id))
      throw new BrowserError('elsewhere', `다른 화면에서 조작 중인 공간이다: ${id}`)
  }

  /** 사용자가 돌려준다. saveSite면 그 사이트의 로그인을 내 브라우저에 저장한다. */
  async giveBack(id: string, saveSite?: string): Promise<void> {
    const s = this.get(id)
    if (s.kept) throw new BrowserError('space_closed', '에이전트가 이미 일을 끝낸 공간이다.')
    if (s.state !== 'user') return
    const who = s.operator
    if (saveSite !== undefined) {
      if (!this.opts.browser.pagesOf(id).some((p) => siteOf(p.url) === saveSite))
        throw new BrowserError('bad_request', `지금 열린 페이지의 사이트가 아니다: ${saveSite}`)
      await this.opts.browser.copyLogin(id, 'me', saveSite)
    }
    // 저장하는 사이 다른 화면에서 가져갔으면 그쪽이 조작한다.
    if (this.spaces.get(id) !== s || s.operator !== who) return
    // 먼저 창에서 떼고, 보호를 다시 건 다음에 에이전트가 움직이게 한다.
    s.operator = 'agent'
    this.opts.browser.setControl(id, 'agent')
    await this.control(s)
    // 그사이 다른 화면에서 다시 가져갔으면 그쪽이 조작한다.
    if (this.spaces.get(id) !== s || s.operator !== 'agent') return
    s.answer = { kind: 'handoff' }
    this.change(s, 'agent')
    this.opts.browser.refresh()
    this.tellLater(s, 'handoff')
  }

  /** 승인 카드의 답. 화면에서 본 그 요청일 때만 듣는다. */
  async answer(id: string, askId: string, allow: boolean, remote = false): Promise<void> {
    const s = this.get(id)
    const { ask } = s
    const gone = () => new BrowserError('request_gone', '이미 끝났거나 바뀐 요청이다.')
    // 허용해서 복사하는 중이면 거절로 뒤집을 수 없다.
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

  /** 에이전트가 기다리지 않고 차례를 끝냈으면 답을 들을 명령이 없다. 잠시 보고 세션에 알린다. */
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

  /** 원격 화면에서 조작하는 중인지. */
  remote(id: string): boolean {
    const s = this.spaces.get(id)
    return s?.state === 'user' && s.operator === 'remote'
  }

  /** 원격 화면의 입력. 그 공간을 원격으로 조작하는 중이 아니면 버린다. */
  input(pageId: string, m: PageInput): void {
    const s = this.spaceOf(pageId)
    if (s && this.remote(s.id))
      void this.drivers.get(pageId)?.then(
        (d) => this.remote(s.id) && d.input(m),
        () => {},
      )
  }

  /** 맥의 Pitter 창에서 요소를 고를 수 있는 페이지: 내 탭과, 맥에서 조작하려고 가져온 공간의 페이지. */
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

  /** 원격으로 조작하는 공간의 페이지를 다루는 손. */
  async remoteHand(pageId: string): Promise<Pick<Driver, 'pickAt' | 'stepAt'>> {
    const s = this.spaceOf(pageId)
    if (!s || !this.remote(s.id)) throw new BrowserError('page_closed', `조작 중인 페이지가 아니다: ${pageId}`)
    return this.driver(pageId)
  }

  /** 페이지를 원격 화면의 크기로 바꾼다. */
  resize(id: string, size: { width: number; height: number }): void {
    if (this.remote(id)) this.opts.browser.resize(id, size)
  }

  /** 에이전트가 사용자에게 넘긴다. */
  handoff(id: string, reason: string): CliBrowserSpace {
    this.request(this.mine(id), { kind: 'handoff', reason })
    return this.space(id)
  }

  /** 에이전트가 사이트의 로그인을 부탁한다. 승인하기 전에는 아무것도 복사하지 않는다. */
  login(id: string, text: string): CliBrowserSpace {
    const site = parseSite(text)
    this.request(this.mine(id), { kind: 'login', site })
    return this.space(id)
  }

  /** 에이전트가 다시 움직일 수 있을 때까지 기다린다. 시간이 지나면 지금 상태를 준다. */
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

  /** 에이전트가 페이지를 남기고 끝낸다. 공간은 사용자의 것이 된다. */
  async keep(id: string): Promise<void> {
    const s = this.agents(id)
    s.kept = true
    await this.take(id)
    this.opts.browser.refresh()
  }

  /** 에이전트가 끝낸다. 사용자가 조작하는 중이면 끝내지 못한다. */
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

  /** 30분 동안 명령이 없던 공간의 페이지를 내린다. */
  sweep(): void {
    for (const s of this.spaces.values()) {
      if (s.state !== 'agent' || s.busy > 0 || this.now() - s.used < IDLE_MS) continue
      const awake = this.opts.browser.pagesOf(s.id).filter((p) => !p.sleeping)
      if (!awake.length) continue
      for (const p of awake) this.drop(p.id)
      this.opts.browser.sleepSpace(s.id)
    }
  }

  /** 앱을 끌 때. 열려 있던 공간은 다음에 "중단됨"으로 보인다. */
  async close(): Promise<void> {
    clearInterval(this.timer)
    for (const s of this.spaces.values()) s.run?.stop.abort()
    for (const id of this.drivers.keys()) this.drop(id)
  }

  /** 상태를 바꾸고 하던 실행을 멈춘다. 답하지 않은 요청은 답 없이 끝낸다. */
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

  /** 에이전트가 움직이는 중에 페이지가 권한을 요청하면 사용자에게 묻는다. 그 밖에는 답하지 않는다. */
  private permission(pageId: string, site: string, what: string[]): Promise<boolean | undefined> {
    const s = this.spaceOf(pageId)
    if (!s || s.state !== 'agent' || !s.run || s.run.stop.signal.aborted) return Promise.resolve(undefined)
    return new Promise((done) => this.request(s, { kind: 'permission', site, what }, done))
  }

  /** 열려 있는 모든 페이지를 사용자에게 넘기거나 돌려받는다. */
  private async control(s: Space): Promise<void> {
    const who = s.operator
    const all = this.opts.browser.pagesOf(s.id).map((p) =>
      // 늦게 붙은 페이지는 그때 조작하는 쪽에만 맞춘다.
      this.driver(p.id).then((d) => (s.operator === who ? d.control(who) : undefined)),
    )
    // 그사이 닫히거나 멈춘 페이지가 제어권을 붙잡지 않게 한다.
    let limit: NodeJS.Timeout | undefined
    await Promise.race([Promise.allSettled(all), new Promise((r) => (limit = setTimeout(r, CONTROL_MS)))])
    clearTimeout(limit)
  }

  /** 에이전트가 쓸 수 있는 공간. 사용자에게 남긴 공간은 이미 끝난 것이다. */
  private agents(id: string): Space {
    const s = this.get(id)
    if (s.kept) throw new BrowserError('space_closed', '끝내면서 사용자에게 남긴 공간이다. 새 공간을 만든다.')
    return s
  }

  /** 지금 에이전트가 움직일 수 있는 공간. 거절당한 일이 있으면 먼저 알린다. */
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
        ? `${denied.site} 로그인을 쓰는 것을`
        : denied.kind === 'permission'
          ? `${denied.site}의 권한 요청을`
          : '이어받는 것을'
    throw new BrowserError('denied', `사용자가 ${what} 거절했다. 다시 부탁하지 않는다. 공간은 계속 쓸 수 있다.`)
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
        // 열지 못한 페이지가 한도를 차지하지 않게 한다. 제어권이 바뀌어 멈춘 것이면 사용자가 볼 페이지다.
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
    // 패스키 요청은 크롬이라면 창으로 떴을 것이다. 에이전트는 취소만 할 수 있다.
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
          : new ActionError('run_ended', '실행이 끝나 남은 동작을 하지 않았다.')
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

  /** 새 창의 경고 창은 그 창을 연 페이지까지 멈춘다. 어디에 답해야 하는지 알린다. */
  private async dialogElsewhere(s: Space, pageId: string): Promise<ActionError | undefined> {
    for (const { id } of this.opts.browser.pagesOf(s.id)) {
      if (id === pageId) continue
      const d = await this.dialogOf(id)
      if (d)
        return new ActionError(
          'dialog_open',
          `${short(id)}에 ${d.type} 창이 떠 있어 이 페이지도 멈췄다: ${JSON.stringify(d.message)}. space.page('${short(id)}')의 acceptDialog()나 dismissDialog()로 답한다.`,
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
            // 글을 받는 창(prompt)은 받지 않는다.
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
      // 붙지 못했으면 다음 동작 때 다시 해 본다.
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
        ? 'Pitter가 꺼지면서 중단된 공간이다. 이어서 쓸 수 없으니 새 공간을 만든다.'
        : `닫혔거나 없는 공간이다: ${id}`,
    )
  }

  private find(s: Space, pageId: string): BrowserPage | undefined {
    return this.spaces.get(s.id) === s ? this.opts.browser.pagesOf(s.id).find((p) => p.id === pageId) : undefined
  }

  private page(s: Space, name: string): BrowserPage {
    const page = this.find(s, `${s.id}-${name}`)
    if (!page) throw new BrowserError('page_closed', `닫혔거나 없는 페이지다: ${name}`)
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
        `사용자가 이 공간을 조작하고 있다. pitter browser wait ${s.id}로 돌려받을 때까지 기다린다.`,
      )
    : new ActionError('waiting_approval', `사용자의 답을 기다리고 있다. pitter browser wait ${s.id}로 기다린다.`)
/** `sp_x-p1` → `p1`. 공간 id에도 `-`가 들어간다. */
const short = (pageId: string) => pageId.slice(pageId.lastIndexOf('-p') + 1)
