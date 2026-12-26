import { accessSync, constants, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { formatWithOptions } from 'node:util'
import { constants as vmConstants, Script } from 'node:vm'
import {
  CliBrowserResult,
  type BrowserPageAction,
  type BrowserReceipt,
  type CliBrowserAct,
  type CliBrowserRun,
} from '@pitter/protocol'
import { flat } from './args.js'
import { statusLine } from './browser.js'
import { call, CliError, isWaiting } from './client.js'
import type { Io } from './run.js'

const FILE = 'script.js'
/** Adds the time to reopen a sleeping page to the time limit of the action. */
const LOAD_MS = 30_000
const MARGIN_MS = 45_000

type Timeout = { timeout?: number }
type Action = { [K in BrowserPageAction['do']]: Omit<Extract<BrowserPageAction, { do: K }>, 'do'> }
/** An error visible to the script. It can be told apart by code. */
class ScriptError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

/** An action that starts right away. Remembers whether it was awaited, to catch a missing `await`. */
class Task<T> implements PromiseLike<T> {
  seen = false
  settled = false
  constructor(readonly done: Promise<T>) {
    const end = () => void (this.settled = true)
    done.then(end, end)
  }
  // oxlint-disable-next-line unicorn/no-thenable
  then<A = T, B = never>(
    ok?: ((v: T) => A | PromiseLike<A>) | null,
    fail?: ((e: unknown) => B | PromiseLike<B>) | null,
  ): Promise<A | B> {
    this.seen = true
    return this.done.then(ok, fail)
  }
  catch<B = never>(fail?: ((e: unknown) => B | PromiseLike<B>) | null): Promise<T | B> {
    return this.then(undefined, fail)
  }
  finally(fn?: (() => void) | null): Promise<T> {
    this.seen = true
    return this.done.finally(fn)
  }
}

const clean = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T

/** Runs the script in the process of this command. One page action is one server call. */
export async function runScript(io: Io, run: CliBrowserRun, code: string): Promise<0 | 1 | 3> {
  let space = run.space
  const done: string[] = []
  /** Stopped because the user took over or an answer is awaited. It counts as stopped even if the script catches the error. */
  let stopped = false
  const tasks: { name: string; task: Task<unknown> }[] = []

  const start = <T>(
    name: string,
    input: () => CliBrowserAct,
    ms: number,
    pick: (r: CliBrowserResult) => T,
  ): Task<T> => {
    // On failure, tells which line of the script made the call.
    const here = new Error().stack?.split('\n').filter((l) => l.includes(FILE)) ?? []
    const work = async () => {
      try {
        const r = await call(
          io,
          'POST',
          `/browser/runs/${run.runId}/actions`,
          CliBrowserResult,
          input(),
          ms + MARGIN_MS,
        )
        space = r.space
        done.push(name)
        return pick(r)
      } catch (e) {
        if (!(e instanceof CliError)) throw e
        if (isWaiting(e.code)) stopped = true
        const error = new ScriptError(e.code ?? 'failed', e.message)
        error.stack = [`${error.code}: ${e.message}`, ...here].join('\n')
        throw error
      }
    }
    const task = new Task(work())
    tasks.push({ name, task })
    return task
  }

  const tell = (page: string, r: BrowserReceipt) => {
    for (const n of r.notes ?? []) io.err(`! ${page}: ${flat(n)}\n`)
    for (const p of r.popups ?? []) io.err(`! ${page}: a new page opened: ${p}\n`)
    if (r.dialog)
      io.err(
        `! ${page}: ${flat(r.dialog.type)} dialog opened: ${JSON.stringify(flat(r.dialog.message))}. Answer with acceptDialog() or dismissDialog().\n`,
      )
  }

  class Page {
    constructor(readonly name: string) {}

    private act<K extends BrowserPageAction['do'], T>(
      kind: K,
      more: Action[K] | (() => Action[K]),
      pick: (r: BrowserReceipt) => T,
    ): Task<T> {
      const input = () => {
        const rest = clean(typeof more === 'function' ? more() : more)
        return { page: this.name, action: { do: kind, ...rest } as unknown as BrowserPageAction }
      }
      const ms = (typeof more === 'object' && (more as Timeout).timeout) || LOAD_MS
      return start(`${this.name}.${kind}()`, input, ms, (r) => {
        tell(this.name, r.receipt)
        return pick(r.receipt)
      })
    }
    private do<K extends BrowserPageAction['do']>(kind: K, more: Action[K] | (() => Action[K])) {
      return this.act(kind, more, ({ popups, dialog }) => clean({ popups, dialog }))
    }

    url(): string {
      return space.pages.find((p) => p.page === this.name)?.url ?? ''
    }
    title(): string {
      return space.pages.find((p) => p.page === this.name)?.title ?? ''
    }
    goto = (url: string, o: Timeout = {}) => this.do('goto', { url, ...o })
    back = (o: Timeout = {}) => this.do('back', o)
    reload = (o: Timeout = {}) => this.do('reload', o)
    click = (target: string, o: Omit<Action['click'], 'target'> = {}) => this.do('click', { target, ...o })
    hover = (target: string, o: Timeout = {}) => this.do('hover', { target, ...o })
    fill = (target: string, text: string, o: Timeout = {}) => this.do('fill', { target, text: String(text), ...o })
    press = (keys: string, o: Omit<Action['press'], 'keys'> = {}) => this.do('press', { keys, ...o })
    select = (target: string, values: string | string[], o: Timeout = {}) =>
      this.do('select', { target, values: [values].flat(), ...o })
    scroll = (o: string | Action['scroll'] = {}) => this.do('scroll', typeof o === 'string' ? { target: o } : o)
    drag = (from: string, to: string, o: Timeout = {}) => this.do('drag', { from, to, ...o })
    upload = (target: string, files: string | string[], o: Timeout = {}) =>
      this.do('upload', () => ({ target, paths: [files].flat().map(readable), ...o }))
    waitForText = (text: string, o: Omit<Action['waitForText'], 'text'> = {}) => this.do('waitForText', { text, ...o })
    waitForSelector = (target: string, o: Omit<Action['waitForSelector'], 'target'> = {}) =>
      this.do('waitForSelector', { target, ...o })
    waitForURL = (url: string, o: Timeout = {}) => this.do('waitForURL', { url, ...o })
    acceptDialog = (text?: string) => this.do('dialog', { accept: true, text })
    dismissDialog = () => this.do('dialog', { accept: false })
    snapshot = (o: Action['snapshot'] = {}) => this.act('snapshot', o, (r) => String(r.value ?? ''))
    evaluate = (fn: string | ((arg: unknown) => unknown), arg?: unknown) => {
      const given = arg === undefined ? '' : JSON.stringify(arg)
      return this.act('evaluate', { code: typeof fn === 'string' ? fn : `(${String(fn)})(${given})` }, (r) => r.value)
    }
    screenshot = ({ path, full }: { path?: string; full?: boolean } = {}) =>
      this.act('screenshot', { full }, (r) => {
        const file = path ? resolve(io.cwd, path) : join(mkdtempSync(join(tmpdir(), 'krill-shot-')), `${this.name}.png`)
        writeFileSync(file, Buffer.from(String(r.value), 'base64'))
        return file
      })
    close = () =>
      start(
        `${this.name}.close()`,
        () => ({ close: this.name }),
        LOAD_MS,
        () => undefined,
      )
  }

  /** The server reads the file on behalf of this command, so first checks that this command can read it too. */
  const readable = (p: string) => {
    const file = resolve(io.cwd, p)
    try {
      accessSync(file, constants.R_OK)
    } catch {
      throw new CliError(`Cannot read the file: ${p}`)
    }
    return file
  }

  const api = {
    id: space.id,
    name: space.name,
    newPage: (url: string, o: Timeout = {}) =>
      start(
        'newPage()',
        () => clean({ open: url, timeout: o.timeout }),
        o.timeout ?? LOAD_MS,
        (r) => {
          tell(r.page!, r.receipt)
          return new Page(r.page!)
        },
      ),
    page: (name: string) => new Page(name),
    pages: () => space.pages.map((p) => new Page(p.page)),
  }
  const print =
    (write: (s: string) => void) =>
    (...a: unknown[]) =>
      write(`${formatWithOptions({ depth: 6 }, ...a)}\n`)
  const log = {
    log: print(io.out),
    info: print(io.out),
    debug: print(io.out),
    warn: print(io.err),
    error: print(io.err),
  }

  // The warning that the Node feature behind import() in scripts is experimental gives the agent nothing to do. Only that one is dropped.
  const warn = process.emitWarning
  process.emitWarning = ((w: string | Error, ...rest: []) => {
    if (!String(w).includes('USE_MAIN_CONTEXT_DEFAULT_LOADER')) warn.call(process, w, ...rest)
  }) as typeof process.emitWarning

  let exit: 0 | 1 = 0
  const fail = (text: string) => {
    io.err(`${text}\n`)
    exit = 1
  }
  // A failure of a function called without await is also a failure of the script.
  const lost = (e: unknown) => fail(`A function called without await failed.\n${explain(e)}`)
  process.on('unhandledRejection', lost)
  try {
    const head = '(async (space, console) => {'
    const main = new Script(`${head}${code}\n})`, {
      filename: FILE,
      columnOffset: -head.length,
      importModuleDynamically: vmConstants.USE_MAIN_CONTEXT_DEFAULT_LOADER,
    }).runInThisContext() as (space: typeof api, console: typeof log) => Promise<unknown>
    await main(api, log)
  } catch (e) {
    fail(explain(e))
  }
  // If an action is still running or only starting after the body ended, the function that called it is missing an await.
  const late = new Set(tasks.filter((t) => t.task.seen && !t.task.settled))
  for (let i = 0; i < tasks.length; i++) {
    const { name, task } = tasks[i]!
    const error = await task.done.then(
      () => undefined,
      (e: unknown) => ({ e }),
    )
    // Gives the function that waited for this action a chance to start the next one.
    const before = tasks.length
    await new Promise((r) => setImmediate(r))
    for (const t of tasks.slice(before)) late.add(t)
    if (task.seen) continue
    if (error) fail(`${name} is missing await, and it failed.\n${explain(error.e)}`)
    else io.err(`! ${name} is missing await. The next line may run before this action.\n`)
  }
  if (late.size)
    io.err(
      `! Actions were still running after the script body ended (${[...late].map((t) => t.name).join(', ')}). Put await before the function that called them. Use for…of instead of forEach.\n`,
    )
  process.emitWarning = warn
  process.off('unhandledRejection', lost)
  io.out(statusLine(space))
  if (!stopped) return exit
  const last = done.length ? ` (last: ${done.at(-1)})` : ''
  io.err(
    `! Stopped because control changed. Actions finished: ${done.length}${last}. Wait with pitter browser wait ${space.id}, then start again from snapshot.\n`,
  )
  return 3
}

/** Keeps only the lines of the error that concern the script. */
function explain(e: unknown): string {
  if (!(e instanceof Error)) return `The script threw a value: ${String(e)}`
  const lines = (e.stack ?? `${e.name}: ${e.message}`).split('\n')
  return lines.filter((l) => !/^\s+at /.test(l) || l.includes(FILE)).join('\n')
}
