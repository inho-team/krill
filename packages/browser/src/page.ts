import type {
  BrowserMark,
  BrowserPageAction,
  BrowserPick,
  BrowserPickStep,
  BrowserReceipt,
  DesignSize,
  Measured,
} from '@pitter/protocol'
import type { Cdp } from './cdp.js'
import { ActionError } from './errors.js'
import { Frames, type FrameRef, type Page } from './frames.js'
import {
  CHECK_FILL,
  FOCUS,
  guard,
  IS_FILE,
  ON_DROPDOWN,
  PREPARE_FILL,
  PROBE,
  QUERY,
  SELECT,
  setGuard,
} from './in-page.js'
import { parseKeys } from './keys.js'
import { measurePage, type Probe } from './measure.js'
import { pickAt, stepAt, type PickedAt } from './pick-at.js'
import { markElements, pickElement, stepElement, type Mouse, type Picked } from './pick.js'
import {
  parsePick,
  PICK_CALL,
  PICK_WATCH,
  PICK_WORLD,
  pickAnswer,
  RemoteInput,
  type Operator,
  type PageInput,
} from './remote.js'
import { parseTarget, type Target } from './target.js'
import { describe, findRole, findText, hasText, render, type AxNode, type FrameInput, type Hit } from './tree.js'

type Ref = FrameRef & { node: number }
type Point = { x: number; y: number }
export type ActionResult = { receipt: BrowserReceipt; /** 마지막으로 누른 자리. */ point?: Point }
type Run = { signal: AbortSignal; deadline: number; notes: string[]; point?: Point }
type Dialog = { type: string; message: string }
export type AttachOptions = {
  /** 처음에 조작하는 쪽(가져온 공간의 새 창은 사용자다). */
  who?: Operator
  /** 사용자가 조작하는 동안 뜬 경고 창을 사용자에게 묻는다. 답 없이 끝나면 undefined이고 창은 그대로 둔다. */
  onDialog?: (d: Dialog) => Promise<boolean | undefined>
  /** 원격 화면에서 누른 드롭다운·날짜 등을 그 화면에서 고르게 한다. 취소하면 undefined. */
  onPick?: (p: BrowserPick) => Promise<string | number[] | undefined>
  /** 에이전트가 곧 조작할 자리. 보는 화면의 커서가 닿을 때까지 기다린 뒤에 조작한다. */
  onAim?: (p: { x: number; y: number; press: boolean }) => Promise<void> | undefined
  /**
   * 원격 화면이 조작하는 동안 페이지가 파일을 달라고 했다. 넣을 파일의 경로를 준다. 취소하면 undefined.
   * 파일 칸이 아닌 것(파일 시스템 API)에는 넣을 수 없어 multiple이 없다.
   */
  onFile?: (p: { multiple?: boolean }) => Promise<string[] | undefined>
}
type Problem = { error?: string; by?: string; use?: string; options?: string[] }

const ACTION_MS = 10_000
const LOAD_MS = 30_000
const EVALUATE_MS = 5000
const MEASURE_MS = 30_000
const SNAPSHOT_MAX = 12_000
const RESULT_MAX = 200_000
const FULL_HEIGHT_MAX = 10_000
/** 멈춘 페이지가 제어권 전환을 붙잡지 못하게 한다. */
const CONTROL_MS = 3000
const WORLD = 'krill'

const NO_SHOT = /Unable to capture/
const SHOT_TRIES = 4

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
/** 이 요소나 문서가 이미 없다. 이름으로 찾은 것이면 다시 찾는다. */
class Gone extends Error {}
class DialogOpened extends Error {}
const GONE =
  /No node|not find node|does not belong|Cannot find context|not found|detached|No frame|Session with given id|navigated|context was destroyed/i

const stale = () => new ActionError('stale_ref', '페이지가 바뀌어 이 번호를 쓸 수 없다. snapshot으로 다시 읽는다.')

/** 페이지 하나를 읽고 조작한다. 누가 조작해도 되는지는 부르는 쪽이 정한다. */
export class PageDriver {
  private readonly frames: Frames
  private readonly refs = new Map<number, Ref>()
  private readonly numbers = new Map<string, number>()
  private readonly worlds = new Map<string, number>()
  private readonly offs: (() => void)[]
  private main = { loader: '', dom: true, loaded: true, going: false }
  private mainFrame = ''
  private dialog: (Dialog & { sessionId: string | undefined }) | undefined
  private readonly waiting = new Set<(e: Error) => void>()
  private started: Promise<void> | undefined
  private chooser = false
  private drag: unknown
  private queue: Promise<unknown> = Promise.resolve()
  private lastRef = 0
  private who: Operator
  private picking: { stop: AbortController; done: Promise<unknown> } | undefined
  /** 세션마다 넣어 둔 보호 코드와 고르개 감시. */
  private readonly scripts = new Map<string | undefined, string>()
  private readonly picks = new Map<string | undefined, string>()
  private readonly remote: RemoteInput

  private constructor(
    private readonly cdp: Cdp,
    private readonly opts: AttachOptions,
  ) {
    this.who = opts.who ?? 'agent'
    this.remote = new RemoteInput(cdp)
    this.frames = new Frames(cdp, (s, open) => this.prepare(s, open))
    this.offs = [cdp.on((method, p, sessionId) => this.onEvent(method, p, sessionId)), () => this.frames.dispose()]
  }

  static async attach(cdp: Cdp, opts: AttachOptions = {}): Promise<PageDriver> {
    const d = new PageDriver(cdp, opts)
    d.begin().catch(() => {})
    return d
  }

  /** 경고 창에 답하기 전에는 끝나지 않을 수 있어, 붙는 일을 기다리는 쪽은 첫 동작이다. 실패하면 다시 한다. */
  private begin(): Promise<void> {
    this.started ??= (async () => {
      await this.frames.start()
      const [top] = await this.frames.list(undefined)
      this.mainFrame = top!.id
      this.main.loader = top!.loaderId
      // 새 창은 이미 열린 문서에 붙는다.
      await this.cdp.send('Runtime.evaluate', { expression: guard(this.who !== 'user') })
    })().catch((e: unknown) => {
      this.started = undefined
      throw e
    })
    return this.started
  }

  /** 답을 기다리는 경고 창. */
  get waitingDialog(): Dialog | undefined {
    return this.dialog
  }

  dispose(): void {
    this.picking?.stop.abort()
    for (const off of this.offs) off()
    this.interrupt(new ActionError('page_closed', '페이지가 닫혔다.'))
  }

  /** 한 페이지의 동작은 차례로 한다. */
  run(action: BrowserPageAction, signal: AbortSignal): Promise<ActionResult> {
    const next = this.queue.then(() => this.perform(action, signal))
    this.queue = next.catch(() => {})
    return next
  }

  /** 지금 화면의 글자·바탕·크기와, focus면 Tab으로 옮긴 겉모습까지 잰다. size는 이미 맞춰 둔 크기다. */
  measure(size: DesignSize, focus: boolean, signal: AbortSignal): Promise<Measured> {
    const next = this.queue.then(() => this.gauge(size, focus, signal))
    this.queue = next.catch(() => {})
    return next
  }

  /**
   * 조작하는 쪽을 바꾼다. 맥에서 조작하는 동안에는 드롭다운, 파일 선택, 경고 창이 일반 브라우저처럼 뜬다.
   * 원격이면 맥에 띄우지 않고 그 화면에 묻는다. 돌려받으면 그사이 페이지가 바뀌었으므로 예전 번호를 모두 버린다.
   */
  async control(who: Operator): Promise<void> {
    if (this.who === 'remote') this.remote.release()
    this.picking?.stop.abort()
    this.who = who
    this.refs.clear()
    this.numbers.clear()
    if (who !== 'agent') this.ask()
    const change = async () => {
      await this.begin()
      await Promise.all(
        this.frames.sessions().map((s) =>
          this.protect(s, true).catch((e: unknown) => {
            // 바꾸는 사이 사라진 iframe은 건너뛴다.
            if (s === undefined) throw e
          }),
        ),
      )
    }
    const work = change()
    work.catch(() => {})
    await Promise.race([work, sleep(CONTROL_MS)])
  }

  /** 사용자가 요소 하나를 고르게 한다. 취소하거나 조작하는 쪽이 바뀌면 undefined. */
  async pickOne(signal: AbortSignal, mouse?: Mouse): Promise<Picked | undefined> {
    const old = this.picking
    old?.stop.abort()
    const stop = new AbortController()
    // 앞의 고르기가 검사를 다 끈 다음에 켠다.
    const work = (old?.done ?? Promise.resolve()).then(async () => {
      await this.begin()
      return pickElement(this.cdp, this.frames, AbortSignal.any([signal, stop.signal]), mouse)
    })
    const mine = { stop, done: work.catch(() => {}) }
    this.picking = mine
    try {
      return await work
    } finally {
      if (this.picking === mine) this.picking = undefined
    }
  }

  async stepOne(step: BrowserPickStep): Promise<Picked | undefined> {
    await this.begin()
    return stepElement(this.cdp, this.frames, step)
  }

  /** 원격 화면에서 누른 자리(0..1)의 요소. */
  async pickAt(at: { x: number; y: number }): Promise<PickedAt | undefined> {
    await this.begin()
    return pickAt(this.cdp, this.frames, at)
  }

  async stepAt(step: BrowserPickStep): Promise<PickedAt | undefined> {
    await this.begin()
    return stepAt(this.cdp, this.frames, step)
  }

  async mark(marks: BrowserMark[]): Promise<void> {
    await this.begin()
    await markElements(this.cdp, this.frames, marks)
  }

  /** 원격 화면의 입력. 원격이 조작할 때만 듣는다. */
  input(m: PageInput): void {
    if (this.who === 'remote') this.remote.send(m)
  }

  private async prepare(sessionId: string | undefined, open: boolean): Promise<void> {
    const send = (m: string) => this.cdp.send(m, {}, sessionId)
    await Promise.all([send('Page.enable'), send('DOM.enable'), this.protect(sessionId, open && this.who === 'remote')])
  }

  /** 지금 조작하는 쪽에 맞춰 보호를 켜거나 끈다. open이면 이미 열린 문서에도 적용한다. */
  private async protect(sessionId: string | undefined, open: boolean): Promise<void> {
    const on = this.who !== 'user'
    const remote = this.who === 'remote'
    const send = (m: string, p: object = {}) => this.cdp.send(m, p, sessionId)
    const old = this.scripts.get(sessionId)
    const pick = this.picks.get(sessionId)
    this.picks.delete(sessionId)
    // Runtime을 켜야 새로 생기는 실행 환경에도 이름이 들어간다.
    if (remote) {
      await send('Runtime.enable')
      await send('Runtime.addBinding', { name: PICK_CALL, executionContextName: PICK_WORLD })
    } else if (pick !== undefined) await send('Runtime.disable')
    await Promise.all([
      send('Page.setInterceptFileChooserDialog', { enabled: on }),
      send('Emulation.setFocusEmulationEnabled', { enabled: on }),
      send('Page.addScriptToEvaluateOnNewDocument', { source: guard(on) }).then(({ identifier }) =>
        this.scripts.set(sessionId, identifier),
      ),
      old === undefined ? undefined : send('Page.removeScriptToEvaluateOnNewDocument', { identifier: old }),
      pick === undefined ? undefined : send('Page.removeScriptToEvaluateOnNewDocument', { identifier: pick }),
      remote
        ? send('Page.addScriptToEvaluateOnNewDocument', { source: PICK_WATCH, worldName: PICK_WORLD }).then(
            ({ identifier }) => this.picks.set(sessionId, identifier),
          )
        : undefined,
    ])
    if (!open) return
    for (const f of await this.frames.list(sessionId)) {
      const evaluate = async (worldName: string, expression: string) => {
        const { executionContextId: contextId } = await send('Page.createIsolatedWorld', { frameId: f.id, worldName })
        await send('Runtime.evaluate', { expression, contextId })
      }
      await evaluate(WORLD, setGuard(on))
      if (remote) await evaluate(PICK_WORLD, PICK_WATCH)
    }
  }

  /** 떠 있는 경고 창을 사용자에게 묻고 답한다. */
  private ask(): void {
    const d = this.dialog
    if (!d) return
    void (this.opts.onDialog?.({ type: d.type, message: d.message }) ?? Promise.resolve(false))
      .catch(() => false)
      .then(async (accept) => {
        // 묻는 사이 닫힌 창이면 할 일이 없다.
        if (accept === undefined || this.dialog !== d) return
        this.dialog = undefined
        await this.cdp.send('Page.handleJavaScriptDialog', { accept }, d.sessionId)
      })
      .catch(() => {})
  }

  /** 원격 화면에서 고르게 하고, 고른 값을 누른 문서에 넣는다. */
  private pick(payload: string, contextId: number, sessionId: string | undefined): void {
    const p = parsePick(payload)
    if (!p) return
    void (this.opts.onPick?.(p) ?? Promise.resolve(undefined))
      .then(async (value) => {
        if (value === undefined || this.who !== 'remote') return
        await this.cdp.send('Runtime.evaluate', { expression: pickAnswer(value), contextId }, sessionId)
      })
      .catch(() => {})
  }

  /** 원격 화면에서 고른 파일을 누른 파일 칸에 넣는다. */
  private give(node: number | undefined, multiple: boolean, sessionId: string | undefined): void {
    void (this.opts.onFile?.(node === undefined ? {} : { multiple }) ?? Promise.resolve(undefined))
      .then(async (files) => {
        if (!files?.length || node === undefined || this.who !== 'remote') return
        await this.cdp.send('DOM.setFileInputFiles', { files, backendNodeId: node }, sessionId)
      })
      .catch(() => {})
  }

  // oxlint-disable-next-line typescript/no-explicit-any
  private onEvent(method: string, p: any, sessionId: string | undefined): void {
    const top = sessionId === undefined
    switch (method) {
      case 'Page.javascriptDialogOpening':
        this.dialog = { type: p.type, message: String(p.message).slice(0, 500), sessionId }
        if (this.who !== 'agent') this.ask()
        return this.interrupt(new DialogOpened())
      case 'Page.javascriptDialogClosed':
        this.dialog = undefined
        return
      case 'Page.fileChooserOpened':
        this.chooser = true
        if (this.who === 'remote') this.give(p.backendNodeId, p.mode === 'selectMultiple', sessionId)
        return
      case 'Runtime.bindingCalled':
        if (this.who === 'remote' && p.name === PICK_CALL) this.pick(String(p.payload), p.executionContextId, sessionId)
        return
      case 'Input.dragIntercepted':
        this.drag = p.data
        return
      case 'Page.frameStartedNavigating':
        if (top && p.frameId === this.mainFrame && !/sameDocument/i.test(String(p.navigationType)))
          this.main.going = true
        return
      case 'Page.frameNavigated':
        this.worlds.delete(p.frame.id)
        if (top && !p.frame.parentId) {
          this.mainFrame = p.frame.id
          this.main = { loader: p.frame.loaderId, dom: false, loaded: false, going: false }
        }
        return
      case 'Page.domContentEventFired':
        if (top) this.main.dom = true
        return
      case 'Page.loadEventFired':
        if (top) this.main.dom = this.main.loaded = true
        return
      case 'Page.frameStoppedLoading':
        // 받기로 바뀌었거나 실패한 이동도 여기서 끝난다.
        if (top && p.frameId === this.mainFrame) this.main = { ...this.main, dom: true, loaded: true, going: false }
        return
    }
  }

  private interrupt(e: Error): void {
    for (const reject of this.waiting) reject(e)
  }

  /** 경고 창이 뜨거나, 실행이 끝나거나, 시간이 지나면 기다리지 않는다. */
  private async race<T>(run: Run, work: Promise<T>): Promise<T> {
    work.catch(() => {})
    this.check(run)
    let reject!: (e: Error) => void
    const stop = new Promise<never>((_r, j) => (reject = j))
    const timer = setTimeout(
      () => reject(new ActionError('timeout', '시간 안에 끝나지 않았다.')),
      run.deadline - Date.now(),
    )
    const ended = () => reject(this.ended(run))
    run.signal.addEventListener('abort', ended)
    this.waiting.add(reject)
    try {
      return await Promise.race([work, stop])
    } finally {
      clearTimeout(timer)
      run.signal.removeEventListener('abort', ended)
      this.waiting.delete(reject)
    }
  }

  private ended(run: Run): ActionError {
    const why: unknown = run.signal.reason
    return why instanceof ActionError ? why : new ActionError('run_ended', '실행이 끝나 남은 동작을 하지 않았다.')
  }

  private check(run: Run): void {
    if (run.signal.aborted) throw this.ended(run)
    if (Date.now() >= run.deadline) throw new ActionError('timeout', '시간 안에 끝나지 않았다.')
  }

  // oxlint-disable-next-line typescript/no-explicit-any
  private async call(run: Run, method: string, params: object = {}, sessionId?: string): Promise<any> {
    // 멈춘 뒤에는 보내지도 않는다.
    this.check(run)
    try {
      return await this.race(run, this.cdp.send(method, params, sessionId))
    } catch (e) {
      if (!(e instanceof ActionError) && !(e instanceof DialogOpened) && GONE.test((e as Error).message))
        throw new Gone((e as Error).message)
      throw e
    }
  }

  private async pause(run: Run, ms: number): Promise<void> {
    await this.race(run, sleep(ms))
  }

  private async perform(action: BrowserPageAction, signal: AbortSignal): Promise<ActionResult> {
    const loads = action.do === 'goto' || action.do === 'back' || action.do === 'reload'
    const ms = ('timeout' in action && action.timeout) || (loads ? LOAD_MS : ACTION_MS)
    const run: Run = { signal, deadline: Date.now() + ms, notes: [] }
    this.check(run)
    if (action.do === 'dialog') return { receipt: await this.answer(run, action) }
    await this.ready(run)
    this.chooser = false
    let value: unknown
    try {
      value = await this.perform1(run, action)
    } catch (e) {
      if (e instanceof Gone) throw stale()
      if (!(e instanceof DialogOpened)) throw e
      const open = this.dialog as { type: string; message: string } | undefined
      if (/^(wait|eval|snap|screen)/.test(action.do))
        throw new ActionError('dialog_open', `${open?.type} 창이 떴다: ${JSON.stringify(open?.message)}. 먼저 답한다.`)
    }
    if (this.chooser) run.notes.push('페이지가 파일 선택 창을 열려고 했다. 파일은 upload로 넣는다.')
    const d = this.dialog as { type: string; message: string } | undefined
    return {
      receipt: {
        ...(value === undefined ? {} : { value }),
        ...(run.notes.length ? { notes: run.notes } : {}),
        ...(d ? { dialog: { type: d.type, message: d.message } } : {}),
      },
      ...(run.point ? { point: run.point } : {}),
    }
  }

  /** 페이지에 붙고, 답을 기다리는 창이 없는지 본다. */
  private async ready(run: Run): Promise<void> {
    // 붙는 동안 뜬 창도 동작을 시작하기 전이므로 같은 오류로 알린다.
    if (!this.dialog)
      await this.race(run, this.begin()).catch((e: unknown) => {
        if (!(e instanceof DialogOpened) && !this.dialog) throw e
      })
    if (this.dialog)
      throw new ActionError(
        'dialog_open',
        `${this.dialog.type} 창이 떠 있다: ${JSON.stringify(this.dialog.message)}. acceptDialog()나 dismissDialog()로 먼저 답한다.`,
      )
  }

  private async perform1(run: Run, a: Exclude<BrowserPageAction, { do: 'dialog' }>): Promise<unknown> {
    switch (a.do) {
      case 'goto':
        return this.goto(run, a.url)
      case 'reload':
        this.main = { ...this.main, loaded: false, going: true }
        await this.call(run, 'Page.reload')
        return this.loaded(run)
      case 'back': {
        const h = await this.call(run, 'Page.getNavigationHistory')
        const to = h.entries[h.currentIndex - 1]
        if (!to) throw new ActionError('not_actionable', '뒤로 갈 페이지가 없다.')
        await this.call(run, 'Page.navigateToHistoryEntry', { entryId: to.id })
        return this.settle(run)
      }
      case 'click': {
        const at = await this.aimed(run, a.target, 'click')
        await this.mouse(run, 'mouseMoved', at)
        for (let n = 1; n <= (a.count ?? 1); n++) {
          const o = { button: a.button ?? 'left', clickCount: n }
          try {
            await this.mouse(run, 'mousePressed', at, o)
            await this.mouse(run, 'mouseReleased', at, o)
          } catch (e) {
            this.letGo(o.button)
            throw e
          }
        }
        return this.settle(run)
      }
      case 'hover':
        await this.mouse(run, 'mouseMoved', await this.aimed(run, a.target))
        return this.settle(run)
      case 'fill':
        await this.fill(run, a.target, a.text)
        return this.settle(run)
      case 'press': {
        const { text, ...key } = parseKeys(a.keys)
        if (a.target) await this.onElement(run, a.target, FOCUS)
        if (/^( |ArrowUp|ArrowDown|F4)$/.test(key.key)) {
          const r = await this.call(run, 'Runtime.evaluate', { expression: ON_DROPDOWN, returnByValue: true })
          if (r.result.value) throw new ActionError('not_actionable', '드롭다운의 항목은 키 대신 select로 고른다.')
        }
        await this.call(run, 'Input.dispatchKeyEvent', {
          type: text ? 'keyDown' : 'rawKeyDown',
          ...key,
          ...(text ? { text } : {}),
        })
        await this.call(run, 'Input.dispatchKeyEvent', { type: 'keyUp', ...key, commands: undefined })
        return this.settle(run)
      }
      case 'select':
        await this.onElement(run, a.target, SELECT, [a.values])
        return this.settle(run)
      case 'scroll':
        return this.scroll(run, a)
      case 'drag':
        return this.dragTo(run, a.from, a.to)
      case 'upload':
        return this.upload(run, a.target, a.paths)
      case 'waitForText':
        return this.until(
          run,
          a.gone ? `글자가 사라지지 않았다: ${a.text}` : `글자가 나타나지 않았다: ${a.text}`,
          async () => {
            return hasText((await this.read(run)).root, a.text) !== (a.gone ?? false)
          },
        )
      case 'waitForSelector': {
        const t = parseTarget(a.target)
        return this.until(
          run,
          a.gone ? `요소가 사라지지 않았다: ${a.target}` : `요소가 나타나지 않았다: ${a.target}`,
          async () => {
            const shown = await this.shown(run, t)
            return shown !== (a.gone ?? false)
          },
        )
      }
      case 'waitForURL':
        return this.until(run, `주소가 바뀌지 않았다: ${a.url}`, async () => {
          const [top] = await this.race(run, this.frames.list(undefined))
          return top!.url.includes(a.url) && this.main.dom && !this.main.going
        })
      case 'evaluate':
        return this.evaluate(run, a.code)
      case 'screenshot':
        return this.screenshot(run, a.full ?? false)
      case 'snapshot':
        return this.snapshot(run, a)
    }
  }

  private async gauge(size: DesignSize, focus: boolean, signal: AbortSignal): Promise<Measured> {
    const run: Run = { signal, deadline: Date.now() + MEASURE_MS, notes: [] }
    await this.ready(run)
    type Send = (method: string, params: object) => ReturnType<Cdp['send']>
    const using = (send: Send, world: () => Promise<number>): Pick<Probe, 'evaluate' | 'media'> => ({
      evaluate: async (expression) => {
        const contextId = await world()
        const r = await send('Runtime.evaluate', { expression, contextId, awaitPromise: true, returnByValue: true })
        if (r.exceptionDetails)
          throw new Error(`화면을 재지 못했다: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`)
        return r.result.value
      },
      media: async (features) => void (await send('Emulation.setEmulatedMedia', { features })),
    })
    const top = () => ({ sessionId: undefined, frameId: this.mainFrame, loaderId: this.main.loader })
    try {
      return await measurePage(
        {
          ...using(
            (m, p) => this.call(run, m, p),
            () => this.world(run, top()),
          ),
          tab: async (back) => {
            const key = parseKeys(back ? 'Shift+Tab' : 'Tab')
            await this.call(run, 'Input.dispatchKeyEvent', { type: 'rawKeyDown', ...key })
            await this.call(run, 'Input.dispatchKeyEvent', { type: 'keyUp', ...key })
          },
          pause: (ms) => this.pause(run, ms),
          cleanup: async (undo) => {
            const raw = using(
              (m, p) => this.cdp.send(m, p),
              async () => this.worlds.get(this.mainFrame) ?? 0,
            )
            // 경고 창이 뜬 페이지는 답하지 않는다. 명령은 보내 두고 오래 붙잡히지 않는다.
            await Promise.race([undo(raw).catch(() => {}), sleep(CONTROL_MS)])
          },
          gone: (e) => e instanceof Gone,
        },
        size,
        focus,
      )
    } catch (e) {
      if (e instanceof Gone) throw new ActionError('navigation_failed', '재는 사이에 페이지가 바뀌었다. 다시 잰다.')
      const d = this.dialog as Dialog | undefined
      if (e instanceof DialogOpened)
        throw new ActionError('dialog_open', `${d?.type} 창이 떴다: ${JSON.stringify(d?.message)}. 먼저 답한다.`)
      throw e
    }
  }

  private async answer(run: Run, a: { accept: boolean; text?: string | undefined }): Promise<BrowserReceipt> {
    const d = this.dialog
    if (!d) throw new ActionError('not_found', '떠 있는 경고 창이 없다.')
    this.dialog = undefined
    await this.call(
      run,
      'Page.handleJavaScriptDialog',
      { accept: a.accept, ...(a.text === undefined ? {} : { promptText: a.text }) },
      d.sessionId,
    )
    try {
      await this.settle(run)
    } catch (e) {
      if (!(e instanceof DialogOpened)) throw e
    }
    const next = this.dialog as { type: string; message: string } | undefined
    return next ? { dialog: { type: next.type, message: next.message } } : {}
  }

  private async goto(run: Run, url: string): Promise<void> {
    this.main = { ...this.main, loaded: false, dom: false, going: true }
    const r = await this.call(run, 'Page.navigate', { url })
    if (r.errorText === 'net::ERR_ABORTED') {
      this.main = { ...this.main, loaded: true, dom: true, going: false }
      run.notes.push('이동하지 않았다. 파일을 받는 주소이거나 이동이 취소됐다.')
      return
    }
    if (r.errorText) {
      this.main = { ...this.main, loaded: true, dom: true, going: false }
      throw new ActionError('navigation_failed', `열지 못했다: ${r.errorText}`)
    }
    // 같은 문서 안의 이동(#)에는 읽기가 없다.
    if (!r.loaderId) {
      this.main = { ...this.main, loaded: true, dom: true, going: false }
      return
    }
    await this.loaded(run)
  }

  /** 다 읽을 때까지 기다린다. 화면이 준비됐으면 늦는 그림 때문에 실패하지 않는다. */
  private async loaded(run: Run): Promise<void> {
    while (this.main.going || !this.main.loaded) {
      if (Date.now() > run.deadline - 100) {
        if (!this.main.dom || this.main.going) throw new ActionError('timeout', '페이지가 시간 안에 열리지 않았다.')
        run.notes.push('페이지를 아직 다 읽지 못했다.')
        return
      }
      await this.pause(run, 50)
    }
    await this.paint(run)
  }

  /** 첫 화면을 그리기 전의 입력은 사라지므로 한 번 그리게 한다. */
  private async paint(run: Run): Promise<void> {
    await this.capture(run, { format: 'jpeg', quality: 1 }).catch((e: Error) => {
      // 끝내 찍지 못해도 페이지는 이미 열렸다.
      if (!NO_SHOT.test(e.message)) throw e
    })
  }

  /** 여러 페이지가 한꺼번에 뜰 때는 잠깐 찍지 못하기도 한다. 조금 뒤 다시 찍는다. */
  private async capture(run: Run, params: object): Promise<string> {
    for (let left = SHOT_TRIES - 1; ; left--) {
      try {
        return (await this.call(run, 'Page.captureScreenshot', params)).data
      } catch (e) {
        if (left <= 0 || !NO_SHOT.test((e as Error).message)) throw e
        await this.pause(run, 100)
      }
    }
  }

  /** 동작으로 시작된 이동이 있으면 새 문서를 읽을 수 있을 때까지 기다린다. */
  private async settle(run: Run): Promise<void> {
    const loader = this.main.loader
    // 동작이 시간을 거의 다 썼어도 이동은 따로 기다린다.
    const wait: Run = { ...run, deadline: Math.max(run.deadline, Date.now() + 2000) }
    await this.pause(wait, 60)
    while (this.main.going || !this.main.dom) {
      if (Date.now() > wait.deadline - 100) {
        run.notes.push('이동이 아직 끝나지 않았다.')
        return
      }
      await this.pause(wait, 50)
    }
    if (this.main.loader !== loader) await this.paint(wait)
  }

  private async until(run: Run, message: string, ok: () => Promise<boolean>): Promise<void> {
    for (;;) {
      try {
        if (await ok()) return
      } catch (e) {
        if (!(e instanceof Gone) && !(e instanceof ActionError && e.code === 'timeout')) throw e
      }
      if (Date.now() > run.deadline - 150)
        throw new ActionError('timeout', `${message}. snapshot으로 지금 화면을 본다.`)
      await this.pause(run, 150)
    }
  }

  private async read(run: Run): Promise<Page> {
    try {
      return await this.race(run, this.frames.read())
    } catch (e) {
      if (e instanceof ActionError || e instanceof DialogOpened) throw e
      throw new Gone((e as Error).message)
    }
  }

  private number(page: Page, frame: FrameInput, node: AxNode): number {
    const at = page.frames.get(frame)!
    const key = `${at.sessionId ?? ''}/${at.frameId}/${at.loaderId}/${node.backendDOMNodeId}`
    let n = this.numbers.get(key)
    if (n === undefined) {
      n = ++this.lastRef
      this.numbers.set(key, n)
      this.refs.set(n, { ...at, node: node.backendDOMNodeId! })
    }
    return n
  }

  private async snapshot(run: Run, a: Extract<BrowserPageAction, { do: 'snapshot' }>): Promise<string> {
    const within = a.within ? await this.one(run, parseTarget(a.within)) : undefined
    let page: Page | undefined
    // 읽는 사이 이동하면 새 문서를 다시 읽는다.
    while (!page)
      try {
        page = await this.read(run)
      } catch (e) {
        if (!(e instanceof Gone)) throw e
        await this.pause(run, 100)
      }
    const p = page
    const at = within && [...p.frames].find(([, r]) => r.frameId === within.frameId && r.loaderId === within.loaderId)
    if (within && !at?.[0].nodes.some((n) => n.backendDOMNodeId === within.node)) throw stale()
    return render(p.root, {
      ref: (f, n) => this.number(p, f, n),
      max: a.max ?? SNAPSHOT_MAX,
      full: a.full || !!within,
      ...(a.interactive ? { interactive: true } : {}),
      ...(within && at ? { within: { frame: at[0], node: within.node } } : {}),
    }).text
  }

  /** 대상에 맞는 요소를 모두 찾는다. */
  private async find(run: Run, t: Exclude<Target, { by: 'ref' }>): Promise<{ ref: Ref; label: string }[]> {
    if (t.by === 'css') return this.query(run, t.css)
    const page = await this.read(run)
    const hits = t.by === 'role' ? findRole(page.root, t.role, t.name) : findText(page.root, t.text)
    return hits.map((h: Hit) => ({
      ref: { ...page.frames.get(h.frame)!, node: h.node.backendDOMNodeId! },
      label: `@${this.number(page, h.frame, h.node)} ${describe(h)}`,
    }))
  }

  private async query(run: Run, css: string): Promise<{ ref: Ref; label: string }[]> {
    const out: { ref: Ref; label: string }[] = []
    for (const sessionId of this.frames.sessions()) {
      try {
        for (const f of await this.race(run, this.frames.list(sessionId))) {
          const at: FrameRef = { sessionId, frameId: f.id, loaderId: f.loaderId }
          const expression = `(${QUERY})(${JSON.stringify(css)})`
          const r = await this.call(
            run,
            'Runtime.evaluate',
            { expression, contextId: await this.world(run, at) },
            sessionId,
          )
          if (r.exceptionDetails) throw new ActionError('bad_request', `잘못된 CSS 선택자다: ${css.slice(0, 200)}`)
          const { result } = await this.call(
            run,
            'Runtime.getProperties',
            { objectId: r.result.objectId, ownProperties: true },
            sessionId,
          )
          for (const p of result) {
            if (!/^\d+$/.test(p.name) || !p.value?.objectId) continue
            const { node } = await this.call(run, 'DOM.describeNode', { objectId: p.value.objectId }, sessionId)
            out.push({ ref: { ...at, node: node.backendNodeId }, label: String(p.value.description ?? node.nodeName) })
          }
        }
      } catch (e) {
        if (sessionId === undefined || !(e instanceof Gone)) throw e
      }
    }
    return out
  }

  /** 하나만 찾는다. 없으면 나타날 때까지 기다리고, 여럿이면 고르지 않는다. */
  private async one(run: Run, t: Target): Promise<Ref> {
    if (t.by === 'ref') {
      const ref = this.refs.get(t.ref)
      if (!ref) throw new ActionError('stale_ref', `@${t.ref} 번호가 없다. snapshot으로 다시 읽는다.`)
      if (!this.frames.has(ref.sessionId)) throw stale()
      const frames = await this.race(run, this.frames.list(ref.sessionId)).catch((e: unknown) => {
        if (e instanceof ActionError || e instanceof DialogOpened) throw e
        throw stale()
      })
      if (!frames.some((f) => f.id === ref.frameId && f.loaderId === ref.loaderId)) throw stale()
      return ref
    }
    for (;;) {
      let hits: { ref: Ref; label: string }[] = []
      try {
        hits = await this.find(run, t)
      } catch (e) {
        if (!(e instanceof Gone)) throw e
      }
      if (hits.length === 1) return hits[0]!.ref
      if (hits.length > 1)
        throw new ActionError(
          'ambiguous',
          `맞는 요소가 ${hits.length}개다: ${hits
            .slice(0, 8)
            .map((h) => h.label)
            .join(', ')}. 번호(@3)나 더 좁은 대상을 쓴다.`,
        )
      if (Date.now() > run.deadline - 250)
        throw new ActionError('not_found', `요소를 찾지 못했다: ${targetText(t)}. snapshot으로 지금 화면을 본다.`)
      await this.pause(run, 200)
    }
  }

  private async shown(run: Run, t: Target): Promise<boolean> {
    let refs: Ref[]
    try {
      refs = t.by === 'ref' ? [await this.one(run, t)] : (await this.find(run, t)).map((h) => h.ref)
    } catch (e) {
      if (e instanceof Gone || (e instanceof ActionError && e.code === 'stale_ref')) return false
      throw e
    }
    for (const ref of refs) {
      const r = (await this.apply(run, ref, PROBE, [false]).catch((e: unknown) => {
        if (e instanceof Gone) return { error: 'detached' }
        throw e
      })) as Problem
      if (!r.error || r.error === 'outside' || r.error === 'disabled') return true
    }
    return false
  }

  /** 페이지의 코드와 섞이지 않는 실행 환경. */
  private async world(run: Run, at: FrameRef): Promise<number> {
    const known = this.worlds.get(at.frameId)
    if (known !== undefined) return known
    const r = await this.call(run, 'Page.createIsolatedWorld', { frameId: at.frameId, worldName: WORLD }, at.sessionId)
    this.worlds.set(at.frameId, r.executionContextId)
    return r.executionContextId
  }

  private async apply(run: Run, ref: Ref, fn: string, args: unknown[] = []): Promise<unknown> {
    const executionContextId = await this.world(run, ref)
    let object
    try {
      ;({ object } = await this.call(
        run,
        'DOM.resolveNode',
        { backendNodeId: ref.node, executionContextId },
        ref.sessionId,
      ))
    } catch (e) {
      // 문서가 바뀌었으면 실행 환경도 새로 만들어야 한다.
      if (e instanceof Gone) this.worlds.delete(ref.frameId)
      throw e
    }
    const r = await this.call(
      run,
      'Runtime.callFunctionOn',
      {
        functionDeclaration: fn,
        objectId: object.objectId,
        arguments: args.map((value) => ({ value })),
        returnByValue: true,
      },
      ref.sessionId,
    )
    if (r.exceptionDetails)
      throw new Error(`페이지 안 함수가 실패했다: ${r.exceptionDetails.exception?.description ?? ''}`)
    return r.result.value
  }

  /** 대상에서 함수를 돌린다. 꺼져 있으면 켜질 때까지 기다린다. */
  private async onElement(
    run: Run,
    target: string,
    fn: string,
    args: unknown[] = [],
  ): Promise<{ ref: Ref; value: Record<string, unknown> }> {
    const t = parseTarget(target)
    for (;;) {
      const ref = await this.one(run, t)
      let value: Problem
      try {
        value = (await this.apply(run, ref, fn, args)) as Problem
      } catch (e) {
        if (!(e instanceof Gone)) throw e
        value = { error: 'detached' }
      }
      if (!value.error) return { ref, value: value as Record<string, unknown> }
      await this.retry(run, t, value)
    }
  }

  /** 기다리면 될 문제인지 본다. 아니면 이유를 알린다. */
  private async retry(run: Run, t: Target, p: Problem): Promise<void> {
    const fail = (m: string) => new ActionError('not_actionable', `${targetText(t)}: ${m}`)
    if (p.error === 'detached' && t.by === 'ref') throw stale()
    if (p.error === 'use') throw fail(`이 요소에는 ${p.use}을 쓴다.`)
    if (p.error === 'value') throw fail('이 칸이 받지 않는 값이다. 날짜는 2026-12-31, 시간은 13:30처럼 적는다.')
    if (p.error === 'focus') throw fail('초점을 받지 않는 요소다. 안쪽의 입력 칸이나 버튼을 고른다.')
    if (p.error === 'single') throw fail('하나만 고를 수 있다.')
    if (p.error === 'option')
      throw new ActionError('not_found', `${targetText(t)}: 그런 항목이 없다. 있는 것: ${p.options!.join(', ')}`)
    if (Date.now() > run.deadline - 150) {
      const why: Record<string, string> = {
        disabled: '꺼져 있다.',
        hidden: '화면에 보이지 않는다.',
        outside: '화면 안으로 스크롤되지 않는다.',
        covered: `다른 요소가 덮고 있다(${p.by ?? ''}).`,
        moving: '계속 움직인다.',
        detached: '자꾸 사라진다.',
      }
      throw fail(why[p.error!] ?? p.error!)
    }
    await this.pause(run, 100)
  }

  /** 대상을 화면 안으로 옮기고, 멈춘 뒤 누를 자리를 맨 위 페이지 좌표로 준다. */
  private async point(run: Run, target: string, hit: boolean | 'click' = true): Promise<Point> {
    const t = parseTarget(target)
    let last: Point | undefined
    for (;;) {
      const ref = await this.one(run, t)
      let p: Problem & { x?: number; y?: number } = { error: 'detached' }
      let at: Point | undefined
      try {
        await this.call(run, 'DOM.scrollIntoViewIfNeeded', { backendNodeId: ref.node }, ref.sessionId).catch(
          (e: unknown) => {
            // 상자가 없는 요소는 아래에서 이유를 가린다.
            if (e instanceof Gone || e instanceof ActionError || e instanceof DialogOpened) throw e
          },
        )
        p = (await this.apply(run, ref, PROBE, [hit])) as typeof p
        if (!p.error) {
          const top = await this.toTop(run, ref, { x: p.x!, y: p.y! }, !!hit)
          if (top) at = top
          else p = { error: 'covered', by: 'iframe 밖의 요소' }
        }
      } catch (e) {
        if (!(e instanceof Gone)) throw e
      }
      if (at) {
        if (last && Math.abs(last.x - at.x) < 1 && Math.abs(last.y - at.y) < 1) return (run.point = at)
        last = at
        if (Date.now() > run.deadline - 150) await this.retry(run, t, { error: 'moving' })
        await this.pause(run, 30)
        continue
      }
      last = undefined
      await this.retry(run, t, p)
    }
  }

  /** 세션의 그 자리에 무엇이 있는지. 같은 프로세스의 iframe 안까지 본다. */
  private async hit(run: Run, sessionId: string | undefined, p: Point): Promise<{ node?: number; frameId?: string }> {
    const m = await this.call(run, 'Page.getLayoutMetrics', {}, sessionId)
    const { pageX, pageY } = m.cssLayoutViewport
    const at = { x: Math.round(p.x + pageX), y: Math.round(p.y + pageY), includeUserAgentShadowDOM: false }
    const r = await this.call(run, 'DOM.getNodeForLocation', at, sessionId).catch((e: unknown) => {
      // 그 자리에 아무것도 없다.
      if (e instanceof Gone) return {}
      throw e
    })
    return { node: r.backendNodeId, frameId: r.frameId }
  }

  /** 요소 안의 자리(왼쪽 위 기준)를 맨 위 페이지 좌표로 바꾼다. iframe을 다른 것이 덮었으면 주지 않는다. */
  private async toTop(run: Run, ref: Ref, inside: Point, hit: boolean): Promise<Point | undefined> {
    const { object } = await this.call(run, 'DOM.resolveNode', { backendNodeId: ref.node }, ref.sessionId)
    const el = await this.call(
      run,
      'Runtime.callFunctionOn',
      {
        functionDeclaration: 'function () { return this.nodeType === 1 ? this : this.parentElement }',
        objectId: object.objectId,
      },
      ref.sessionId,
    )
    const { model } = await this.call(run, 'DOM.getBoxModel', { objectId: el.result.objectId }, ref.sessionId)
    const b: number[] = model.border
    let x = Math.min(b[0]!, b[2]!, b[4]!, b[6]!) + inside.x
    let y = Math.min(b[1]!, b[3]!, b[5]!, b[7]!) + inside.y
    // 자기 문서 안의 가림은 이미 봤다.
    if (hit && ref.frameId !== this.mainFrame && (await this.hit(run, ref.sessionId, { x, y })).frameId !== ref.frameId)
      return undefined
    for (let s = ref.sessionId; s !== undefined;) {
      const parent = this.frames.parent(s)
      const [top] = await this.race(run, this.frames.list(s))
      const owner = await this.call(run, 'DOM.getFrameOwner', { frameId: top!.id }, parent)
      const box = await this.call(run, 'DOM.getBoxModel', { backendNodeId: owner.backendNodeId }, parent)
      x += box.model.content[0]
      y += box.model.content[1]
      if (hit && (await this.hit(run, parent, { x, y })).node !== owner.backendNodeId) return undefined
      s = parent
    }
    return { x, y }
  }

  /** 조작할 자리를 찾아 보는 화면에 알리고, 커서가 닿기를 기다린 뒤의 자리를 준다. */
  private async aimed(run: Run, target: string, hit?: boolean | 'click'): Promise<Point> {
    const at = await this.point(run, target, hit)
    const shown = this.opts.onAim?.({ ...at, press: hit === 'click' })
    if (!shown) return at
    const from = Date.now()
    await this.race(run, shown)
    // 보여 주느라 쓴 시간은 동작의 제한에 넣지 않는다.
    run.deadline += Date.now() - from
    return this.point(run, target, hit)
  }

  private async mouse(
    run: Run,
    type: string,
    at: Point,
    o: { button?: string; clickCount?: number; buttons?: number } = {},
  ) {
    const buttons = o.buttons ?? (type === 'mousePressed' ? (o.button === 'right' ? 2 : 1) : 0)
    await this.call(run, 'Input.dispatchMouseEvent', { type, ...at, ...o, buttons })
  }

  /** 누른 채로 남기지 않는다. 화면 밖에서 놓으므로 클릭이나 놓기가 되지 않는다. */
  private letGo(button: string): void {
    const up = { type: 'mouseReleased', x: -1, y: -1, button, buttons: 0, clickCount: 1 }
    void this.cdp.send('Input.dispatchMouseEvent', up).catch(() => {})
  }

  private async fill(run: Run, target: string, text: string): Promise<void> {
    run.point = await this.aimed(run, target, false)
    const { ref, value } = await this.onElement(run, target, PREPARE_FILL, [text])
    if (value.done) return
    if (text !== '') await this.call(run, 'Input.insertText', { text })
    else if (!value.empty) {
      const { text: _t, ...key } = parseKeys('Delete')
      await this.call(run, 'Input.dispatchKeyEvent', { type: 'rawKeyDown', ...key })
      await this.call(run, 'Input.dispatchKeyEvent', { type: 'keyUp', ...key })
    }
    // 적자마자 이동하는 칸이면 확인할 것이 없다.
    const got = await this.apply(run, ref, CHECK_FILL, [text]).catch((e: unknown) => {
      if (e instanceof Gone) return 'ok'
      throw e
    })
    if (got === 'empty') throw new ActionError('not_actionable', `${target}: 글이 들어가지 않았다.`)
    if (got === 'differs') run.notes.push('칸의 값이 적은 글과 다르다. 페이지가 글을 고쳤거나 길이를 제한했다.')
  }

  private async scroll(
    run: Run,
    a: { target?: string | undefined; dx?: number | undefined; dy?: number | undefined },
  ): Promise<void> {
    const size = await this.call(run, 'Page.getLayoutMetrics')
    const view = { w: size.cssLayoutViewport.clientWidth, h: size.cssLayoutViewport.clientHeight }
    const at = a.target ? await this.point(run, a.target, false) : { x: view.w / 2, y: view.h / 2 }
    if (a.target && a.dx === undefined && a.dy === undefined) return
    const deltaX = a.dx ?? 0
    const deltaY = a.dy ?? (a.dx === undefined ? Math.round(view.h * 0.8) : 0)
    await this.call(run, 'Input.dispatchMouseEvent', { type: 'mouseWheel', ...at, deltaX, deltaY })
    await this.pause(run, 200)
  }

  private async dragTo(run: Run, from: string, to: string): Promise<void> {
    // 끌기 전에 놓을 자리가 있는지 본다.
    await this.one(run, parseTarget(to))
    const a = await this.aimed(run, from, 'click')
    this.drag = undefined
    await this.call(run, 'Input.setInterceptDrags', { enabled: true })
    const held = { button: 'left', buttons: 1 }
    let down = false
    let b = a
    try {
      await this.mouse(run, 'mouseMoved', a)
      await this.mouse(run, 'mousePressed', a, { button: 'left', clickCount: 1 })
      down = true
      for (const d of [3, 8]) await this.mouse(run, 'mouseMoved', { x: a.x + d, y: a.y + d }, held)
      await this.pause(run, 50)
      b = await this.aimed(run, to, false)
      const data = this.drag as object | undefined
      if (data) {
        for (const type of ['dragEnter', 'dragOver', 'drop'])
          await this.call(run, 'Input.dispatchDragEvent', { type, ...b, data })
      } else
        for (let i = 1; i <= 8; i++)
          await this.mouse(run, 'mouseMoved', { x: a.x + ((b.x - a.x) * i) / 8, y: a.y + ((b.y - a.y) * i) / 8 }, held)
      await this.mouse(run, 'mouseReleased', b, { button: 'left', clickCount: 1 })
      down = false
    } finally {
      if (down) this.letGo('left')
      void this.cdp.send('Input.setInterceptDrags', { enabled: false }).catch(() => {})
    }
    return this.settle(run)
  }

  private async upload(run: Run, target: string, files: string[]): Promise<void> {
    const { ref, value } = await this.onElement(run, target, IS_FILE)
    if (files.length > 1 && !value.multiple) throw new ActionError('not_actionable', `${target}: 파일을 하나만 받는다.`)
    await this.call(run, 'DOM.setFileInputFiles', { files, backendNodeId: ref.node }, ref.sessionId)
    return this.settle(run)
  }

  /** 값을 읽기만 한다. 페이지를 바꾸는 코드는 Chromium이 거절한다. */
  private async evaluate(run: Run, code: string): Promise<unknown> {
    const r = await this.call(run, 'Runtime.evaluate', {
      expression: code,
      throwOnSideEffect: true,
      returnByValue: true,
      timeout: EVALUATE_MS,
    })
    if (r.exceptionDetails) {
      const why = String(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
      if (/side-effect/i.test(why))
        throw new ActionError(
          'script_error',
          'evaluate는 값을 읽는 데만 쓴다. 페이지를 바꾸거나 기다리는 코드는 실행하지 않는다. click, fill 같은 동작을 쓴다.',
        )
      throw new ActionError('script_error', `evaluate 실패: ${why.slice(0, 500)}`)
    }
    const value = r.result.value ?? null
    if ((JSON.stringify(value) ?? '').length > RESULT_MAX)
      throw new ActionError('script_error', `결과가 너무 크다(${RESULT_MAX}자까지). 필요한 값만 고른다.`)
    return value
  }

  private async screenshot(run: Run, full: boolean): Promise<string> {
    const m = full ? await this.call(run, 'Page.getLayoutMetrics') : undefined
    const height = m ? Math.min(m.cssContentSize.height, FULL_HEIGHT_MAX) : 0
    if (m && m.cssContentSize.height > height) run.notes.push(`위에서 ${height}px까지만 담았다.`)
    return this.capture(run, {
      format: 'png',
      ...(m
        ? { captureBeyondViewport: true, clip: { x: 0, y: 0, width: m.cssContentSize.width, height, scale: 1 } }
        : {}),
    })
  }
}

const targetText = (t: Target) =>
  t.by === 'ref'
    ? `@${t.ref}`
    : t.by === 'css'
      ? `css ${t.css}`
      : t.by === 'text'
        ? `text ${JSON.stringify(t.text)}`
        : `${t.role}${t.name ? ` ${JSON.stringify(t.name)}` : ''}`
