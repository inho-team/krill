import {
  BROWSER_WAIT_MAX,
  CliBrowserRun,
  CliBrowserSpace,
  CliBrowserWait,
  type CliBrowserCreate,
} from '@pitter/protocol'
import * as z from 'zod'
import { args, bodyText, filled, flat, json, text, UsageError } from './args.js'
import { runScript } from './browser-script.js'
import { call, CliError, hold } from './client.js'
import { print, query } from './lookup.js'
import { key, type Io } from './run.js'

const One = z.object({ space: CliBrowserSpace })
const Many = z.object({ spaces: z.array(CliBrowserSpace) })

const quote = (s: string) => JSON.stringify(flat(s))

const STATE = { agent: 'agent', waiting: '사용자의 답을 기다림', user: '사용자가 조작 중', interrupted: '중단됨' }
/** 공간과 페이지를 한 줄로. 스크립트가 끝날 때마다 붙는다. */
export function statusLine(s: CliBrowserSpace): string {
  const pages = s.pages.map(
    (p) =>
      `${p.page}${p.title || p.url ? ` ${quote(p.title || p.url)}` : ''}${p.opener ? ` (${p.opener}에서 열림)` : ''}${p.sleeping ? ' (쉬는 중)' : ''}`,
  )
  return `[${s.id} ${quote(s.name)} ${STATE[s.state]}${pages.length ? `: ${pages.join(', ')}` : ''}]\n`
}

const WAIT_S = 90
/** 부탁한 뒤에 할 일. 종료 코드 3과 함께 알린다. */
const howToWait = (id: string) => `Pitter 화면에서 사용자가 답해야 한다. pitter browser wait ${id}로 기다린다.\n`

function waited({ space, answer }: CliBrowserWait): string {
  if (space.state === 'waiting') return '아직 사용자의 답을 기다리고 있다. 다시 wait를 부른다.\n'
  if (space.state === 'user') return '아직 사용자가 조작하고 있다. 다시 wait를 부른다.\n'
  switch (answer?.kind) {
    case 'handoff':
      return '사용자에게서 돌려받았다. 페이지가 바뀌었을 수 있으니 snapshot으로 다시 읽는다.\n'
    case 'permission':
      return '사용자가 권한을 허용했다. 하던 동작을 이어서 한다.\n'
    case 'login':
      return answer.empty
        ? `사용자가 허용했지만 Pitter 브라우저에서 ${answer.site}에 로그인해 둔 적이 없다. handoff로 로그인을 부탁한다.\n`
        : `${answer.site} 로그인을 쓸 수 있다. 열린 페이지는 reload()해야 적용된다.\n`
    case undefined:
      return ''
  }
}

function spaceId(s: string): string {
  if (!s.trim()) throw new UsageError('공간 ID가 필요하다.')
  return encodeURIComponent(s)
}

export async function browser(command: string | undefined, argv: string[], io: Io): Promise<0 | 1 | 3> {
  const me = io.env.ORCA_AGENT_SESSION_ID
  switch (command) {
    case 'create': {
      const { values } = args(argv, { name: text, ticket: text, login: text, json }, 0)
      const login = filled('login', values.login)
      if (!values.name?.trim()) throw new UsageError('--name이 필요하다.')
      const input: CliBrowserCreate = {
        name: values.name,
        ...(values.ticket === undefined ? {} : { ticket: key(values.ticket) }),
        ...(me ? { me } : {}),
        ...(login === undefined ? {} : { login }),
      }
      const r = await call(io, 'POST', '/browser/spaces', One, input)
      print(io, values.json, r, () => `만듦: ${r.space.id} ${quote(r.space.name)}\n`)
      if (r.space.state === 'waiting') io.err(howToWait(r.space.id))
      return 0
    }
    case 'list': {
      const { values } = args(argv, { ticket: text, json }, 0)
      const given = filled('ticket', values.ticket)
      if (given === undefined && !me)
        throw new CliError('내 세션을 알 수 없다. --ticket PIT-12를 붙이거나, 만들 때 받은 공간 ID를 쓴다.')
      const path = `/browser/spaces${query(given === undefined ? { me } : { ticket: key(given) })}`
      const r = await call(io, 'GET', path, Many)
      print(io, values.json, r, () => r.spaces.map(statusLine).join('') || '공간이 없다.\n')
      return 0
    }
    case 'run': {
      const { values, positionals } = args(argv, { file: text }, 1)
      const id = spaceId(positionals[0]!)
      const code = await bodyText(values.file ?? '-', io, '스크립트가 비어 있다.')
      const { first, close } = await hold(io, `/browser/spaces/${id}/runs`, CliBrowserRun, {})
      try {
        return await runScript(io, first, code)
      } finally {
        close()
      }
    }
    case 'finish': {
      const { values, positionals } = args(argv, { keep: { type: 'boolean' }, json }, 1)
      const id = spaceId(positionals[0]!)
      const Ok = z.object({ ok: z.literal(true) })
      const body = values.keep ? { keep: true } : {}
      const r = await call(io, 'POST', `/browser/spaces/${id}/finish`, Ok, body, 30_000)
      const done = `${flat(positionals[0]!)}${values.keep ? ' (페이지는 사용자에게 남김)' : ''}`
      print(io, values.json, r, () => `끝냄: ${done}\n`)
      return 0
    }
    case 'login': {
      const { values, positionals } = args(argv, { json }, 2)
      const id = spaceId(positionals[0]!)
      const r = await call(io, 'POST', `/browser/spaces/${id}/login`, One, { site: positionals[1]! })
      print(io, values.json, r, () => statusLine(r.space))
      io.err(howToWait(r.space.id))
      return 3
    }
    case 'handoff': {
      const { values, positionals } = args(argv, { reason: text, json }, 1)
      const id = spaceId(positionals[0]!)
      if (!values.reason?.trim()) throw new UsageError('--reason이 필요하다. 사용자가 할 일을 적는다.')
      const r = await call(io, 'POST', `/browser/spaces/${id}/handoff`, One, { reason: values.reason })
      print(io, values.json, r, () => statusLine(r.space))
      io.err(howToWait(r.space.id))
      return 3
    }
    case 'wait': {
      const { values, positionals } = args(argv, { timeout: text, json }, 1)
      const id = spaceId(positionals[0]!)
      const s = values.timeout === undefined ? WAIT_S : Number(values.timeout)
      if (!Number.isInteger(s) || s < 0 || s > BROWSER_WAIT_MAX || values.timeout === '')
        throw new UsageError(`--timeout은 0~${BROWSER_WAIT_MAX}초다.`)
      const path = `/browser/spaces/${id}/wait?timeout=${s}`
      const r = await call(io, 'GET', path, CliBrowserWait, undefined, (s + 10) * 1000)
      print(io, values.json, r, () => statusLine(r.space))
      io.err(waited(r))
      return r.space.state === 'agent' ? 0 : 3
    }
    default:
      throw new UsageError(`모르는 브라우저 명령: ${command ?? '(없음)'}`)
  }
}
