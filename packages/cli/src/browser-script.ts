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
/** 동작의 제한 시간에, 쉬던 페이지를 다시 여는 시간까지 더 준다. */
const LOAD_MS = 30_000
const MARGIN_MS = 45_000

type Timeout = { timeout?: number }
type Action = { [K in BrowserPageAction['do']]: Omit<Extract<BrowserPageAction, { do: K }>, 'do'> }
/** 스크립트에 보이는 오류. code로 가릴 수 있다. */
class ScriptError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

/** 바로 시작하는 동작. 기다렸는지를 기억해 `await`를 빠뜨린 것을 가려낸다. */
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

/** 스크립트를 이 명령의 프로세스에서 실행한다. 페이지 동작 하나가 서버 호출 하나다. */
export async function runScript(io: Io, run: CliBrowserRun, code: string): Promise<0 | 1 | 3> {
  let space = run.space
  const done: string[] = []
  /** 사용자가 가져갔거나 답을 기다려 멈췄다. 스크립트가 오류를 잡아도 멈춘 것이다. */
  let stopped = false
  const tasks: { name: string; task: Task<unknown> }[] = []

  const start = <T>(
    name: string,
    input: () => CliBrowserAct,
    ms: number,
    pick: (r: CliBrowserResult) => T,
  ): Task<T> => {
    // 실패했을 때 스크립트의 어느 줄에서 불렀는지 알린다.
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
    for (const p of r.popups ?? []) io.err(`! ${page}: 새 페이지가 열렸다: ${p}\n`)
    if (r.dialog)
      io.err(
        `! ${page}: ${flat(r.dialog.type)} 창이 떴다: ${JSON.stringify(flat(r.dialog.message))}. acceptDialog()나 dismissDialog()로 답한다.\n`,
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

  /** 서버가 대신 읽으므로, 이 명령도 읽을 수 있는 파일인지 먼저 본다. */
  const readable = (p: string) => {
    const file = resolve(io.cwd, p)
    try {
      accessSync(file, constants.R_OK)
    } catch {
      throw new CliError(`읽을 수 없는 파일이다: ${p}`)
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

  // 스크립트의 import()에 쓰는 Node 기능이 실험 중이라는 경고는 에이전트가 할 일이 없다. 그것만 뺀다.
  const warn = process.emitWarning
  process.emitWarning = ((w: string | Error, ...rest: []) => {
    if (!String(w).includes('USE_MAIN_CONTEXT_DEFAULT_LOADER')) warn.call(process, w, ...rest)
  }) as typeof process.emitWarning

  let exit: 0 | 1 = 0
  const fail = (text: string) => {
    io.err(`${text}\n`)
    exit = 1
  }
  // await 없이 부른 함수의 실패도 스크립트의 실패다.
  const lost = (e: unknown) => fail(`await 없이 부른 함수가 실패했다.\n${explain(e)}`)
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
  // 본문이 끝났는데 아직 돌고 있거나 이제 시작하는 동작은, 그것을 부른 함수 앞에 await가 없는 것이다.
  const late = new Set(tasks.filter((t) => t.task.seen && !t.task.settled))
  for (let i = 0; i < tasks.length; i++) {
    const { name, task } = tasks[i]!
    const error = await task.done.then(
      () => undefined,
      (e: unknown) => ({ e }),
    )
    // 이 동작을 기다리던 함수가 다음 동작을 시작할 틈을 준다.
    const before = tasks.length
    await new Promise((r) => setImmediate(r))
    for (const t of tasks.slice(before)) late.add(t)
    if (task.seen) continue
    if (error) fail(`${name} 앞에 await가 없고, 실패했다.\n${explain(error.e)}`)
    else io.err(`! ${name} 앞에 await가 없다. 다음 줄이 이 동작보다 먼저 실행될 수 있다.\n`)
  }
  if (late.size)
    io.err(
      `! 스크립트 본문이 끝난 뒤에도 동작이 남아 있었다(${[...late].map((t) => t.name).join(', ')}). 이 동작을 부른 함수 앞에 await를 붙인다. forEach 대신 for…of를 쓴다.\n`,
    )
  process.emitWarning = warn
  process.off('unhandledRejection', lost)
  io.out(statusLine(space))
  if (!stopped) return exit
  const last = done.length ? `(마지막: ${done.at(-1)})` : ''
  io.err(
    `! 제어권이 바뀌어 멈췄다. 끝난 동작 ${done.length}개${last}. pitter browser wait ${space.id}로 기다린 뒤 snapshot부터 다시 한다.\n`,
  )
  return 3
}

/** 오류에서 스크립트에 관한 줄만 남긴다. */
function explain(e: unknown): string {
  if (!(e instanceof Error)) return `스크립트가 던진 값: ${String(e)}`
  const lines = (e.stack ?? `${e.name}: ${e.message}`).split('\n')
  return lines.filter((l) => !/^\s+at /.test(l) || l.includes(FILE)).join('\n')
}
