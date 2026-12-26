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
export type ActionResult = { receipt: BrowserReceipt; /** Where it last clicked. */ point?: Point }
type Run = { signal: AbortSignal; deadline: number; notes: string[]; point?: Point }
type Dialog = { type: string; message: string }
export type AttachOptions = {
  /** Who is in control at first (the user, for a new window in a space the user took over). */
  who?: Operator
  /** Asks the user about a dialog that opens while the user is in control. If it ends without an answer, undefined, and the dialog stays. */
  onDialog?: (d: Dialog) => Promise<boolean | undefined>
  /** Lets a dropdown, date picker and so on that was tapped on a remote screen be answered on that screen. undefined if canceled. */
  onPick?: (p: BrowserPick) => Promise<string | number[] | undefined>
  /** Where the agent is about to act. The action waits until the cursor on the watching screen gets there. */
  onAim?: (p: { x: number; y: number; press: boolean }) => Promise<void> | undefined
  /**
   * The page asked for a file while a remote screen is in control. Returns the paths of the files to put in. undefined if canceled.
   * Requests that are not from a file field (File System API) cannot be filled, so they have no multiple.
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
/** Keeps a frozen page from blocking a change of control. */
const CONTROL_MS = 3000
const WORLD = 'krill'

const NO_SHOT = /Unable to capture/
const SHOT_TRIES = 4

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
/** This element or document is gone. If it was found by name, look for it again. */
class Gone extends Error {}
class DialogOpened extends Error {}
const GONE =
  /No node|not find node|does not belong|Cannot find context|not found|detached|No frame|Session with given id|navigated|context was destroyed/i

const stale = () =>
  new ActionError('stale_ref', 'The page changed, so this ref cannot be used. Read it again with snapshot.')

/** Reads and operates one page. The caller decides who may operate it. */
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
  /** The guard code and picker watch injected into each session. */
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

  /** It may not finish until a dialog is answered, so the first action is what waits for attaching. Tries again if it fails. */
  private begin(): Promise<void> {
    this.started ??= (async () => {
      await this.frames.start()
      const [top] = await this.frames.list(undefined)
      this.mainFrame = top!.id
      this.main.loader = top!.loaderId
      // A new window is attached to a document that is already open.
      await this.cdp.send('Runtime.evaluate', { expression: guard(this.who !== 'user') })
    })().catch((e: unknown) => {
      this.started = undefined
      throw e
    })
    return this.started
  }

  /** The dialog waiting for an answer. */
  get waitingDialog(): Dialog | undefined {
    return this.dialog
  }

  dispose(): void {
    this.picking?.stop.abort()
    for (const off of this.offs) off()
    this.interrupt(new ActionError('page_closed', 'The page was closed.'))
  }

  /** Actions on one page run one after another. */
  run(action: BrowserPageAction, signal: AbortSignal): Promise<ActionResult> {
    const next = this.queue.then(() => this.perform(action, signal))
    this.queue = next.catch(() => {})
    return next
  }

  /** Measures text, backgrounds and sizes on the current screen and, with focus, the looks while moving with Tab. size is the size already set. */
  measure(size: DesignSize, focus: boolean, signal: AbortSignal): Promise<Measured> {
    const next = this.queue.then(() => this.gauge(size, focus, signal))
    this.queue = next.catch(() => {})
    return next
  }

  /**
   * Changes who is in control. While control is on the Mac, dropdowns, file pickers and dialogs open as in a normal browser.
   * For a remote, they do not open on the Mac and that screen is asked. When control returns, the page has changed, so all old refs are dropped.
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
            // Skip iframes that disappeared during the change.
            if (s === undefined) throw e
          }),
        ),
      )
    }
    const work = change()
    work.catch(() => {})
    await Promise.race([work, sleep(CONTROL_MS)])
  }

  /** Lets the user pick one element. undefined if canceled or if control changes. */
  async pickOne(signal: AbortSignal, mouse?: Mouse): Promise<Picked | undefined> {
    const old = this.picking
    old?.stop.abort()
    const stop = new AbortController()
    // Turn inspection on only after the previous pick has fully turned it off.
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

  /** The element at the spot (0..1) tapped on a remote screen. */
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

  /** Input from a remote screen. Listens only while the remote is in control. */
  input(m: PageInput): void {
    if (this.who === 'remote') this.remote.send(m)
  }

  private async prepare(sessionId: string | undefined, open: boolean): Promise<void> {
    const send = (m: string) => this.cdp.send(m, {}, sessionId)
    await Promise.all([send('Page.enable'), send('DOM.enable'), this.protect(sessionId, open && this.who === 'remote')])
  }

  /** Turns the guard on or off to match who is in control. With open, also applies to documents that are already open. */
  private async protect(sessionId: string | undefined, open: boolean): Promise<void> {
    const on = this.who !== 'user'
    const remote = this.who === 'remote'
    const send = (m: string, p: object = {}) => this.cdp.send(m, p, sessionId)
    const old = this.scripts.get(sessionId)
    const pick = this.picks.get(sessionId)
    this.picks.delete(sessionId)
    // Runtime must be enabled for the name to reach worlds created later.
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

  /** Asks the user about the open dialog and answers it. */
  private ask(): void {
    const d = this.dialog
    if (!d) return
    void (this.opts.onDialog?.({ type: d.type, message: d.message }) ?? Promise.resolve(false))
      .catch(() => false)
      .then(async (accept) => {
        // If the dialog was closed while asking, there is nothing to do.
        if (accept === undefined || this.dialog !== d) return
        this.dialog = undefined
        await this.cdp.send('Page.handleJavaScriptDialog', { accept }, d.sessionId)
      })
      .catch(() => {})
  }

  /** Lets the remote screen choose, and puts the chosen value into the document that was tapped. */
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

  /** Puts the files chosen on the remote screen into the file field that was tapped. */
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
        // Navigations that turned into downloads or failed also end here.
        if (top && p.frameId === this.mainFrame) this.main = { ...this.main, dom: true, loaded: true, going: false }
        return
    }
  }

  private interrupt(e: Error): void {
    for (const reject of this.waiting) reject(e)
  }

  /** Stops waiting when a dialog opens, the run ends or time runs out. */
  private async race<T>(run: Run, work: Promise<T>): Promise<T> {
    work.catch(() => {})
    this.check(run)
    let reject!: (e: Error) => void
    const stop = new Promise<never>((_r, j) => (reject = j))
    const timer = setTimeout(
      () => reject(new ActionError('timeout', 'It did not finish in time.')),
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
    return why instanceof ActionError
      ? why
      : new ActionError('run_ended', 'The run ended, so the remaining actions were not done.')
  }

  private check(run: Run): void {
    if (run.signal.aborted) throw this.ended(run)
    if (Date.now() >= run.deadline) throw new ActionError('timeout', 'It did not finish in time.')
  }

  // oxlint-disable-next-line typescript/no-explicit-any
  private async call(run: Run, method: string, params: object = {}, sessionId?: string): Promise<any> {
    // After a stop, do not even send.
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
        throw new ActionError(
          'dialog_open',
          `${open?.type} dialog opened: ${JSON.stringify(open?.message)}. Answer it first.`,
        )
    }
    if (this.chooser) run.notes.push('The page tried to open a file picker. Use upload to add files.')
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

  /** Attaches to the page and checks that no dialog is waiting for an answer. */
  private async ready(run: Run): Promise<void> {
    // A dialog that opened while attaching is also before the action starts, so report it with the same error.
    if (!this.dialog)
      await this.race(run, this.begin()).catch((e: unknown) => {
        if (!(e instanceof DialogOpened) && !this.dialog) throw e
      })
    if (this.dialog)
      throw new ActionError(
        'dialog_open',
        `${this.dialog.type} dialog is open: ${JSON.stringify(this.dialog.message)}. Answer it first with acceptDialog() or dismissDialog().`,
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
        if (!to) throw new ActionError('not_actionable', 'There is no page to go back to.')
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
          if (r.result.value)
            throw new ActionError('not_actionable', 'Choose dropdown items with select, not with keys.')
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
          a.gone ? `The text did not disappear: ${a.text}` : `The text did not appear: ${a.text}`,
          async () => {
            return hasText((await this.read(run)).root, a.text) !== (a.gone ?? false)
          },
        )
      case 'waitForSelector': {
        const t = parseTarget(a.target)
        return this.until(
          run,
          a.gone ? `The element did not disappear: ${a.target}` : `The element did not appear: ${a.target}`,
          async () => {
            const shown = await this.shown(run, t)
            return shown !== (a.gone ?? false)
          },
        )
      }
      case 'waitForURL':
        return this.until(run, `The address did not change: ${a.url}`, async () => {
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
          throw new Error(
            `Could not measure the screen: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`,
          )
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
            // A page with an open dialog does not answer. Send the command and do not get stuck for long.
            await Promise.race([undo(raw).catch(() => {}), sleep(CONTROL_MS)])
          },
          gone: (e) => e instanceof Gone,
        },
        size,
        focus,
      )
    } catch (e) {
      if (e instanceof Gone)
        throw new ActionError('navigation_failed', 'The page changed while measuring. Measure it again.')
      const d = this.dialog as Dialog | undefined
      if (e instanceof DialogOpened)
        throw new ActionError(
          'dialog_open',
          `${d?.type} dialog opened: ${JSON.stringify(d?.message)}. Answer it first.`,
        )
      throw e
    }
  }

  private async answer(run: Run, a: { accept: boolean; text?: string | undefined }): Promise<BrowserReceipt> {
    const d = this.dialog
    if (!d) throw new ActionError('not_found', 'No dialog is open.')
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
      run.notes.push('It did not navigate. The address downloads a file, or the navigation was canceled.')
      return
    }
    if (r.errorText) {
      this.main = { ...this.main, loaded: true, dom: true, going: false }
      throw new ActionError('navigation_failed', `Could not open it: ${r.errorText}`)
    }
    // A move within the same document (#) has no load.
    if (!r.loaderId) {
      this.main = { ...this.main, loaded: true, dom: true, going: false }
      return
    }
    await this.loaded(run)
  }

  /** Waits until everything is loaded. If the screen is ready, slow images do not make it fail. */
  private async loaded(run: Run): Promise<void> {
    while (this.main.going || !this.main.loaded) {
      if (Date.now() > run.deadline - 100) {
        if (!this.main.dom || this.main.going) throw new ActionError('timeout', 'The page did not open in time.')
        run.notes.push('The page has not fully loaded yet.')
        return
      }
      await this.pause(run, 50)
    }
    await this.paint(run)
  }

  /** Input before the first paint is lost, so make it paint once. */
  private async paint(run: Run): Promise<void> {
    await this.capture(run, { format: 'jpeg', quality: 1 }).catch((e: Error) => {
      // Even if the capture never succeeds, the page is already open.
      if (!NO_SHOT.test(e.message)) throw e
    })
  }

  /** When several pages open at once, captures may fail for a moment. Try again a little later. */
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

  /** If the action started a navigation, waits until the new document can be read. */
  private async settle(run: Run): Promise<void> {
    const loader = this.main.loader
    // Even if the action used up almost all of its time, the navigation gets its own wait.
    const wait: Run = { ...run, deadline: Math.max(run.deadline, Date.now() + 2000) }
    await this.pause(wait, 60)
    while (this.main.going || !this.main.dom) {
      if (Date.now() > wait.deadline - 100) {
        run.notes.push('The navigation has not finished yet.')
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
        throw new ActionError('timeout', `${message}. Look at the current screen with snapshot.`)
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
    // If it navigates while reading, read the new document again.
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

  /** Finds all elements that match the target. */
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
          if (r.exceptionDetails) throw new ActionError('bad_request', `Invalid CSS selector: ${css.slice(0, 200)}`)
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

  /** Finds exactly one. If there is none, waits until it appears. If there are several, does not choose. */
  private async one(run: Run, t: Target): Promise<Ref> {
    if (t.by === 'ref') {
      const ref = this.refs.get(t.ref)
      if (!ref) throw new ActionError('stale_ref', `There is no ref @${t.ref}. Read it again with snapshot.`)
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
          `${hits.length} elements match: ${hits
            .slice(0, 8)
            .map((h) => h.label)
            .join(', ')}. Use a ref (@3) or a narrower target.`,
        )
      if (Date.now() > run.deadline - 250)
        throw new ActionError(
          'not_found',
          `Element not found: ${targetText(t)}. Look at the current screen with snapshot.`,
        )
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

  /** An isolated world that does not mix with the page's code. */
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
      // If the document changed, the isolated world must be created again too.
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
      throw new Error(`A function in the page failed: ${r.exceptionDetails.exception?.description ?? ''}`)
    return r.result.value
  }

  /** Runs a function on the target. If it is disabled, waits until it is enabled. */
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

  /** Checks whether waiting can solve the problem. If not, reports the reason. */
  private async retry(run: Run, t: Target, p: Problem): Promise<void> {
    const fail = (m: string) => new ActionError('not_actionable', `${targetText(t)}: ${m}`)
    if (p.error === 'detached' && t.by === 'ref') throw stale()
    if (p.error === 'use') throw fail(`Use ${p.use} for this element.`)
    if (p.error === 'value')
      throw fail('The field does not accept this value. Write dates like 2026-12-31 and times like 13:30.')
    if (p.error === 'focus')
      throw fail('This element does not take the focus. Choose the input field or button inside it.')
    if (p.error === 'single') throw fail('Only one can be selected.')
    if (p.error === 'option')
      throw new ActionError('not_found', `${targetText(t)}: There is no such option. Options: ${p.options!.join(', ')}`)
    if (Date.now() > run.deadline - 150) {
      const why: Record<string, string> = {
        disabled: 'It is disabled.',
        hidden: 'It is not visible on the screen.',
        outside: 'It cannot be scrolled into view.',
        covered: `Another element covers it (${p.by ?? ''}).`,
        moving: 'It keeps moving.',
        detached: 'It keeps disappearing.',
      }
      throw fail(why[p.error!] ?? p.error!)
    }
    await this.pause(run, 100)
  }

  /** Scrolls the target into view and, once it stops, returns where to click in the coordinates of the top page. */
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
            // For an element without a box, the reason is determined below.
            if (e instanceof Gone || e instanceof ActionError || e instanceof DialogOpened) throw e
          },
        )
        p = (await this.apply(run, ref, PROBE, [hit])) as typeof p
        if (!p.error) {
          const top = await this.toTop(run, ref, { x: p.x!, y: p.y! }, !!hit)
          if (top) at = top
          else p = { error: 'covered', by: 'an element outside the iframe' }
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

  /** What is at that spot of the session. Also looks inside iframes in the same process. */
  private async hit(run: Run, sessionId: string | undefined, p: Point): Promise<{ node?: number; frameId?: string }> {
    const m = await this.call(run, 'Page.getLayoutMetrics', {}, sessionId)
    const { pageX, pageY } = m.cssLayoutViewport
    const at = { x: Math.round(p.x + pageX), y: Math.round(p.y + pageY), includeUserAgentShadowDOM: false }
    const r = await this.call(run, 'DOM.getNodeForLocation', at, sessionId).catch((e: unknown) => {
      // There is nothing at that spot.
      if (e instanceof Gone) return {}
      throw e
    })
    return { node: r.backendNodeId, frameId: r.frameId }
  }

  /** Converts a spot in the element (from its top left) to coordinates of the top page. Returns nothing if something else covers the iframe. */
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
    // Covering within its own document was already checked.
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

  /** Finds where to act, tells the watching screen, waits for the cursor to get there, and returns the spot after that. */
  private async aimed(run: Run, target: string, hit?: boolean | 'click'): Promise<Point> {
    const at = await this.point(run, target, hit)
    const shown = this.opts.onAim?.({ ...at, press: hit === 'click' })
    if (!shown) return at
    const from = Date.now()
    await this.race(run, shown)
    // The time spent on showing it does not count toward the action's limit.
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

  /** Does not leave the button pressed. Releases it outside the screen, so it becomes neither a click nor a drop. */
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
    // If the field navigates right after typing, there is nothing to check.
    const got = await this.apply(run, ref, CHECK_FILL, [text]).catch((e: unknown) => {
      if (e instanceof Gone) return 'ok'
      throw e
    })
    if (got === 'empty') throw new ActionError('not_actionable', `${target}: The text did not go in.`)
    if (got === 'differs')
      run.notes.push(
        'The value of the field differs from the typed text. The page changed the text or limited its length.',
      )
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
    // Before dragging, check that there is a place to drop.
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
    if (files.length > 1 && !value.multiple)
      throw new ActionError('not_actionable', `${target}: It accepts only one file.`)
    await this.call(run, 'DOM.setFileInputFiles', { files, backendNodeId: ref.node }, ref.sessionId)
    return this.settle(run)
  }

  /** Only reads a value. Chromium refuses code that changes the page. */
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
          'evaluate is only for reading values. Code that changes the page or waits does not run. Use actions such as click and fill.',
        )
      throw new ActionError('script_error', `evaluate failed: ${why.slice(0, 500)}`)
    }
    const value = r.result.value ?? null
    if ((JSON.stringify(value) ?? '').length > RESULT_MAX)
      throw new ActionError(
        'script_error',
        `The result is too large (up to ${RESULT_MAX} characters). Select only the values you need.`,
      )
    return value
  }

  private async screenshot(run: Run, full: boolean): Promise<string> {
    const m = full ? await this.call(run, 'Page.getLayoutMetrics') : undefined
    const height = m ? Math.min(m.cssContentSize.height, FULL_HEIGHT_MAX) : 0
    if (m && m.cssContentSize.height > height) run.notes.push(`Only the top ${height}px was captured.`)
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
