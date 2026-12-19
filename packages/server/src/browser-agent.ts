import { randomBytes } from 'node:crypto'
import { ActionError, PageDriver, type ActionResult, type Cdp } from '@krill/browser'
import type {
  BrowserActivity,
  BrowserPage,
  BrowserPageAction,
  BrowserReceipt,
  BrowserSpaceView,
  CliBrowserAct,
  CliBrowserCreate,
  CliBrowserResult,
  CliBrowserSpace,
} from '@krill/protocol'
import { BrowserError } from './browser-url.js'
import type { BrowserService } from './browser.js'

export type Driver = {
  run(action: BrowserPageAction, signal: AbortSignal): Promise<ActionResult>
  dispose(): void
  /** 답을 기다리는 경고 창. */
  readonly waitingDialog?: { type: string; message: string } | undefined
}
export type Run = { id: string; spaceId: string; end(): void }

type Meta = { id: string; name: string; ticket?: string; me?: string }
type Space = Meta & {
  run?: { id: string; stop: AbortController }
  /** 끝나지 않은 동작 수와, 마지막으로 일한 시각. 쉬는 공간을 가릴 때 쓴다. */
  busy: number
  used: number
  /** 이 공간에서 지금까지 열린 새 창. 동작 결과에 담고 비운다. */
  popups: { opener: string; page: string }[]
  log: BrowserActivity[]
}

const SPACES_KEY = 'browser.spaces'
const IDLE_MS = 30 * 60_000
const SWEEP_MS = 60_000
const LOG_MAX = 500
/** 내린 페이지를 다시 열었을 때 결과에 적는 말. */
const REOPENED =
  '쉬는 동안 내렸던 페이지를 다시 열었다. 입력하던 내용은 사라졌고 요소 번호도 바뀌었다. snapshot으로 다시 읽는다.'

/** 에이전트 공간의 실행과 동작. 누가 언제 무엇을 해도 되는지는 여기서만 정한다. */
export class BrowserAgents {
  private readonly spaces = new Map<string, Space>()
  private readonly interrupted = new Map<string, Meta>()
  private readonly drivers = new Map<string, Promise<Driver>>()
  private readonly timer: NodeJS.Timeout
  private readonly attach: (cdp: Cdp) => Promise<Driver>
  private readonly now: () => number

  constructor(
    private readonly opts: {
      browser: BrowserService
      store: { getSetting<T>(key: string, fallback: T): T; setSetting(key: string, value: unknown): void }
      attach?: (cdp: Cdp) => Promise<Driver>
      now?: () => number
      /** 공간에 보일 팀원 이름. */
      who?: (s: { me?: string; ticket?: string }) => string | undefined
    },
  ) {
    this.attach = opts.attach ?? ((cdp) => PageDriver.attach(cdp))
    this.now = opts.now ?? Date.now
    opts.browser.views = () => this.views()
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

  create({ name, ticket, me }: CliBrowserCreate): CliBrowserSpace {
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
    })
    this.save()
    this.opts.browser.refresh()
    return this.space(id)
  }

  /** 같은 티켓이나 같은 세션의 공간. 어느 쪽도 모르면 보여 주지 않는다. */
  list({ ticket, me }: { ticket?: string | undefined; me?: string | undefined }): CliBrowserSpace[] {
    const mine = (s: Meta) => (ticket ? s.ticket === ticket : !!me && s.me === me)
    return [
      ...[...this.spaces.values()].filter(mine).map((s) => this.space(s.id)),
      ...[...this.interrupted.values()].filter(mine).map((s) => this.ended(s)),
    ]
  }

  space(id: string): CliBrowserSpace {
    const s = this.get(id)
    return {
      ...common(s),
      state: 'agent',
      running: !!s.run,
      pages: this.opts.browser.pagesOf(id).map((p) => ({
        page: short(p.id),
        url: p.url,
        title: p.title,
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
    const s = this.get(id)
    if (s.run)
      throw new BrowserError('busy', '이 공간에서 다른 스크립트가 실행 중이다. 끝난 뒤 다시 하거나 새 공간을 만든다.')
    const run = { id: `run_${randomBytes(12).toString('base64url')}`, stop: new AbortController() }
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
        this.opts.browser.refresh()
      },
    }
  }

  async act(runId: string, input: CliBrowserAct): Promise<CliBrowserResult> {
    const s = [...this.spaces.values()].find((x) => x.run?.id === runId)
    if (!s) throw new BrowserError('run_ended', '이 실행은 이미 끝났다. 스크립트를 다시 실행한다.')
    const { signal } = s.run!.stop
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

  async finish(id: string): Promise<void> {
    if (this.interrupted.delete(id)) return this.opts.browser.refresh()
    const s = this.get(id)
    s.run?.stop.abort()
    this.spaces.delete(id)
    this.save()
    for (const p of this.opts.browser.pagesOf(id)) this.drop(p.id)
    await this.opts.browser.closeSpace(id)
  }

  /** 30분 동안 명령이 없던 공간의 페이지를 내린다. */
  sweep(): void {
    for (const s of this.spaces.values()) {
      if (s.busy > 0 || this.now() - s.used < IDLE_MS) continue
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
        // 열지 못한 페이지가 한도를 차지하지 않게 한다.
        if (this.spaces.get(s.id) === s && this.find(s, id)) {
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
    const notes: string[] = []
    if (page.sleeping) {
      this.opts.browser.wakePage(s.id, page.id)
      if (action.do !== 'goto' && page.url !== 'about:blank')
        await this.drive(s, page.id, { do: 'goto', url: page.url }, signal)
      notes.push(REOPENED)
    }
    const r = await this.drive(s, page.id, action, signal)
    const all = [...notes, ...(r.receipt.notes ?? [])]
    return { receipt: { ...r.receipt, ...(all.length ? { notes: all } : {}) } }
  }

  private async drive(s: Space, pageId: string, action: BrowserPageAction, signal: AbortSignal): Promise<ActionResult> {
    try {
      const driver = await this.driver(pageId)
      if (signal.aborted) throw new ActionError('run_ended', '실행이 끝나 남은 동작을 하지 않았다.')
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

  /** 새 창의 경고 창은 그 창을 연 페이지까지 멈춘다. 어디에 답해야 하는지 알린다. */
  private async dialogElsewhere(s: Space, pageId: string): Promise<ActionError | undefined> {
    for (const { id } of this.opts.browser.pagesOf(s.id)) {
      if (id === pageId) continue
      const d = (await this.drivers.get(id)?.catch(() => undefined))?.waitingDialog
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
      d = this.opts.browser.cdp(pageId).then((cdp) => this.attach(cdp))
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
        ? 'krill이 꺼지면서 중단된 공간이다. 이어서 쓸 수 없으니 새 공간을 만든다.'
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
      return { ...common(m), ...(who ? { who } : {}) }
    }
    return [
      ...[...this.spaces.values()].map((s): BrowserSpaceView => {
        const last = s.log.at(-1)
        return {
          ...view(s),
          state: 'agent',
          running: !!s.run,
          pages: this.opts.browser.pagesOf(s.id),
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
/** `sp_x-p1` → `p1`. 공간 id에도 `-`가 들어간다. */
const short = (pageId: string) => pageId.slice(pageId.lastIndexOf('-p') + 1)
