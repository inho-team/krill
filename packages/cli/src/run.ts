import { readFileSync } from 'node:fs'
import { parseArgs, type ParseArgsConfig } from 'node:util'
import {
  CliTicket,
  parseTicketKey,
  TICKET_KEY_PREFIX,
  TICKET_STATUSES,
  type CliTicketCreate,
  type CliTicketUpdate,
  type TicketStatus,
} from '@krill/protocol'
import * as z from 'zod'
import { call, CliError } from './client.js'
import { skillGuide, skillNames } from './skills.js'

export type Io = {
  out(s: string): void
  err(s: string): void
  env: NodeJS.ProcessEnv
  home: string
  stdin(): Promise<string>
  fetch: typeof fetch
}

/** 잘못된 사용법(종료 코드 2). */
class UsageError extends Error {}
/** --help를 받았다(종료 코드 0). */
class HelpAsked extends Error {}

const isHelp = (s: string | undefined) => s === '--help' || s === '-h'

const USAGE = `사용법:
  krill ticket list [--status ${TICKET_STATUSES.join('|')}] [--json]
  krill ticket show KRL-12 [--json]
  krill ticket create --title "제목" [--body-file 파일|-] [--json]
  krill ticket update KRL-12 [--status 상태] [--link "PR #52"] [--json]
  krill skills list
  krill skills get <이름>
`

const One = z.object({ ticket: CliTicket })
const Many = z.object({ tickets: z.array(CliTicket) })

/** 한 줄 값. 줄바꿈으로 다른 줄을 흉내 내지 못하게 공백을 접는다. */
const flat = (s: string) => s.replace(/\s+/g, ' ')

const line = (t: CliTicket) => `${t.key}  ${t.status}  ${flat(t.title)}  ${t.assignee ?? '미배정'}\n`

const detail = (t: CliTicket) =>
  [
    `${t.key}  ${flat(t.title)}`,
    `상태: ${t.status}`,
    `담당: ${t.assignee ?? '미배정'}`,
    ...(t.tag ? [`태그: ${flat(t.tag)}`] : []),
    ...(t.link ? [`링크: ${flat(t.link)}`] : []),
    ...(t.body ? ['', t.body] : []),
  ].join('\n') + '\n'

/** 옵션과 위치 인자를 읽는다. 위치 인자 수가 다르면 사용법 오류. */
function args<T extends NonNullable<ParseArgsConfig['options']>>(argv: string[], options: T, count: number) {
  let parsed
  try {
    parsed = parseArgs({
      args: argv,
      options: { ...options, help: { type: 'boolean', short: 'h' } as const },
      allowPositionals: true,
      strict: true,
    })
  } catch (e) {
    throw new UsageError((e as Error).message)
  }
  if ((parsed.values as { help?: boolean }).help) throw new HelpAsked()
  if (parsed.positionals.length !== count) throw new UsageError('인자 수가 맞지 않다.')
  return parsed
}

function status(s: string | undefined): TicketStatus | undefined {
  if (s === undefined) return undefined
  const found = TICKET_STATUSES.find((x) => x === s)
  if (!found) throw new UsageError(`모르는 상태: ${s}`)
  return found
}

function key(s: string): string {
  const n = parseTicketKey(s)
  if (n === undefined) throw new UsageError(`티켓 키가 아니다: ${s}`)
  return `${TICKET_KEY_PREFIX}-${n}`
}

async function bodyText(path: string, io: Io): Promise<string> {
  let body: string
  try {
    body = path === '-' ? await io.stdin() : readFileSync(path, 'utf8')
  } catch (e) {
    throw new CliError(`본문 파일을 읽을 수 없다: ${path}(${(e as NodeJS.ErrnoException).code})`)
  }
  // 명령으로는 본문을 고칠 수 없으니, 빠진 본문을 성공으로 넘기지 않는다.
  if (!body.trim()) throw new CliError('본문이 비어 있어 티켓을 만들지 않았다.')
  return body
}

const json = { type: 'boolean' } as const
const text = { type: 'string' } as const

async function ticket(command: string | undefined, argv: string[], io: Io): Promise<void> {
  const show = (asJson: boolean | undefined, t: CliTicket, human: (t: CliTicket) => string) =>
    io.out(asJson ? `${JSON.stringify({ ticket: t })}\n` : human(t))
  switch (command) {
    case 'list': {
      const { values } = args(argv, { status: text, json }, 0)
      const only = status(values.status)
      const r = await call(io, 'GET', `/tickets${only ? `?status=${only}` : ''}`, Many)
      if (values.json) io.out(`${JSON.stringify(r)}\n`)
      else io.out(r.tickets.map(line).join('') || '티켓이 없다.\n')
      return
    }
    case 'show': {
      const { values, positionals } = args(argv, { json }, 1)
      const r = await call(io, 'GET', `/tickets/${key(positionals[0]!)}`, One)
      return show(values.json, r.ticket, detail)
    }
    case 'create': {
      const { values } = args(argv, { title: text, 'body-file': text, json }, 0)
      if (!values.title?.trim()) throw new UsageError('--title이 필요하다.')
      const path = values['body-file']
      const input: CliTicketCreate = {
        title: values.title,
        ...(path === undefined ? {} : { body: await bodyText(path, io) }),
      }
      return show(values.json, (await call(io, 'POST', '/tickets', One, input)).ticket, line)
    }
    case 'update': {
      const { values, positionals } = args(argv, { status: text, link: text, json }, 1)
      const to = status(values.status)
      if (to === undefined && values.link === undefined) throw new UsageError('--status나 --link가 필요하다.')
      const patch: CliTicketUpdate = {
        ...(to === undefined ? {} : { status: to }),
        ...(values.link === undefined ? {} : { link: values.link }),
      }
      const r = await call(io, 'PATCH', `/tickets/${key(positionals[0]!)}`, One, patch)
      return show(values.json, r.ticket, line)
    }
    default:
      throw new UsageError(`모르는 티켓 명령: ${command ?? '(없음)'}`)
  }
}

function skills(command: string | undefined, argv: string[], io: Io): void {
  if (command === 'list') {
    args(argv, {}, 0)
    io.out(skillNames().join('\n') + '\n')
    return
  }
  if (command !== 'get') throw new UsageError(`모르는 스킬 명령: ${command ?? '(없음)'}`)
  const name = args(argv, {}, 1).positionals[0]!
  const guide = skillGuide(name)
  if (guide === undefined) throw new UsageError(`모르는 스킬: ${name}`)
  io.out(guide)
}

/** krill 명령. 0 성공, 1 실행 실패, 2 잘못된 사용법. */
export async function run(argv: string[], io: Io): Promise<0 | 1 | 2> {
  const [group, command, ...rest] = argv
  try {
    if (isHelp(group) || isHelp(command)) throw new HelpAsked()
    if (group === 'ticket') await ticket(command, rest, io)
    else if (group === 'skills') skills(command, rest, io)
    else throw new UsageError(group ? `모르는 명령: ${group}` : '명령이 필요하다.')
    return 0
  } catch (e) {
    if (e instanceof HelpAsked) {
      io.out(USAGE)
      return 0
    }
    if (e instanceof UsageError) {
      io.err(`${e.message}\n${USAGE}`)
      return 2
    }
    if (e instanceof CliError) {
      io.err(`${e.message}\n`)
      return 1
    }
    throw e
  }
}
