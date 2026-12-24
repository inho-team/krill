import {
  CLI_TERMINAL_READ_MAX,
  CliHostReport,
  CliTerminal,
  CliTerminalClosed,
  CliTerminalMade,
  CliTerminalRead,
  type CliTerminalCreate,
  type CliTerminalSend,
} from '@pitter/protocol'
import * as z from 'zod'
import { args, filled, flat, integer, json, noControl, requestId, required, text, UsageError } from './args.js'
import { call, CliError, OutcomeUnknown } from './client.js'
import { notes, print, query, row } from './lookup.js'
import type { Io } from './run.js'

const List = z.object({ hosts: z.array(CliHostReport), terminals: z.array(CliTerminal) })
const Made = z.object({ made: CliTerminalMade })
const Output = z.object({ output: CliTerminalRead })
const Ok = z.object({ ok: z.literal(true) })
const Closed = z.object({ closed: CliTerminalClosed })

// 서버가 대상을 찾고(7초) 에이전트를 확인하고(15초) orca의 답을 기다리는(30초) 시간보다 길게 잡는다.
// 짧으면 명령이 포기한 뒤에 입력될 수 있다.
const CHANGE_MS = 60_000
const READ_MS = 30_000
const READ_DEFAULT = 50
const flag = { type: 'boolean' } as const

/** 한 줄 글. 제어 문자는 터미널에서 다른 키가 된다. */
function oneLine(name: string, value: string | undefined): string | undefined {
  if (value === '') throw new UsageError(`--${name} 값이 비어 있다.`)
  if (value !== undefined && /\p{Cc}/u.test(value))
    throw new UsageError(`--${name}에는 줄바꿈이나 제어 문자를 넣을 수 없다.`)
  return value
}

function terminalPath(id: string, rest: string): string {
  if (!id.trim()) throw new UsageError('터미널 ID가 필요하다.')
  return `/terminals/${encodeURIComponent(id)}/${rest}`
}

const hostOf = (value: string | undefined) => {
  const host = filled('host', value)
  return host === undefined ? {} : { host }
}

async function list(argv: string[], io: Io): Promise<0> {
  const { values } = args(argv, { host: text, worktree: text, json }, 0)
  const q = query({ host: filled('host', values.host), worktree: filled('worktree', values.worktree) })
  const r = await call(io, 'GET', `/terminals${q}`, List, undefined, READ_MS)
  const mark = (t: CliTerminal) =>
    (t.made ? '  (Pitter)' : '') + (t.agent === null ? '  (에이전트 확인 못 함)' : t.agent ? '  (에이전트)' : '')
  print(
    io,
    values.json,
    r,
    () =>
      (r.terminals.map((t) => row([t.host, t.repo, t.workspace, t.title, t.id], mark(t))).join('') ||
        '터미널이 없다.\n') + notes(r.hosts),
  )
  return 0
}

async function create(argv: string[], io: Io): Promise<0> {
  const { values } = args(argv, { worktree: text, title: text, command: text, host: text, retry: text, json }, 0)
  const title = oneLine('title', filled('title', values.title))
  const command = oneLine('command', filled('command', values.command))
  const retry = values.retry !== undefined
  // 응답을 잃어도 같은 요청으로 다시 부를 수 있게 보내기 전에 정한다.
  const input: CliTerminalCreate = {
    worktreeId: required('worktree', values.worktree),
    requestId: values.retry === undefined ? io.uuid() : requestId(values.retry),
    retry,
    ...(title === undefined ? {} : { title }),
    ...(command === undefined ? {} : { command }),
    ...hostOf(values.host),
  }
  let r
  try {
    r = await call(io, 'POST', '/terminals', Made, input, CHANGE_MS)
  } catch (e) {
    const again = `pitter terminal list 로 먼저 확인하고, 없으면 같은 명령에 --retry ${input.requestId} 를 붙여 다시 실행한다.`
    if (e instanceof OutcomeUnknown) throw new CliError(`${e.message} 만들었는지 알 수 없다. ${again}`)
    // orca의 오류는 터미널을 띄운 뒤에 났을 수도 있다.
    if (e instanceof CliError && (retry || e.code === 'orca_error'))
      throw new CliError(`${e.message} 터미널이 생겼을 수도 있다. ${again}`)
    throw e
  }
  const m = r.made
  print(
    io,
    values.json,
    r,
    () => `만듦: 터미널을 열었다.\n기기: ${flat(m.host)}\n터미널: ${flat(m.id)}\n요청 ID: ${m.requestId}\n`,
  )
  return 0
}

async function read(argv: string[], io: Io): Promise<0> {
  const { values, positionals } = args(argv, { limit: text, screen: flag, host: text, json }, 1)
  const q = query({
    limit: String(integer('limit', values.limit, READ_DEFAULT, CLI_TERMINAL_READ_MAX)),
    screen: values.screen ? '1' : undefined,
    host: filled('host', values.host),
  })
  const r = await call(io, 'GET', terminalPath(positionals[0]!, `output${q}`), Output, undefined, READ_MS)
  const o = r.output
  print(
    io,
    values.json,
    r,
    () =>
      (o.limited ? '! 앞부분이 빠졌다.\n' : '') +
      (o.screenUnavailable ? '! 화면을 읽지 못해 쌓인 출력을 보여 준다.\n' : '') +
      (o.lines.map((l) => `${noControl(l)}\n`).join('') || '출력이 없다.\n'),
  )
  return 0
}

async function send(argv: string[], io: Io): Promise<0> {
  const { values, positionals } = args(argv, { text, enter: flag, interrupt: flag, host: text, json }, 1)
  const typed = oneLine('text', values.text)
  const enter = values.enter ?? false
  const interrupt = values.interrupt ?? false
  if (interrupt && (enter || typed !== undefined)) throw new UsageError('--interrupt는 다른 입력과 함께 쓸 수 없다.')
  if (!interrupt && !enter && typed === undefined)
    throw new UsageError('--text, --enter, --interrupt 가운데 하나가 필요하다.')
  const id = positionals[0]!
  const input: CliTerminalSend = {
    ...(typed === undefined ? {} : { text: typed }),
    enter,
    interrupt,
    ...hostOf(values.host),
  }
  try {
    const r = await call(io, 'POST', terminalPath(id, 'input'), Ok, input, CHANGE_MS)
    print(io, values.json, r, () => '입력함. 결과는 pitter terminal read 로 확인한다.\n')
    return 0
  } catch (e) {
    if (!(e instanceof OutcomeUnknown)) throw e
    throw new CliError(`${e.message} 입력됐는지 알 수 없다. 다시 보내지 말고 pitter terminal read ${id} 로 확인한다.`)
  }
}

/** 안의 프로그램까지 끝났을 때만 0. */
async function close(argv: string[], io: Io): Promise<0 | 1> {
  const { values, positionals } = args(argv, { host: text, json }, 1)
  try {
    const path = terminalPath(positionals[0]!, 'close')
    const r = await call(io, 'POST', path, Closed, hostOf(values.host), CHANGE_MS)
    const { stopped } = r.closed
    print(io, values.json, r, () => (stopped ? '닫음.\n' : '닫았지만 안의 프로그램이 끝났는지 확인하지 못했다.\n'))
    return stopped ? 0 : 1
  } catch (e) {
    if (!(e instanceof OutcomeUnknown)) throw e
    throw new CliError(`${e.message} 닫혔는지 알 수 없다. pitter terminal list 로 확인한다.`)
  }
}

const COMMANDS = new Map(Object.entries({ list, create, read, send, close }))

export async function terminal(command: string | undefined, argv: string[], io: Io): Promise<0 | 1> {
  const found = COMMANDS.get(command ?? '')
  if (!found) throw new UsageError(`모르는 터미널 명령: ${command ?? '(없음)'}`)
  return await found(argv, io)
}
