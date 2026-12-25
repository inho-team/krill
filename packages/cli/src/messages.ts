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

// 서버가 대상을 찾고(7초) orca의 답을 기다리는(호출마다 30초) 시간보다 길게 잡는다.
export const SEND_MS = 45_000
export const START_MS = 90_000
export const READ_MS = 30_000
// 대상을 찾고(7초), 걸린 것을 읽고, 정지를 보내 확인하고(10초), 닫고 확인하는(5초) 시간. orca 호출은 저마다 30초까지 걸린다.
const HALT_MS = 90_000
/** 대기는 물은 시간에 이만큼을 더 준다. */
export const WAIT_MARGIN_MS = 20_000
export const WAIT_DEFAULT_S = 60
export const WAIT_MAX_S = 600
const READ_DEFAULT = 20

function sessionId(s: string): string {
  if (!s.trim()) throw new UsageError('세션 ID가 필요하다.')
  return s
}

export const common = { 'body-file': text, host: text, retry: text, json }
type Common = { 'body-file'?: string; host?: string; retry?: string }

/** 보낼 것. 요청 ID는 보내기 전에 정해, 응답을 잃어도 같은 ID로 다시 부를 수 있게 한다. */
export async function message(values: Common, io: Io): Promise<CliSend> {
  const path = required('body-file', values['body-file'])
  const host = filled('host', values.host)
  const id = values.retry === undefined ? io.uuid() : requestId(values.retry)
  return {
    requestId: id,
    body: await bodyText(path, io, '본문이 비어 있어 보내지 않았다.'),
    ...(host === undefined ? {} : { host }),
    from: await sender(io),
  }
}

/** 명령을 부른 쪽. */
async function sender(io: Io): Promise<CliSender> {
  const me = io.env.ORCA_AGENT_SESSION_ID
  return { ...(me ? { me } : {}), here: await here(io.cwd) }
}

/** 보내는 요청. 결과를 모르면 같은 요청 ID로 다시 부르게 한다. check: 처음 보낸 글의 결과를 확인하는 다른 방법. */
export async function post<T>(
  io: Io,
  path: string,
  schema: z.ZodType<T>,
  input: { requestId: string },
  o: {
    timeoutMs: number
    again: boolean
    check: string
    /** 서버의 답이 처음 요청의 결과까지 말해 준다. */ told?: boolean
  },
): Promise<T> {
  try {
    return await call(io, 'POST', path, schema, input, o.timeoutMs)
  } catch (e) {
    if (e instanceof OutcomeUnknown)
      throw new CliError(
        `${e.message} 보냈는지 알 수 없다. 같은 명령에 --retry ${input.requestId} 를 붙여 다시 실행한다. 이미 도착했으면 두 번 보내지 않는다.`,
      )
    // 다시 부른 요청이 실패해도 처음 보낸 글의 결과는 그대로 모른다.
    if (o.again && e instanceof CliError && !(o.told && e.code))
      throw new CliError(
        `${e.message} 처음 보낸 글이 도착했는지는 아직 모른다. 같은 --retry ${input.requestId} 로 다시 실행하거나 ${o.check} 확인한다.`,
      )
    throw e
  }
}

const CHECK = '세션을 읽어'
const receipt = (s: CliSent) => `기기: ${flat(s.host)}\n세션: ${flat(s.sessionId)}\n요청 ID: ${s.requestId}\n`

export async function start(argv: string[], io: Io): Promise<0> {
  const { values } = args(argv, { agent: text, member: text, worktree: text, ...common }, 0)
  if (values.agent !== undefined && values.member !== undefined)
    throw new UsageError('--agent와 --member 가운데 하나만 쓴다.')
  const who =
    values.member === undefined
      ? { agent: required('agent', values.agent) }
      : { member: required('member', values.member) }
  const worktreeId = required('worktree', values.worktree)
  const input = { ...(await message(values, io)), ...who, worktreeId }
  const r = await reporting(io, values.json, () =>
    post(io, '/sessions', Sent, input, { timeoutMs: START_MS, again: values.retry !== undefined, check: CHECK }),
  )
  print(io, values.json, r, () => `시작함: 새 채팅에 첫 글을 전달했다.\n${receipt(r.sent)}`)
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
  const how = r.sent.delivery === 'queued' ? '상대의 지금 차례가 끝나면 전달된다.' : '상대에게 전달했다.'
  print(io, values.json, r, () => `보냄: ${how}\n${receipt(r.sent)}`)
  return 0
}

const OUTCOME = {
  success: '끝남: 상대가 답했다.',
  failure: '끝남: 상대의 차례가 실패했다.',
  cancellation: '끝남: 상대의 차례가 취소됐다.',
}
const STAGE = {
  queued: '아직 상대의 차례를 기다린다.',
  submitted: '전달됐지만 아직 시작하지 않았다.',
  turn_running: '상대가 아직 일하는 중이다.',
}
const BLOCKED = {
  permission: '멈춤: 상대가 사람의 승인을 기다린다.',
  question: '멈춤: 상대가 사람의 답을 기다린다.',
  person: '멈춤: 상대가 사람을 기다린다(승인이나 질문). 보낸 글은 그 뒤에 전달된다.',
}

function verdict(w: CliWait): string {
  switch (w.status) {
    case 'done':
      return `${OUTCOME[w.outcome]}${w.shared ? ' 다른 메시지와 같은 차례에 처리됐다.' : ''}\n`
    case 'timed_out':
      return w.blockedOn
        ? `${BLOCKED[w.blockedOn]} 사용자에게 알린다.\n`
        : `시간 초과: ${STAGE[w.stage]} 다시 보내지 말고 같은 요청 ID로 다시 기다린다.\n`
    case 'refused':
      return `거부됨: 상대가 처리하지 않았다(${flat(w.reason)}).\n`
    default:
      return `알 수 없음: 끝났는지 확인할 수 없다(${flat(w.reason)}).\n`
  }
}

const answered = (w: CliWait) => w.status === 'done' && w.outcome === 'success'

/** 터미널에 알릴 마지막 상태. 시간이 지난 것은 실패가 아니라서 지우기만 한다. */
function ended(w: CliWait): Parameters<Report>[0] {
  if (w.status !== 'timed_out') return { state: answered(w) ? 'done' : 'error' }
  if (!w.blockedOn) return { state: 'clear' }
  return { state: 'blocked', ...(w.blockedOn === 'person' ? {} : { kind: w.blockedOn }) }
}

/** 답했을 때만 0. */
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
      // 1초도 안 남았으면 그만둔다. 너무 짧게 물으면 orca가 상태를 읽기 전에 끝나 결과를 모른다고 답한다.
      if (r.wait.status !== 'timed_out' || r.wait.blockedOn || left < 1000) return r
    }
  }
  const r = await reporting(io, values.json, poll, (r) => ended(r.wait))
  print(io, values.json, r, () => verdict(r.wait))
  return answered(r.wait) ? 0 : 1
}

const block = (title: string, e: { text: string; shortened: boolean }) =>
  `${title}${e.shortened ? ' (줄인 글)' : ''}:\n${e.text
    .split(/\r?\n/)
    .map((l) => `  ${noControl(l)}\n`)
    .join('')}`

function entry(e: CliEntry): string {
  switch (e.kind) {
    case 'message':
      return block(flat(e.role), e)
    case 'tool':
      return `도구: ${flat(e.name)}${e.state ? `  ${flat(e.state)}` : ''}\n`
    case 'error':
      return block('오류', e)
    default:
      return block(`${e.kind === 'approval' ? '승인 요청' : '질문'}${e.pending ? ' (대기 중)' : ''}`, e)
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
      (r.read.entries.map(entry).join('') || '대화가 없다.\n') + (r.read.limited ? '! 대화의 일부만 읽었다.\n' : ''),
  )
  return 0
}

const flag = { type: 'boolean' } as const
const HEAD: Record<CliSessionHalt['outcome'], string> = {
  stopped: '멈춤',
  idle: '멈출 차례가 없다',
  unstopped: '정지를 보냈지만 멈춘 것을 확인하지 못했다',
  closed: '채팅 닫음',
  already: '이미 닫혀 있다',
  unclosed: '닫기를 보냈지만 닫힌 것을 확인하지 못했다',
}

function haltText(h: CliSessionHalt, closing: boolean): string {
  const id = flat(h.sessionId)
  const head = `${HEAD[h.outcome]}: ${flat(h.title ?? '') || '(제목 없음)'}\n기기: ${flat(h.host)}\n세션: ${id}\n`
  if (h.outcome === 'already') return head
  const gone = h.outcome === 'closed'
  const failed = h.outcome === 'unstopped' || h.outcome === 'unclosed'
  return (
    head +
    (gone ? `대화 기록, 워크트리, 브랜치는 그대로 있다(${flat(h.worktreeId ?? '-')}).\n` : '') +
    (h.outcome === 'unstopped' && closing ? '채팅은 닫지 않았다.\n' : '') +
    (failed ? `pitter session show ${id} 로 확인하고 같은 명령을 다시 실행한다.\n` : '') +
    (h.outcome === 'stopped' ? '채팅은 그대로 있다.\n' : '') +
    (h.waited ? '! 사람의 답(승인이나 질문)을 기다리던 채팅이다.\n' : '') +
    (h.queued === null
      ? '! 대기 중인 글이 있는지는 알 수 없다.\n'
      : h.queued
        ? `! 대기 중인 글 ${h.queued}개가 ${gone ? '실행되지 않은 채 닫혔다' : '남았다. 다음에 글을 보내면 함께 실행될 수 있다'}.\n`
        : '') +
    (h.ended ? `! 멈추면서 백그라운드 작업 ${h.ended}개도 끝났다.\n` : '') +
    (h.background === null
      ? '! 백그라운드 작업이 있는지는 알 수 없다.\n'
      : h.background
        ? `! 백그라운드 작업 ${h.background}개가 ${gone ? '돌던 채로 닫혔다' : '아직 돈다'}.\n`
        : '')
  )
}

async function halt(io: Io, id: string, act: 'stop' | 'close', input: object, asJson: boolean | undefined) {
  const path = `/sessions/${encodeURIComponent(sessionId(id))}/${act}`
  const r = await call(io, 'POST', path, Halted, { ...input, from: await sender(io) }, HALT_MS)
  print(io, asJson, r, () => haltText(r.halt, act === 'close'))
  return r.halt.outcome === 'unstopped' || r.halt.outcome === 'unclosed' ? 1 : 0
}

/** 지금 차례만 멈춘다. 확인하지 못했을 때만 1. */
export async function stop(argv: string[], io: Io): Promise<0 | 1> {
  const { values, positionals } = args(argv, { host: text, json }, 1)
  const host = filled('host', values.host)
  return await halt(io, positionals[0]!, 'stop', host === undefined ? {} : { host }, values.json)
}

/** 채팅을 닫는다. 확인하지 못했을 때만 1. */
export async function close(argv: string[], io: Io): Promise<0 | 1> {
  const { values, positionals } = args(argv, { stop: flag, host: text, json }, 1)
  const host = filled('host', values.host)
  const input = { stop: values.stop === true, ...(host === undefined ? {} : { host }) }
  return await halt(io, positionals[0]!, 'close', input, values.json)
}
