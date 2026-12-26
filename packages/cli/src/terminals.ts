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

// Set longer than the time the server takes to find the target (7 seconds), check the agent (15 seconds) and wait for orca's answer (30 seconds).
// If it were shorter, input could arrive after the command gave up.
const CHANGE_MS = 60_000
const READ_MS = 30_000
const READ_DEFAULT = 50
const flag = { type: 'boolean' } as const

/** One line of text. In a terminal, control characters become other keys. */
function oneLine(name: string, value: string | undefined): string | undefined {
  if (value === '') throw new UsageError(`--${name} is empty.`)
  if (value !== undefined && /\p{Cc}/u.test(value))
    throw new UsageError(`--${name} cannot contain line breaks or control characters.`)
  return value
}

function terminalPath(id: string, rest: string): string {
  if (!id.trim()) throw new UsageError('A terminal ID is required.')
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
    (t.made ? '  (Pitter)' : '') + (t.agent === null ? '  (could not check the agent)' : t.agent ? '  (agent)' : '')
  print(
    io,
    values.json,
    r,
    () =>
      (r.terminals.map((t) => row([t.host, t.repo, t.workspace, t.title, t.id], mark(t))).join('') ||
        'No terminals.\n') + notes(r.hosts),
  )
  return 0
}

async function create(argv: string[], io: Io): Promise<0> {
  const { values } = args(argv, { worktree: text, title: text, command: text, host: text, retry: text, json }, 0)
  const title = oneLine('title', filled('title', values.title))
  const command = oneLine('command', filled('command', values.command))
  const retry = values.retry !== undefined
  // Decided before sending, so that the same request can be repeated even if the response is lost.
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
    const again = `Check first with pitter terminal list. If it is not there, run the same command again with --retry ${input.requestId}.`
    if (e instanceof OutcomeUnknown) throw new CliError(`${e.message} It is unknown whether it was created. ${again}`)
    // An orca error may also have come after the terminal was started.
    if (e instanceof CliError && (retry || e.code === 'orca_error'))
      throw new CliError(`${e.message} The terminal may have been created. ${again}`)
    throw e
  }
  const m = r.made
  print(
    io,
    values.json,
    r,
    () =>
      `Created: the terminal is open.\nDevice: ${flat(m.host)}\nTerminal: ${flat(m.id)}\nRequest ID: ${m.requestId}\n`,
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
      (o.limited ? '! The beginning is missing.\n' : '') +
      (o.screenUnavailable ? '! Could not read the screen, so this is the accumulated output.\n' : '') +
      (o.lines.map((l) => `${noControl(l)}\n`).join('') || 'No output.\n'),
  )
  return 0
}

async function send(argv: string[], io: Io): Promise<0> {
  const { values, positionals } = args(argv, { text, enter: flag, interrupt: flag, host: text, json }, 1)
  const typed = oneLine('text', values.text)
  const enter = values.enter ?? false
  const interrupt = values.interrupt ?? false
  if (interrupt && (enter || typed !== undefined)) throw new UsageError('--interrupt cannot be used with other input.')
  if (!interrupt && !enter && typed === undefined)
    throw new UsageError('One of --text, --enter or --interrupt is required.')
  const id = positionals[0]!
  const input: CliTerminalSend = {
    ...(typed === undefined ? {} : { text: typed }),
    enter,
    interrupt,
    ...hostOf(values.host),
  }
  try {
    const r = await call(io, 'POST', terminalPath(id, 'input'), Ok, input, CHANGE_MS)
    print(io, values.json, r, () => 'Typed. Check the result with pitter terminal read.\n')
    return 0
  } catch (e) {
    if (!(e instanceof OutcomeUnknown)) throw e
    throw new CliError(
      `${e.message} It is unknown whether it was typed. Do not send it again. Check with pitter terminal read ${id}.`,
    )
  }
}

/** 0 only when the program inside also ended. */
async function close(argv: string[], io: Io): Promise<0 | 1> {
  const { values, positionals } = args(argv, { host: text, json }, 1)
  try {
    const path = terminalPath(positionals[0]!, 'close')
    const r = await call(io, 'POST', path, Closed, hostOf(values.host), CHANGE_MS)
    const { stopped } = r.closed
    print(io, values.json, r, () =>
      stopped ? 'Closed.\n' : 'Closed, but could not confirm that the program inside ended.\n',
    )
    return stopped ? 0 : 1
  } catch (e) {
    if (!(e instanceof OutcomeUnknown)) throw e
    throw new CliError(`${e.message} It is unknown whether it was closed. Check with pitter terminal list.`)
  }
}

const COMMANDS = new Map(Object.entries({ list, create, read, send, close }))

export async function terminal(command: string | undefined, argv: string[], io: Io): Promise<0 | 1> {
  const found = COMMANDS.get(command ?? '')
  if (!found) throw new UsageError(`Unknown terminal command: ${command ?? '(none)'}`)
  return await found(argv, io)
}
