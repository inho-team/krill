import { randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  CLI_WAIT_SLICE_MS,
  CliComputerActed,
  CliComputerApps,
  CliComputerOpened,
  CliComputerUsed,
  CliComputerView,
  CliComputerWaited,
  CliComputerWindows,
  ComputerAction,
  type CliComputerWindow,
} from '@pitter/protocol'
import type * as z from 'zod'
import { args, filled, flat, integer, json, noControl, required, text, UsageError } from './args.js'
import { call, CliError, OutcomeUnknown } from './client.js'
import { print, row } from './lookup.js'
import type { Io } from './run.js'

/** Set longer than the time the server takes to find the app (20 seconds) and operate it (30 seconds). If it were shorter, the action could happen after the command gave up. */
const MARGIN_MS = 60_000
/** How long to wait for the user's answer. Shorter than the 2 minutes after which shell tools cut a command off. */
const ANSWER_MS = 100_000
const WAIT_DEFAULT_S = 30
const WAIT_MAX_S = 100
const SHOT_TTL_MS = 60 * 60_000
/** The temporary folder may hold many other files, so they are kept apart. */
const shotDir = () => join(tmpdir(), 'krill-shots')

const flag = { type: 'boolean' } as const
const target = { app: text, host: text, json } as const
const spot = { window: text, front: flag, reason: text } as const

const WAITING =
  "Still waiting for the user's answer (the card on the Pitter screen). Tell the user in the chat, then run the same command again to keep waiting.\n"
const UNKNOWN = 'It is unknown whether it was handled. Do not send it again. Check with pitter computer read.'

function number(name: string, value: string | undefined): number | undefined {
  if (value === undefined) return undefined
  if (!/^\d{1,9}$/.test(value)) throw new UsageError(`--${name} is an integer of 0 or more.`)
  return Number(value)
}

function point(name: string, value: string | undefined): { x: number; y: number } | undefined {
  if (value === undefined) return undefined
  const m = /^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/.exec(value)
  if (!m) throw new UsageError(`--${name} is x,y (for example --${name} 120,48).`)
  return { x: Number(m[1]), y: Number(m[2]) }
}

/** Text to enter. Taken only from standard input so that it does not stay in command history, and one trailing line break added by the shell is removed. */
async function typed(io: Io): Promise<string> {
  const s = (await io.stdin()).replace(/\r?\n$/, '')
  if (!s) throw new CliError('The text to enter is empty. Give the text through standard input.')
  return s
}

type Values = Record<string, string | boolean | undefined>
const str = (v: Values, name: string) => v[name] as string | undefined

/** The options each action takes and the request it makes. ComputerAction checks ranges and pairs of values. */
const ACTIONS: Record<string, { options: string[]; make(v: Values, io: Io): object | Promise<object> }> = {
  click: {
    options: ['element', 'at', 'button', 'count', 'with'],
    make: (v) => ({
      element: number('element', str(v, 'element')),
      at: point('at', str(v, 'at')),
      button: str(v, 'button'),
      count: number('count', str(v, 'count')),
      with: str(v, 'with'),
    }),
  },
  action: {
    options: ['element', 'name'],
    make: (v) => ({ element: number('element', str(v, 'element')), name: str(v, 'name') }),
  },
  set: { options: ['element'], make: (v) => ({ element: number('element', required('element', str(v, 'element'))) }) },
  type: { options: ['element'], make: (v) => ({ element: number('element', str(v, 'element')) }) },
  paste: { options: [], make: () => ({}) },
  key: { options: ['key'], make: (v) => ({ key: str(v, 'key') }) },
  scroll: {
    options: ['element', 'at', 'to', 'pages'],
    make: (v) => ({
      element: number('element', str(v, 'element')),
      at: point('at', str(v, 'at')),
      to: str(v, 'to'),
      pages: v.pages === undefined ? undefined : Number(v.pages),
    }),
  },
  drag: {
    options: ['from', 'to', 'from-at', 'to-at'],
    make: (v) => ({
      from: number('from', str(v, 'from')),
      to: number('to', str(v, 'to')),
      fromAt: point('from-at', str(v, 'from-at')),
      toAt: point('to-at', str(v, 'to-at')),
    }),
  },
}
const TYPED = new Set(['set', 'type', 'paste'])

const defined = (o: object) => Object.fromEntries(Object.entries(o).filter(([, x]) => x !== undefined))

const post = <T>(io: Io, name: string, schema: z.ZodType<T>, body: object, waitMs = 0) =>
  call(io, 'POST', `/computer/${name}`, schema, body, waitMs + MARGIN_MS)

/** Asks in slices of the time the server waits at once. If it did not finish, gives the last answer. */
async function slices<T>(io: Io, totalMs: number, ask: (ms: number) => Promise<T>, done: (r: T) => boolean) {
  const end = io.now() + totalMs
  for (let left = totalMs; ;) {
    const r = await ask(Math.min(Math.ceil(left), CLI_WAIT_SLICE_MS))
    left = end - io.now()
    if (done(r) || left <= 0) return r
  }
}

/** Deletes old captures left by the command. */
function clean(io: Io): void {
  try {
    for (const f of readdirSync(shotDir())) {
      if (!f.endsWith('.jpg')) continue
      const path = join(shotDir(), f)
      if (statSync(path).mtimeMs < io.now() - SHOT_TTL_MS) unlinkSync(path)
    }
  } catch {
    // There was no capture, or another run deleted it first.
  }
}

/** Saves the capture as a file and replaces it with the path. */
function saved(v: CliComputerView) {
  if (!v.shot) return { ...v, shot: null }
  const { jpeg, ...size } = v.shot
  mkdirSync(shotDir(), { recursive: true, mode: 0o700 })
  const path = join(shotDir(), `${randomUUID()}.jpg`)
  writeFileSync(path, Buffer.from(jpeg, 'base64'), { mode: 0o600, flag: 'wx' })
  return { ...v, shot: { path, ...size } }
}

const quote = (s: string) => JSON.stringify(flat(s))

function shown(v: ReturnType<typeof saved>): string {
  const { window: w, shot } = v
  const size = `${Math.round(w.width)}x${Math.round(w.height)}`
  return [
    `[${flat(v.app.name)} · ${flat(v.host)} · window ${w.id ?? '-'} ${quote(w.title)} ${size}]`,
    ...(v.tree ? v.tree.split('\n').map(noControl) : ['No matching elements.']),
    ...(v.cut
      ? [`! Too long: showing ${v.shown} of ${v.total} elements. Narrow it down with --find text or --element number.`]
      : []),
    ...(v.partial
      ? ['! The window is large and orca could not read all elements. Do not conclude that something is missing.']
      : []),
    ...(shot
      ? [
          `Capture: ${shot.path} (${shot.width}x${shot.height})`,
          ...(shot.scale === 1 ? [] : [`! For --at, use capture coordinates divided by ${shot.scale}.`]),
        ]
      : []),
    ...(v.shotFailed ? [`! Could not take a capture (${flat(v.shotFailed)}).`] : []),
    '',
  ].join('\n')
}

const listed = (windows: CliComputerWindow[]) =>
  windows
    .map((w) =>
      row(
        [w.id === null ? null : String(w.id), w.title, `${Math.round(w.width)}x${Math.round(w.height)}`],
        (w.main ? '  (main window)' : '') + (w.minimized ? '  (minimized)' : ''),
      ),
    )
    .join('') || 'No open windows.\n'

const FRONT = '! The app came to the front. The screen the user was working on may have changed, so tell the user.\n'

function front(values: Values): { reason: string } | undefined {
  if (values.front) return { reason: required('reason', str(values, 'reason')) }
  if (values.reason !== undefined) throw new UsageError('Use --reason together with --front.')
  return undefined
}

async function act(kind: string, argv: string[], io: Io, me: string): Promise<0 | 3> {
  const { options, make } = ACTIONS[kind]!
  const { values } = args(argv, { ...target, ...spot, ...Object.fromEntries(options.map((o) => [o, text])) }, 0)
  const v = values as Values
  const made = { kind, ...defined(await make(v, io)) }
  const base = { ...on(v, me), ...defined({ window: number('window', str(v, 'window')) }) }
  const ask = front(v)
  // Checks the usage before reading the text.
  const check = ComputerAction.safeParse(TYPED.has(kind) ? { ...made, text: '-' } : made)
  if (!check.success) throw new UsageError(`${kind}: ${explain(check.error)}`)
  const action = TYPED.has(kind) ? { ...made, text: await typed(io) } : made
  const send = (timeoutMs?: number) =>
    post(
      io,
      'act',
      CliComputerActed,
      { ...base, action, ...(ask ? { front: { ...ask, timeoutMs } } : {}) },
      timeoutMs,
    ).catch((e: unknown) => {
      throw e instanceof OutcomeUnknown && !e.message.includes('pitter computer read')
        ? new CliError(`${e.message} ${UNKNOWN}`)
        : e
    })
  const r = ask ? await slices(io, ANSWER_MS, send, (x) => x.state !== 'waiting') : await send()
  if (r.state === 'waiting') {
    if (v.json) print(io, true, r, () => '')
    io.err(WAITING)
    return 3
  }
  const view = saved(r.view)
  print(io, v.json === true, { ...r, view }, () =>
    [
      r.verified
        ? 'Confirmed: the changed value was read back.\n'
        : `Sent, but could not confirm that it worked${r.why ? ` (${flat(r.why)})` : ''}. Check the screen below.\n`,
      r.front ? FRONT : '',
      shown(view),
    ].join(''),
  )
  return 0
}

/** An action with a missing or out-of-range value. Picks only this action's errors out of the union's errors. */
function explain(e: z.ZodError): string {
  const all = e.issues.flatMap((i) => (i.code === 'invalid_union' ? i.errors : [[i]]))
  const mine = all.filter((x) => !x.some((i) => i.path[0] === 'kind'))
  const custom = mine.flat().find((i) => i.code === 'custom')
  if (custom) return custom.message
  const names = [...new Set((mine[0] ?? []).map((i) => String(i.path[0] ?? '')).filter(Boolean))]
  return names.length
    ? `${names.map((n) => `--${n}`).join(', ')}: missing or not valid.`
    : 'An element number or coordinates are required.'
}

function on(values: Values, me: string) {
  const host = filled('host', str(values, 'host'))
  return { me, app: required('app', str(values, 'app')), ...(host === undefined ? {} : { host }) }
}

export async function computer(command: string | undefined, argv: string[], io: Io): Promise<0 | 1 | 3> {
  const me = io.env.ORCA_AGENT_SESSION_ID ?? ''
  const mine = () => {
    if (!me) throw new CliError('Only an agent running in an open chat in Pitter or orca can use app control.')
    return me
  }
  clean(io)
  switch (command) {
    case 'apps': {
      const { values } = args(argv, { host: text, json }, 0)
      const host = filled('host', values.host)
      const r = await post(io, 'apps', CliComputerApps, { me: mine(), ...defined({ host }) })
      print(
        io,
        values.json,
        r,
        () =>
          r.apps
            .map((a) => row([a.name, a.id, `pid:${a.pid}`], a.blocked ? '  (cannot be controlled)' : ''))
            .join('') || 'No running apps.\n',
      )
      return 0
    }
    case 'use': {
      const { values } = args(argv, { ...target, reason: text }, 0)
      const body = { ...on(values, me), reason: required('reason', values.reason) }
      mine()
      const r = await slices(
        io,
        ANSWER_MS,
        (timeoutMs) => post(io, 'use', CliComputerUsed, { ...body, timeoutMs }, timeoutMs),
        (x) => x.state === 'allowed',
      )
      const app = `${flat(r.app.name)} (${flat(r.app.id)}) · ${flat(r.host)}`
      if (r.state === 'waiting') {
        if (values.json) print(io, true, r, () => '')
        io.err(WAITING)
        return 3
      }
      const next = r.running ? '' : 'It is not running now. Open it with pitter computer open.\n'
      print(io, values.json, r, () => `Allowed: ${app}\n${next}`)
      return 0
    }
    case 'open': {
      const { values } = args(argv, target, 0)
      const body = on(values, me)
      mine()
      const r = await post(io, 'open', CliComputerOpened, body)
      print(
        io,
        values.json,
        r,
        () =>
          `${r.opened ? 'Opened' : 'Already running'}: ${flat(r.app.name)} · ${flat(r.host)}\n${r.front ? FRONT : ''}`,
      )
      return 0
    }
    case 'windows': {
      const { values } = args(argv, target, 0)
      const body = on(values, me)
      mine()
      const r = await post(io, 'windows', CliComputerWindows, body)
      print(io, values.json, r, () => listed(r.windows))
      return 0
    }
    case 'read': {
      const { values } = args(argv, { ...target, window: text, element: text, find: text, shot: flag }, 0)
      const body = {
        ...on(values, me),
        ...defined({
          window: number('window', values.window),
          element: number('element', values.element),
          find: filled('find', values.find),
        }),
        shot: values.shot ?? false,
      }
      mine()
      const r = saved(await post(io, 'read', CliComputerView, body))
      print(io, values.json, r, () => shown(r))
      return 0
    }
    case 'wait': {
      const { values } = args(argv, { ...target, window: text, text, enabled: text, title: text, timeout: text }, 0)
      const given = (['text', 'enabled', 'title'] as const).filter((k) => values[k] !== undefined)
      if (given.length !== 1) throw new UsageError('One of --text, --enabled or --title is required.')
      const kind = given[0]!
      const body = {
        ...on(values, me),
        ...defined({ window: number('window', values.window) }),
        until: { kind, value: required(kind, values[kind]) },
      }
      const total = integer('timeout', values.timeout, WAIT_DEFAULT_S, WAIT_MAX_S) * 1000
      mine()
      const r = await slices(
        io,
        total,
        (timeoutMs) => post(io, 'wait', CliComputerWaited, { ...body, timeoutMs }, timeoutMs),
        (x) => x.found,
      )
      const view = r.view && saved(r.view)
      print(io, values.json, { ...r, ...(view ? { view } : {}) }, () =>
        view ? shown(view) : r.windows ? listed(r.windows) : '',
      )
      if (!r.found)
        io.err(
          `It did not appear within ${total / 1000} seconds. Check the current screen with pitter computer read.\n`,
        )
      return r.found ? 0 : 1
    }
    default:
      if (command === undefined || !Object.hasOwn(ACTIONS, command))
        throw new UsageError(`Unknown app control command: ${command ?? '(none)'}`)
      return await act(command, argv, io, mine())
  }
}
