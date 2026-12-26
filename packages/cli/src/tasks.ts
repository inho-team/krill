import { CLI_WAIT_SLICE_MS, CliTask, CliTaskStarted, CliTaskStopped, type CliTaskState } from '@pitter/protocol'
import * as z from 'zod'
import {
  args,
  bodyText,
  filled,
  flat,
  integer,
  json,
  noControl,
  requestId,
  required,
  text,
  UsageError,
} from './args.js'
import { call } from './client.js'
import { here } from './here.js'
import { fields, print, query, row } from './lookup.js'
import {
  common,
  message,
  post,
  READ_MS,
  SEND_MS,
  START_MS,
  WAIT_DEFAULT_S,
  WAIT_MARGIN_MS,
  WAIT_MAX_S,
} from './messages.js'
import { reporting, type Report } from './program-status.js'
import type { Io } from './run.js'

const Started = z.object({ started: CliTaskStarted })
const One = z.object({ task: CliTask })
const Many = z.object({ tasks: z.array(CliTask) })
const Waited = z.object({ task: CliTask, timedOut: z.boolean() })
const Stopped = CliTaskStopped

/** Waits as long as creating a new worktree takes (200 seconds). */
const FRESH_MS = 280_000
/** Adds some margin to the time the server takes to confirm the stop (10 seconds). */
const STOP_MS = 40_000
const flag = { type: 'boolean' } as const

const STATE: Record<CliTaskState, string> = {
  starting: 'starting',
  working: 'working',
  done: 'done',
  not_done: 'not done',
  question: 'question',
  stopped: 'stopped without a result line',
  failed: 'turn failed',
  closed: 'session closed',
  dropped: 'no longer waiting',
  halted: 'stopped',
  retried: 'handed out again',
}
const HELD = 'not reported to the chat yet'

const stateOf = (t: CliTask) =>
  t.state !== 'working' || t.now === 'ok'
    ? STATE[t.state]
    : t.now === 'attention'
      ? 'waiting for a person'
      : 'could not check'

/** Work that was interrupted while starting. The app does not continue it, so the caller is told to run again with the same request. */
const resume = (t: CliTask) =>
  t.state === 'starting'
    ? `! ${t.id}: still starting, or interrupted while starting. Run the same task start command again with --retry ${t.id.slice(3)}.\n`
    : ''

function taskPath(id: string, rest = ''): string {
  if (!/^tk_[\w-]+$/.test(id)) throw new UsageError(`Not a task ID: ${id}`)
  return `/tasks/${id}${rest}`
}

/** The calling chat. The server decides whether it is the chat that handed out the work. */
const me = (io: Io) => (io.env.ORCA_AGENT_SESSION_ID ? { me: io.env.ORCA_AGENT_SESSION_ID } : {})

const place = (t: CliTask): [string, string][] => [
  ['Device', t.host],
  ['Worktree', `${t.worktreeId ?? '-'}${t.made ? ' (newly created)' : ''}`],
]

function detail(t: CliTask): string {
  const head = fields([
    ['Title', t.title],
    ['Task', t.id],
    ['State', stateOf(t)],
    ...place(t),
    ['Agent', t.agent],
    ...(t.effort ? ([['Effort', t.effort]] as [string, string][]) : []),
    ['Session', `${t.sessionId}${t.chatClosed ? ' (chat closed)' : ''}`],
    ...(t.retryOf ? ([['Previous task', t.retryOf]] as [string, string][]) : []),
    ...(t.retriedBy ? ([['Handed out again as', t.retriedBy]] as [string, string][]) : []),
  ])
  if (!t.news) return head + resume(t)
  const { state, answer, cut, held } = t.news
  return (
    `${head}\nLatest news: ${STATE[state]}${held ? ` (${HELD})` : ''}\n` +
    (answer ?? '')
      .split(/\r?\n/)
      .map((l) => (answer ? `  ${noControl(l)}\n` : ''))
      .join('') +
    (cut
      ? `! The answer is long, so only the beginning is included. Read the rest with pitter session read ${flat(t.sessionId)}.\n`
      : '')
  )
}

async function start(argv: string[], io: Io): Promise<0> {
  const { values } = args(
    argv,
    {
      agent: text,
      title: text,
      worktree: text,
      new: text,
      from: text,
      base: text,
      model: text,
      effort: text,
      ...common,
    },
    0,
  )
  const agent = required('agent', values.agent)
  const title = required('title', values.title)
  const worktreeId = filled('worktree', values.worktree)
  const name = filled('new', values.new)
  const from = filled('from', values.from)
  const base = filled('base', values.base)
  const model = filled('model', values.model)
  const effort = filled('effort', values.effort)
  if (effort !== undefined && model === undefined) throw new UsageError('Use --effort together with --model.')
  if (name !== undefined && worktreeId !== undefined)
    throw new UsageError('--new and --worktree cannot be used together.')
  if (name === undefined && (from ?? base) !== undefined)
    throw new UsageError('Use --from and --base together with --new.')
  if (values.host !== undefined && (worktreeId ?? from) === undefined)
    throw new UsageError("Use --host only when --worktree or --from gives that device's worktree.")
  const input = {
    ...(await message(values, io)),
    agent,
    title,
    ...(model === undefined ? {} : { model }),
    ...(effort === undefined ? {} : { effort }),
    ...(worktreeId === undefined ? {} : { worktreeId }),
    ...(name === undefined
      ? {}
      : { fresh: { name, ...(from === undefined ? {} : { from }), ...(base === undefined ? {} : { base }) } }),
  }
  const r = await reporting(io, values.json, () =>
    post(io, '/tasks', Started, input, {
      timeoutMs: name === undefined ? START_MS : FRESH_MS,
      again: values.retry !== undefined,
      check: 'pitter task list --all',
      told: true,
    }),
  )
  print(io, values.json, r, () => startedText(r.started))
  return 0
}

function startedText({ task: t, tell, left, setupSkipped, baseChanged }: CliTaskStarted): string {
  return (
    (tell === 'chat'
      ? 'Handed out: the result will be reported to this chat when it ends. You do not have to wait.\n'
      : `Handed out: this chat cannot be notified. Wait with pitter task wait ${t.id}.\n`) +
    fields([['Task', t.id], ...place(t), ['Session', t.sessionId]]) +
    (left === null
      ? '! Could not check whether there are uncommitted changes.\n'
      : left > 0
        ? `! The new worktree does not have ${left} uncommitted change(s).\n`
        : '') +
    (setupSkipped
      ? '! The setup script was not run. It may be turned off in the repository settings or need approval in orca.\n'
      : '') +
    (baseChanged ? '! It branched from a different base than requested. Check the branch.\n' : '')
  )
}

async function list(argv: string[], io: Io): Promise<0> {
  const { values } = args(argv, { all: flag, json }, 0)
  const r = await call(
    io,
    'GET',
    `/tasks${query({ all: values.all ? '1' : undefined, ...me(io) })}`,
    Many,
    undefined,
    READ_MS,
  )
  const line = (t: CliTask) => row([t.id, stateOf(t), t.host, t.title], t.news?.held ? `  (${HELD})` : '')
  print(io, values.json, r, () => r.tasks.map((t) => line(t) + resume(t)).join('') || 'No tasks were handed out.\n')
  return 0
}

async function show(argv: string[], io: Io): Promise<0> {
  const { values, positionals } = args(argv, { json }, 1)
  const r = await call(io, 'GET', taskPath(positionals[0]!), One)
  print(io, values.json, r, () => detail(r.task))
  return 0
}

/** Status to report to the terminal. The server does not tell what it is waiting for. */
const waitingNow = (t: CliTask): Parameters<Report>[0] | undefined =>
  t.now === 'attention' ? { state: 'blocked' } : undefined

/** The final status to report to the terminal. Running out of time is not a failure, so it is only cleared. */
function ended({ task: t, timedOut }: z.infer<typeof Waited>): Parameters<Report>[0] {
  if (timedOut) return waitingNow(t) ?? { state: 'clear' }
  if (t.state === 'question') return { state: 'blocked', kind: 'question' }
  return { state: t.state === 'done' ? 'done' : 'error' }
}

/** 0 only when the agent said it finished. */
async function wait(argv: string[], io: Io): Promise<0 | 1> {
  const { values, positionals } = args(argv, { timeout: text, json }, 1)
  const path = taskPath(positionals[0]!, '/wait')
  let left = integer('timeout', values.timeout, WAIT_DEFAULT_S, WAIT_MAX_S) * 1000
  const deadline = io.now() + left
  const poll = async (report: Report) => {
    for (;;) {
      const timeoutMs = Math.min(Math.ceil(left), CLI_WAIT_SLICE_MS)
      const r = await call(io, 'POST', path, Waited, { ...me(io), timeoutMs }, timeoutMs + WAIT_MARGIN_MS)
      left = deadline - io.now()
      if (!r.timedOut || left < 1000) return r
      report(waitingNow(r.task) ?? { state: 'working' })
    }
  }
  const r = await reporting(io, values.json, poll, ended)
  print(io, values.json, r, () => (r.timedOut ? late(r.task) : detail(r.task)))
  return !r.timedOut && r.task.state === 'done' ? 0 : 1
}

const late = (t: CliTask) =>
  t.state === 'starting'
    ? `Timed out: ${stateOf(t)}.\n${resume(t)}`
    : `Timed out: ${stateOf(t)}. ${
        t.now === 'attention'
          ? 'The agent is waiting for an approval or an answer. Tell the user.'
          : 'Do not hand it out again. Wait again with the same command.'
      }\n`

async function send(argv: string[], io: Io): Promise<0> {
  const { 'body-file': bodyFile, retry } = common
  const { values, positionals } = args(argv, { 'body-file': bodyFile, retry, json }, 1)
  const path = taskPath(positionals[0]!, '/messages')
  const r = await post(io, path, One, await message(values, io), {
    timeoutMs: SEND_MS,
    again: values.retry !== undefined,
    check: 'the assigned session',
  })
  const t = r.task
  print(io, values.json, r, () => `Sent more: ${flat(t.title)}\nTask: ${t.id}\nState: ${stateOf(t)}\n`)
  return 0
}

async function drop(argv: string[], io: Io): Promise<0> {
  const { values, positionals } = args(argv, { json }, 1)
  const r = await call(io, 'POST', taskPath(positionals[0]!, '/drop'), One, me(io), READ_MS)
  const t = r.task
  print(
    io,
    values.json,
    r,
    () =>
      `No longer waiting: ${flat(t.title)}\nTask: ${t.id}\nThe agent and the worktree stay as they are (session ${flat(t.sessionId)}).\n`,
  )
  return 0
}

/** 0 only when the stop was confirmed. */
async function stop(argv: string[], io: Io): Promise<0 | 1> {
  const { values, positionals } = args(argv, { json }, 1)
  const r = await call(io, 'POST', taskPath(positionals[0]!, '/stop'), Stopped, me(io), STOP_MS)
  const t = r.task
  const head = {
    halted: `Stopped: ${flat(t.title)}\n`,
    idle: `No turn to stop: ${flat(t.title)}\n`,
    settled: `The turn ended before the stop: ${flat(t.title)}\n`,
    unconfirmed: `Sent the stop, but could not confirm that it stopped: ${flat(t.title)}\n`,
  }[r.outcome]
  print(
    io,
    values.json,
    r,
    () =>
      `${head}Task: ${t.id}\nState: ${stateOf(t)}\n` +
      (r.outcome === 'unconfirmed'
        ? `Stop it again with the same command, or check with pitter session read ${flat(t.sessionId)}.\n`
        : t.state === 'halted'
          ? `The chat and the worktree stay as they are (session ${flat(t.sessionId)}). Continue with pitter task send, or hand it out again with pitter task retry.\n`
          : '') +
      (r.queued ? '! The last text sent is still queued. It will also run when the next text is sent.\n' : ''),
  )
  return r.outcome === 'unconfirmed' ? 1 : 0
}

async function close(argv: string[], io: Io): Promise<0> {
  const { values, positionals } = args(argv, { json }, 1)
  const r = await call(io, 'POST', taskPath(positionals[0]!, '/close'), One, me(io), SEND_MS)
  const t = r.task
  print(
    io,
    values.json,
    r,
    () =>
      `Chat closed: ${flat(t.title)}\nTask: ${t.id}\nThe worktree and the conversation history stay as they are (${flat(t.worktreeId ?? '-')}).\n`,
  )
  return 0
}

async function retry(argv: string[], io: Io): Promise<0> {
  const { values, positionals } = args(
    argv,
    { agent: text, model: text, effort: text, 'body-file': text, retry: text, json },
    1,
  )
  const path = taskPath(positionals[0]!, '/retry')
  const agent = filled('agent', values.agent)
  const model = filled('model', values.model)
  const effort = filled('effort', values.effort)
  const file = filled('body-file', values['body-file'])
  const session = io.env.ORCA_AGENT_SESSION_ID
  const input = {
    requestId: values.retry === undefined ? io.uuid() : requestId(values.retry),
    ...(file === undefined ? {} : { body: await bodyText(file, io, 'The body is empty, so nothing was handed out.') }),
    ...(agent === undefined ? {} : { agent }),
    ...(model === undefined ? {} : { model }),
    ...(effort === undefined ? {} : { effort }),
    from: { ...(session ? { me: session } : {}), here: await here(io.cwd) },
  }
  const r = await reporting(io, values.json, () =>
    post(io, path, Started, input, {
      timeoutMs: START_MS,
      again: values.retry !== undefined,
      check: 'pitter task list --all',
      told: true,
    }),
  )
  print(io, values.json, r, () => `Again: ${startedText(r.started)}Previous task: ${positionals[0]!}\n`)
  return 0
}

const COMMANDS = new Map(Object.entries({ start, list, show, wait, send, drop, stop, close, retry }))

/** Commands that hand work to another agent. */
export async function task(command: string | undefined, argv: string[], io: Io): Promise<0 | 1> {
  const found = COMMANDS.get(command ?? '')
  if (!found) throw new UsageError(`Unknown task command: ${command ?? '(none)'}`)
  return await found(argv, io)
}
