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

/** 새 워크트리를 만드는 시간(200초)까지 기다린다. */
const FRESH_MS = 280_000
/** 서버가 멈춘 것을 확인하는 시간(10초)에 여유를 둔다. */
const STOP_MS = 40_000
const flag = { type: 'boolean' } as const

const STATE: Record<CliTaskState, string> = {
  starting: '시작하는 중',
  working: '하는 중',
  done: '끝냄',
  not_done: '못 끝냄',
  question: '질문',
  stopped: '표시 없이 멈춤',
  failed: '차례 실패',
  closed: '세션 닫힘',
  dropped: '그만 기다림',
  halted: '멈춤',
  retried: '다시 맡김',
}
const HELD = '아직 채팅에 알리지 못했다'

const stateOf = (t: CliTask) =>
  t.state !== 'working' || t.now === 'ok' ? STATE[t.state] : t.now === 'attention' ? '사람을 기다림' : '확인 못 함'

/** 시작하다 만 일. 앱이 이어서 하지 않으므로 같은 요청으로 다시 부르게 한다. */
const resume = (t: CliTask) =>
  t.state === 'starting'
    ? `! ${t.id}: 아직 시작하는 중이거나 시작하다 멈췄다. 처음과 같은 task start 명령에 --retry ${t.id.slice(3)} 를 붙여 다시 실행한다.\n`
    : ''

function taskPath(id: string, rest = ''): string {
  if (!/^tk_[\w-]+$/.test(id)) throw new UsageError(`작업 ID가 아니다: ${id}`)
  return `/tasks/${id}${rest}`
}

/** 부른 채팅. 맡긴 채팅인지 서버가 가린다. */
const me = (io: Io) => (io.env.ORCA_AGENT_SESSION_ID ? { me: io.env.ORCA_AGENT_SESSION_ID } : {})

const place = (t: CliTask): [string, string][] => [
  ['기기', t.host],
  ['워크트리', `${t.worktreeId ?? '-'}${t.made ? ' (새로 만듦)' : ''}`],
]

function detail(t: CliTask): string {
  const head = fields([
    ['제목', t.title],
    ['작업', t.id],
    ['상태', stateOf(t)],
    ...place(t),
    ['에이전트', t.agent],
    ...(t.effort ? ([['강도', t.effort]] as [string, string][]) : []),
    ['세션', `${t.sessionId}${t.chatClosed ? ' (채팅 닫음)' : ''}`],
    ...(t.retryOf ? ([['앞 작업', t.retryOf]] as [string, string][]) : []),
    ...(t.retriedBy ? ([['다시 맡긴 작업', t.retriedBy]] as [string, string][]) : []),
  ])
  if (!t.news) return head + resume(t)
  const { state, answer, cut, held } = t.news
  return (
    `${head}\n마지막 소식: ${STATE[state]}${held ? `(${HELD})` : ''}\n` +
    (answer ?? '')
      .split(/\r?\n/)
      .map((l) => (answer ? `  ${noControl(l)}\n` : ''))
      .join('') +
    (cut ? `! 답이 길어 앞부분만 실었다. pitter session read ${flat(t.sessionId)} 로 나머지를 읽는다.\n` : '')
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
  if (effort !== undefined && model === undefined) throw new UsageError('--effort는 --model과 함께 쓴다.')
  if (name !== undefined && worktreeId !== undefined) throw new UsageError('--new와 --worktree는 함께 쓸 수 없다.')
  if (name === undefined && (from ?? base) !== undefined) throw new UsageError('--from과 --base는 --new와 함께 쓴다.')
  if (values.host !== undefined && (worktreeId ?? from) === undefined)
    throw new UsageError('--host는 그 기기의 워크트리를 --worktree나 --from에 줄 때만 쓴다.')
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
      check: 'pitter task list --all 로',
      told: true,
    }),
  )
  print(io, values.json, r, () => startedText(r.started))
  return 0
}

function startedText({ task: t, tell, left, setupSkipped, baseChanged }: CliTaskStarted): string {
  return (
    (tell === 'chat'
      ? '맡김: 끝나면 이 채팅으로 알린다. 기다리지 않아도 된다.\n'
      : `맡김: 이 채팅으로는 알릴 수 없다. pitter task wait ${t.id} 로 기다린다.\n`) +
    fields([['작업', t.id], ...place(t), ['세션', t.sessionId]]) +
    (left === null
      ? '! 커밋하지 않은 변경이 있는지 확인하지 못했다.\n'
      : left > 0
        ? `! 커밋하지 않은 변경 ${left}개는 새 워크트리에 없다.\n`
        : '') +
    (setupSkipped
      ? '! 준비 스크립트를 실행하지 않았다. 저장소 설정에서 껐거나 orca에서 승인이 필요할 수 있다.\n'
      : '') +
    (baseChanged ? '! 요청한 기준 대신 다른 기준에서 갈라졌다. 브랜치를 확인한다.\n' : '')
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
  print(io, values.json, r, () => r.tasks.map((t) => line(t) + resume(t)).join('') || '맡긴 일이 없다.\n')
  return 0
}

async function show(argv: string[], io: Io): Promise<0> {
  const { values, positionals } = args(argv, { json }, 1)
  const r = await call(io, 'GET', taskPath(positionals[0]!), One)
  print(io, values.json, r, () => detail(r.task))
  return 0
}

/** 터미널에 알릴 상태. 무엇을 기다리는지는 서버가 구분하지 않는다. */
const waitingNow = (t: CliTask): Parameters<Report>[0] | undefined =>
  t.now === 'attention' ? { state: 'blocked' } : undefined

/** 터미널에 알릴 마지막 상태. 시간이 지난 것은 실패가 아니라서 지우기만 한다. */
function ended({ task: t, timedOut }: z.infer<typeof Waited>): Parameters<Report>[0] {
  if (timedOut) return waitingNow(t) ?? { state: 'clear' }
  if (t.state === 'question') return { state: 'blocked', kind: 'question' }
  return { state: t.state === 'done' ? 'done' : 'error' }
}

/** 끝냈다고 했을 때만 0. */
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
    ? `시간 초과: ${stateOf(t)}.\n${resume(t)}`
    : `시간 초과: ${stateOf(t)}. ${
        t.now === 'attention'
          ? '맡은 쪽이 승인이나 답을 기다린다. 사용자에게 알린다.'
          : '다시 맡기지 말고 같은 명령으로 다시 기다린다.'
      }\n`

async function send(argv: string[], io: Io): Promise<0> {
  const { 'body-file': bodyFile, retry } = common
  const { values, positionals } = args(argv, { 'body-file': bodyFile, retry, json }, 1)
  const path = taskPath(positionals[0]!, '/messages')
  const r = await post(io, path, One, await message(values, io), {
    timeoutMs: SEND_MS,
    again: values.retry !== undefined,
    check: '맡은 세션을 읽어',
  })
  const t = r.task
  print(io, values.json, r, () => `이어서 맡김: ${flat(t.title)}\n작업: ${t.id}\n상태: ${stateOf(t)}\n`)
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
      `그만 기다림: ${flat(t.title)}\n작업: ${t.id}\n에이전트와 워크트리는 그대로 있다(세션 ${flat(t.sessionId)}).\n`,
  )
  return 0
}

/** 멈춘 것을 확인했을 때만 0. */
async function stop(argv: string[], io: Io): Promise<0 | 1> {
  const { values, positionals } = args(argv, { json }, 1)
  const r = await call(io, 'POST', taskPath(positionals[0]!, '/stop'), Stopped, me(io), STOP_MS)
  const t = r.task
  const head = {
    halted: `멈춤: ${flat(t.title)}\n`,
    idle: `멈출 차례가 없다: ${flat(t.title)}\n`,
    settled: `멈추기 전에 차례가 끝났다: ${flat(t.title)}\n`,
    unconfirmed: `정지를 보냈지만 멈춘 것을 확인하지 못했다: ${flat(t.title)}\n`,
  }[r.outcome]
  print(
    io,
    values.json,
    r,
    () =>
      `${head}작업: ${t.id}\n상태: ${stateOf(t)}\n` +
      (r.outcome === 'unconfirmed'
        ? `같은 명령으로 다시 멈추거나 pitter session read ${flat(t.sessionId)} 로 확인한다.\n`
        : t.state === 'halted'
          ? `채팅과 워크트리는 그대로 있다(세션 ${flat(t.sessionId)}). pitter task send 로 이어 가거나 pitter task retry 로 다시 맡긴다.\n`
          : '') +
      (r.queued ? '! 마지막으로 보낸 글이 대기로 남았다. 다음에 글을 보내면 그 글도 실행된다.\n' : ''),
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
      `채팅 닫음: ${flat(t.title)}\n작업: ${t.id}\n워크트리와 대화 기록은 그대로 있다(${flat(t.worktreeId ?? '-')}).\n`,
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
    ...(file === undefined ? {} : { body: await bodyText(file, io, '본문이 비어 있어 맡기지 않았다.') }),
    ...(agent === undefined ? {} : { agent }),
    ...(model === undefined ? {} : { model }),
    ...(effort === undefined ? {} : { effort }),
    from: { ...(session ? { me: session } : {}), here: await here(io.cwd) },
  }
  const r = await reporting(io, values.json, () =>
    post(io, path, Started, input, {
      timeoutMs: START_MS,
      again: values.retry !== undefined,
      check: 'pitter task list --all 로',
      told: true,
    }),
  )
  print(io, values.json, r, () => `다시 ${startedText(r.started)}앞 작업: ${positionals[0]!}\n`)
  return 0
}

const COMMANDS = new Map(Object.entries({ start, list, show, wait, send, drop, stop, close, retry }))

/** 다른 에이전트에게 일을 맡기는 명령. */
export async function task(command: string | undefined, argv: string[], io: Io): Promise<0 | 1> {
  const found = COMMANDS.get(command ?? '')
  if (!found) throw new UsageError(`모르는 일 명령: ${command ?? '(없음)'}`)
  return await found(argv, io)
}
