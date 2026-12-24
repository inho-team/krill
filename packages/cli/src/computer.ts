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

/** 서버가 앱을 찾고(20초) 조작하는(30초) 시간보다 길게 잡는다. 짧으면 명령이 포기한 뒤에 조작된다. */
const MARGIN_MS = 60_000
/** 사용자의 답을 기다리는 시간. 셸 도구가 명령을 끊는 2분보다 짧다. */
const ANSWER_MS = 100_000
const WAIT_DEFAULT_S = 30
const WAIT_MAX_S = 100
const SHOT_TTL_MS = 60 * 60_000
/** 임시 폴더에는 다른 파일이 많을 수 있어 따로 둔다. */
const shotDir = () => join(tmpdir(), 'krill-shots')

const flag = { type: 'boolean' } as const
const target = { app: text, host: text, json } as const
const spot = { window: text, front: flag, reason: text } as const

const WAITING =
  '아직 사용자의 답을 기다린다(Pitter 화면의 카드). 대화에서 알리고 같은 명령을 다시 실행하면 이어서 기다린다.\n'
const UNKNOWN = '처리됐는지 알 수 없다. 다시 보내지 말고 pitter computer read로 확인한다.'

function number(name: string, value: string | undefined): number | undefined {
  if (value === undefined) return undefined
  if (!/^\d{1,9}$/.test(value)) throw new UsageError(`--${name}는 0 이상의 정수다.`)
  return Number(value)
}

function point(name: string, value: string | undefined): { x: number; y: number } | undefined {
  if (value === undefined) return undefined
  const m = /^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/.exec(value)
  if (!m) throw new UsageError(`--${name}은 x,y다(예: --${name} 120,48).`)
  return { x: Number(m[1]), y: Number(m[2]) }
}

/** 조작할 글. 명령 기록에 남지 않게 표준 입력으로만 받고, 셸이 붙인 끝 줄바꿈 하나는 뺀다. */
async function typed(io: Io): Promise<string> {
  const s = (await io.stdin()).replace(/\r?\n$/, '')
  if (!s) throw new CliError('넣을 글이 비어 있다. 글은 표준 입력으로 준다.')
  return s
}

type Values = Record<string, string | boolean | undefined>
const str = (v: Values, name: string) => v[name] as string | undefined

/** 동작마다 받는 옵션과 만드는 요청. 값의 범위와 짝은 ComputerAction이 확인한다. */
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

/** 서버가 한 번에 기다리는 시간으로 나눠 묻는다. 끝나지 않았으면 마지막 답을 준다. */
async function slices<T>(io: Io, totalMs: number, ask: (ms: number) => Promise<T>, done: (r: T) => boolean) {
  const end = io.now() + totalMs
  for (let left = totalMs; ;) {
    const r = await ask(Math.min(Math.ceil(left), CLI_WAIT_SLICE_MS))
    left = end - io.now()
    if (done(r) || left <= 0) return r
  }
}

/** 명령이 남긴 옛 캡처를 지운다. */
function clean(io: Io): void {
  try {
    for (const f of readdirSync(shotDir())) {
      if (!f.endsWith('.jpg')) continue
      const path = join(shotDir(), f)
      if (statSync(path).mtimeMs < io.now() - SHOT_TTL_MS) unlinkSync(path)
    }
  } catch {
    // 캡처한 적이 없거나 다른 실행이 먼저 지웠다.
  }
}

/** 캡처를 파일로 두고 경로로 바꾼다. */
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
    `[${flat(v.app.name)} · ${flat(v.host)} · 창 ${w.id ?? '-'} ${quote(w.title)} ${size}]`,
    ...(v.tree ? v.tree.split('\n').map(noControl) : ['맞는 요소가 없다.']),
    ...(v.cut ? [`! 길어서 ${v.total}개 가운데 ${v.shown}개만 보였다. --find 글 이나 --element 번호로 좁힌다.`] : []),
    ...(v.partial ? ['! 창이 커서 orca가 요소를 다 읽지 못했다. 없다고 단정하지 않는다.'] : []),
    ...(shot
      ? [
          `캡처: ${shot.path} (${shot.width}x${shot.height})`,
          ...(shot.scale === 1 ? [] : [`! --at에는 캡처 좌표를 ${shot.scale}로 나눈 값을 쓴다.`]),
        ]
      : []),
    ...(v.shotFailed ? [`! 캡처를 찍지 못했다(${flat(v.shotFailed)}).`] : []),
    '',
  ].join('\n')
}

const listed = (windows: CliComputerWindow[]) =>
  windows
    .map((w) =>
      row(
        [w.id === null ? null : String(w.id), w.title, `${Math.round(w.width)}x${Math.round(w.height)}`],
        (w.main ? '  (주 창)' : '') + (w.minimized ? '  (최소화됨)' : ''),
      ),
    )
    .join('') || '열린 창이 없다.\n'

const FRONT = '! 앱이 화면 앞으로 나왔다. 사용자가 쓰던 화면이 바뀌었을 수 있으니 알린다.\n'

function front(values: Values): { reason: string } | undefined {
  if (values.front) return { reason: required('reason', str(values, 'reason')) }
  if (values.reason !== undefined) throw new UsageError('--reason은 --front와 함께 쓴다.')
  return undefined
}

async function act(kind: string, argv: string[], io: Io, me: string): Promise<0 | 3> {
  const { options, make } = ACTIONS[kind]!
  const { values } = args(argv, { ...target, ...spot, ...Object.fromEntries(options.map((o) => [o, text])) }, 0)
  const v = values as Values
  const made = { kind, ...defined(await make(v, io)) }
  const base = { ...on(v, me), ...defined({ window: number('window', str(v, 'window')) }) }
  const ask = front(v)
  // 글을 읽기 전에 사용법부터 본다.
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
        ? '확인됨: 바뀐 값을 다시 읽어 확인했다.\n'
        : `보냈지만 됐는지 확인하지 못했다${r.why ? `(${flat(r.why)})` : ''}. 아래 화면에서 확인한다.\n`,
      r.front ? FRONT : '',
      shown(view),
    ].join(''),
  )
  return 0
}

/** 값이 빠졌거나 범위를 벗어난 동작. 합집합의 오류에서 이 동작의 것만 고른다. */
function explain(e: z.ZodError): string {
  const all = e.issues.flatMap((i) => (i.code === 'invalid_union' ? i.errors : [[i]]))
  const mine = all.filter((x) => !x.some((i) => i.path[0] === 'kind'))
  const custom = mine.flat().find((i) => i.code === 'custom')
  if (custom) return custom.message
  const names = [...new Set((mine[0] ?? []).map((i) => String(i.path[0] ?? '')).filter(Boolean))]
  return names.length
    ? `${names.map((n) => `--${n}`).join(', ')} 값이 없거나 맞지 않다.`
    : '요소 번호나 좌표가 필요하다.'
}

function on(values: Values, me: string) {
  const host = filled('host', str(values, 'host'))
  return { me, app: required('app', str(values, 'app')), ...(host === undefined ? {} : { host }) }
}

export async function computer(command: string | undefined, argv: string[], io: Io): Promise<0 | 1 | 3> {
  const me = io.env.ORCA_AGENT_SESSION_ID ?? ''
  const mine = () => {
    if (!me) throw new CliError('앱 조작은 Pitter나 orca의 열린 채팅에서 도는 에이전트만 쓸 수 있다.')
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
          r.apps.map((a) => row([a.name, a.id, `pid:${a.pid}`], a.blocked ? '  (조작할 수 없음)' : '')).join('') ||
          '실행 중인 앱이 없다.\n',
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
      const next = r.running ? '' : '지금 꺼져 있다. pitter computer open으로 켠다.\n'
      print(io, values.json, r, () => `허용됨: ${app}\n${next}`)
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
        () => `${r.opened ? '켰다' : '이미 켜져 있다'}: ${flat(r.app.name)} · ${flat(r.host)}\n${r.front ? FRONT : ''}`,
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
      if (given.length !== 1) throw new UsageError('--text, --enabled, --title 가운데 하나가 필요하다.')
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
      if (!r.found) io.err(`${total / 1000}초 안에 나타나지 않았다. pitter computer read로 지금 화면을 확인한다.\n`)
      return r.found ? 0 : 1
    }
    default:
      if (command === undefined || !Object.hasOwn(ACTIONS, command))
        throw new UsageError(`모르는 앱 조작 명령: ${command ?? '(없음)'}`)
      return await act(command, argv, io, mine())
  }
}
