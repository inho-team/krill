import { CliBrowserRun, CliBrowserSpace, type CliBrowserCreate } from '@krill/protocol'
import * as z from 'zod'
import { args, bodyText, filled, flat, json, text, UsageError } from './args.js'
import { runScript } from './browser-script.js'
import { call, CliError, hold } from './client.js'
import { print, query } from './lookup.js'
import { key, type Io } from './run.js'

const One = z.object({ space: CliBrowserSpace })
const Many = z.object({ spaces: z.array(CliBrowserSpace) })

const quote = (s: string) => JSON.stringify(flat(s))

/** 공간과 페이지를 한 줄로. 스크립트가 끝날 때마다 붙는다. */
export function statusLine(s: CliBrowserSpace): string {
  const pages = s.pages.map(
    (p) =>
      `${p.page} ${quote(p.title || p.url)}${p.opener ? ` (${p.opener}에서 열림)` : ''}${p.sleeping ? ' (쉬는 중)' : ''}`,
  )
  const state = s.state === 'interrupted' ? '중단됨' : s.state
  return `[${s.id} ${quote(s.name)} ${state}${pages.length ? `: ${pages.join(', ')}` : ''}]\n`
}

/** 로그인과 제어권은 아직 없다. 있는 것처럼 넘어가지 않는다. */
const later = (what: string) =>
  new CliError(`${what}은 아직 지원하지 않는다. 로그인이 필요한 일이면 사용자에게 알리고 멈춘다.`)

function spaceId(s: string): string {
  if (!s.trim()) throw new UsageError('공간 ID가 필요하다.')
  return encodeURIComponent(s)
}

export async function browser(command: string | undefined, argv: string[], io: Io): Promise<0 | 1> {
  const me = io.env.ORCA_AGENT_SESSION_ID
  switch (command) {
    case 'create': {
      const { values } = args(argv, { name: text, ticket: text, login: text, json }, 0)
      if (values.login !== undefined) throw later('--login')
      if (!values.name?.trim()) throw new UsageError('--name이 필요하다.')
      const input: CliBrowserCreate = {
        name: values.name,
        ...(values.ticket === undefined ? {} : { ticket: key(values.ticket) }),
        ...(me ? { me } : {}),
      }
      const r = await call(io, 'POST', '/browser/spaces', One, input)
      print(io, values.json, r, () => `만듦: ${r.space.id} ${quote(r.space.name)}\n`)
      return 0
    }
    case 'list': {
      const { values } = args(argv, { ticket: text, json }, 0)
      const given = filled('ticket', values.ticket)
      if (given === undefined && !me)
        throw new CliError('내 세션을 알 수 없다. --ticket KRL-12를 붙이거나, 만들 때 받은 공간 ID를 쓴다.')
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
      if (values.keep) throw later('--keep')
      const id = spaceId(positionals[0]!)
      const r = await call(io, 'POST', `/browser/spaces/${id}/finish`, z.object({ ok: z.literal(true) }), {}, 30_000)
      print(io, values.json, r, () => `끝냄: ${flat(positionals[0]!)}\n`)
      return 0
    }
    case 'login':
    case 'handoff':
    case 'wait':
      throw later(command)
    default:
      throw new UsageError(`모르는 브라우저 명령: ${command ?? '(없음)'}`)
  }
}
