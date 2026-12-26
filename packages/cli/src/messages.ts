import {
  CLI_READ_MAX,
  CLI_WAIT_SLICE_MS,
  CliRead,
  CliSent,
  CliSessionHalt,
  CliWait,
  type CliEntry,
  type CliSend,
  type CliSender,
} from '@pitter/protocol'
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
import { call, CliError, OutcomeUnknown } from './client.js'
import { print, query } from './lookup.js'
import { here } from './here.js'
import { reporting, type Report } from './program-status.js'
import type { Io } from './run.js'

const Sent = z.object({ sent: CliSent })
const Wait = z.object({ wait: CliWait })
const Read = z.object({ read: CliRead })
const Halted = z.object({ halt: CliSessionHalt })

// Longer than the time the server takes to find the target (7 seconds) and wait for orca's answer (30 seconds per call).
export const SEND_MS = 45_000
export const START_MS = 90_000
export const READ_MS = 30_000
// Time to find the target (7 seconds), read what is pending, send and confirm the stop (10 seconds), then close and confirm it (5 seconds). Each orca call can take up to 30 seconds.
const HALT_MS = 90_000
/** Waiting gets this much more than the time asked for. */
export const WAIT_MARGIN_MS = 20_000
export const WAIT_DEFAULT_S = 60
export const WAIT_MAX_S = 600
const READ_DEFAULT = 20

function sessionId(s: string): string {
  if (!s.trim()) throw new UsageError('A session ID is required.')
  return s
}

export const common = { 'body-file': text, host: text, retry: text, json }
type Common = { 'body-file'?: string; host?: string; retry?: string }

/** What to send. The request ID is decided before sending, so that the same ID can be used again even if the response is lost. */
export async function message(values: Common, io: Io): Promise<CliSend> {
  const path = required('body-file', values['body-file'])
  const host = filled('host', values.host)
  const id = values.retry === undefined ? io.uuid() : requestId(values.retry)
  return {
    requestId: id,
    body: await bodyText(path, io, 'The body is empty, so nothing was sent.'),
    ...(host === undefined ? {} : { host }),
    from: await sender(io),
  }
}

/** The caller of the command. */
async function sender(io: Io): Promise<CliSender> {
  const me = io.env.ORCA_AGENT_SESSION_ID
  return { ...(me ? { me } : {}), here: await here(io.cwd) }
}

/** A sending request. If the result is unknown, tells the caller to run again with the same request ID. check: where else to look for the result of the first text. */
export async function post<T>(
  io: Io,
  path: string,
  schema: z.ZodType<T>,
  input: { requestId: string },
  o: {
    timeoutMs: number
    again: boolean
    check: string
    /** The server's answer also tells the result of the first request. */ told?: boolean
  },
): Promise<T> {
  try {
    return await call(io, 'POST', path, schema, input, o.timeoutMs)
  } catch (e) {
    if (e instanceof OutcomeUnknown)
      throw new CliError(
        `${e.message} It is unknown whether it was sent. Run the same command again with --retry ${input.requestId}. If it already arrived, it is not sent twice.`,
      )
    // Even if the repeated request fails, the result of the first text is still unknown.
    if (o.again && e instanceof CliError && !(o.told && e.code))
      throw new CliError(
        `${e.message} It is still unknown whether the first text arrived. Run again with the same --retry ${input.requestId}, or check ${o.check}.`,
      )
    throw e
  }
}

const CHECK = 'the session'
const receipt = (s: CliSent) => `Device: ${flat(s.host)}\nSession: ${flat(s.sessionId)}\nRequest ID: ${s.requestId}\n`

export async function start(argv: string[], io: Io): Promise<0> {
  const { values } = args(argv, { agent: text, member: text, worktree: text, ...common }, 0)
  if (values.agent !== undefined && values.member !== undefined)
    throw new UsageError('Use only one of --agent and --member.')
  const who =
    values.member === undefined
      ? { agent: required('agent', values.agent) }
      : { member: required('member', values.member) }
  const worktreeId = required('worktree', values.worktree)
  const input = { ...(await message(values, io)), ...who, worktreeId }
  const r = await reporting(io, values.json, () =>
    post(io, '/sessions', Sent, input, { timeoutMs: START_MS, again: values.retry !== undefined, check: CHECK }),
  )
  print(io, values.json, r, () => `Started: the first text was delivered to the new chat.\n${receipt(r.sent)}`)
  return 0
}

export async function send(argv: string[], io: Io): Promise<0> {
  const { values, positionals } = args(argv, common, 1)
  const id = sessionId(positionals[0]!)
  const r = await post(io, `/sessions/${encodeURIComponent(id)}/messages`, Sent, await message(values, io), {
    timeoutMs: SEND_MS,
    again: values.retry !== undefined,
    check: CHECK,
  })
  const how =
    r.sent.delivery === 'queued'
      ? 'It will be delivered when the current turn of the agent ends.'
      : 'It was delivered to the agent.'
  print(io, values.json, r, () => `Sent: ${how}\n${receipt(r.sent)}`)
  return 0
}

const OUTCOME = {
  success: 'Ended: the agent answered.',
  failure: 'Ended: the turn failed.',
  cancellation: 'Ended: the turn was canceled.',
}
const STAGE = {
  queued: 'The message is still waiting for its turn.',
  submitted: 'The message was delivered but has not started yet.',
  turn_running: 'The agent is still working.',
}
const BLOCKED = {
  permission: 'Blocked: the agent is waiting for approval from a person.',
  question: 'Blocked: the agent is waiting for an answer from a person.',
  person:
    'Blocked: the agent is waiting for a person (an approval or a question). The message is delivered after that.',
}

function verdict(w: CliWait): string {
  switch (w.status) {
    case 'done':
      return `${OUTCOME[w.outcome]}${w.shared ? ' It was handled in the same turn as another message.' : ''}\n`
    case 'timed_out':
      return w.blockedOn
        ? `${BLOCKED[w.blockedOn]} Tell the user.\n`
        : `Timed out: ${STAGE[w.stage]} Do not send it again. Wait again with the same request ID.\n`
    case 'refused':
      return `Refused: the agent did not handle it (${flat(w.reason)}).\n`
    default:
      return `Unknown: cannot tell whether it ended (${flat(w.reason)}).\n`
  }
}

const answered = (w: CliWait) => w.status === 'done' && w.outcome === 'success'

/** The final status to report to the terminal. Running out of time is not a failure, so it is only cleared. */
function ended(w: CliWait): Parameters<Report>[0] {
  if (w.status !== 'timed_out') return { state: answered(w) ? 'done' : 'error' }
  if (!w.blockedOn) return { state: 'clear' }
  return { state: 'blocked', ...(w.blockedOn === 'person' ? {} : { kind: w.blockedOn }) }
}

/** 0 only when the agent answered. */
export async function wait(argv: string[], io: Io): Promise<0 | 1> {
  const { values, positionals } = args(argv, { timeout: text, host: text, json }, 1)
  const id = requestId(positionals[0]!)
  const deadline = io.now() + integer('timeout', values.timeout, WAIT_DEFAULT_S, WAIT_MAX_S) * 1000
  const host = filled('host', values.host)
  const poll = async () => {
    let left = deadline - io.now()
    for (;;) {
      const ms = Math.min(Math.ceil(left), CLI_WAIT_SLICE_MS)
      const path = `/requests/${id}/wait${query({ timeoutMs: String(ms), host })}`
      const r = await call(io, 'GET', path, Wait, undefined, ms + WAIT_MARGIN_MS)
      left = deadline - io.now()
      // Gives up when less than 1 second is left. If asked for too short a time, orca ends before reading the state and answers that the result is unknown.
      if (r.wait.status !== 'timed_out' || r.wait.blockedOn || left < 1000) return r
    }
  }
  const r = await reporting(io, values.json, poll, (r) => ended(r.wait))
  print(io, values.json, r, () => verdict(r.wait))
  return answered(r.wait) ? 0 : 1
}

const block = (title: string, e: { text: string; shortened: boolean }) =>
  `${title}${e.shortened ? ' (shortened)' : ''}:\n${e.text
    .split(/\r?\n/)
    .map((l) => `  ${noControl(l)}\n`)
    .join('')}`

function entry(e: CliEntry): string {
  switch (e.kind) {
    case 'message':
      return block(flat(e.role), e)
    case 'tool':
      return `Tool: ${flat(e.name)}${e.state ? `  ${flat(e.state)}` : ''}\n`
    case 'error':
      return block('Error', e)
    default:
      return block(`${e.kind === 'approval' ? 'Approval request' : 'Question'}${e.pending ? ' (pending)' : ''}`, e)
  }
}

export async function read(argv: string[], io: Io): Promise<0> {
  const { values, positionals } = args(argv, { limit: text, host: text, json }, 1)
  const id = sessionId(positionals[0]!)
  const limit = integer('limit', values.limit, READ_DEFAULT, CLI_READ_MAX)
  const path = `/sessions/${encodeURIComponent(id)}/entries${query({ limit: String(limit), host: filled('host', values.host) })}`
  const r = await call(io, 'GET', path, Read, undefined, READ_MS)
  print(
    io,
    values.json,
    r,
    () =>
      (r.read.entries.map(entry).join('') || 'No conversation.\n') +
      (r.read.limited ? '! Only part of the conversation was read.\n' : ''),
  )
  return 0
}

const flag = { type: 'boolean' } as const
const HEAD: Record<CliSessionHalt['outcome'], string> = {
  stopped: 'Stopped',
  idle: 'No turn to stop',
  unstopped: 'Sent the stop, but could not confirm that it stopped',
  closed: 'Chat closed',
  already: 'Already closed',
  unclosed: 'Sent the close, but could not confirm that it closed',
}

function haltText(h: CliSessionHalt, closing: boolean): string {
  const id = flat(h.sessionId)
  const head = `${HEAD[h.outcome]}: ${flat(h.title ?? '') || '(no title)'}\nDevice: ${flat(h.host)}\nSession: ${id}\n`
  if (h.outcome === 'already') return head
  const gone = h.outcome === 'closed'
  const failed = h.outcome === 'unstopped' || h.outcome === 'unclosed'
  return (
    head +
    (gone ? `The conversation history, worktree and branch stay as they are (${flat(h.worktreeId ?? '-')}).\n` : '') +
    (h.outcome === 'unstopped' && closing ? 'The chat was not closed.\n' : '') +
    (failed ? `Check with pitter session show ${id}, then run the same command again.\n` : '') +
    (h.outcome === 'stopped' ? 'The chat stays open.\n' : '') +
    (h.waited ? "! This chat was waiting for a person's answer (an approval or a question).\n" : '') +
    (h.queued === null
      ? '! It is unknown whether there are queued messages.\n'
      : h.queued
        ? `! Queued messages: ${h.queued}. ${gone ? 'They were closed without running' : 'They may run together with the next message you send'}.\n`
        : '') +
    (h.ended ? `! Stopping also ended background jobs (${h.ended}).\n` : '') +
    (h.background === null
      ? '! It is unknown whether there are background jobs.\n'
      : h.background
        ? `! Background jobs ${gone ? 'running when the chat closed' : 'still running'}: ${h.background}.\n`
        : '')
  )
}

async function halt(io: Io, id: string, act: 'stop' | 'close', input: object, asJson: boolean | undefined) {
  const path = `/sessions/${encodeURIComponent(sessionId(id))}/${act}`
  const r = await call(io, 'POST', path, Halted, { ...input, from: await sender(io) }, HALT_MS)
  print(io, asJson, r, () => haltText(r.halt, act === 'close'))
  return r.halt.outcome === 'unstopped' || r.halt.outcome === 'unclosed' ? 1 : 0
}

/** Stops only the current turn. 1 only when it could not be confirmed. */
export async function stop(argv: string[], io: Io): Promise<0 | 1> {
  const { values, positionals } = args(argv, { host: text, json }, 1)
  const host = filled('host', values.host)
  return await halt(io, positionals[0]!, 'stop', host === undefined ? {} : { host }, values.json)
}

/** Closes the chat. 1 only when it could not be confirmed. */
export async function close(argv: string[], io: Io): Promise<0 | 1> {
  const { values, positionals } = args(argv, { stop: flag, host: text, json }, 1)
  const host = filled('host', values.host)
  const input = { stop: values.stop === true, ...(host === undefined ? {} : { host }) }
  return await halt(io, positionals[0]!, 'close', input, values.json)
}
