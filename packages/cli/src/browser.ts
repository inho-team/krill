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

const STATE = {
  agent: 'agent',
  waiting: "waiting for the user's answer",
  user: 'user in control',
  interrupted: 'interrupted',
}
/** The space and its pages on one line. Added each time a script ends. */
export function statusLine(s: CliBrowserSpace): string {
  const pages = s.pages.map(
    (p) =>
      `${p.page}${p.title || p.url ? ` ${quote(p.title || p.url)}` : ''}${p.opener ? ` (opened from ${p.opener})` : ''}${p.sleeping ? ' (asleep)' : ''}`,
  )
  return `[${s.id} ${quote(s.name)} ${STATE[s.state]}${pages.length ? `: ${pages.join(', ')}` : ''}]\n`
}

const WAIT_S = 90
/** What to do after asking. Reported together with exit code 3. */
const howToWait = (id: string) => `The user has to answer on the Pitter screen. Wait with pitter browser wait ${id}.\n`

function waited({ space, answer }: CliBrowserWait): string {
  if (space.state === 'waiting') return "Still waiting for the user's answer. Call wait again.\n"
  if (space.state === 'user') return 'The user is still in control. Call wait again.\n'
  switch (answer?.kind) {
    case 'handoff':
      return 'The user handed control back. Pages may have changed, so read them again with snapshot.\n'
    case 'permission':
      return 'The user granted the permission. Continue what you were doing.\n'
    case 'login':
      return answer.empty
        ? `The user allowed it, but has never signed in to ${answer.site} in the Pitter browser. Ask for a sign-in with handoff.\n`
        : `The ${answer.site} sign-in can be used. Open pages need reload() for it to apply.\n`
    case undefined:
      return ''
  }
}

function spaceId(s: string): string {
  if (!s.trim()) throw new UsageError('A space ID is required.')
  return encodeURIComponent(s)
}

export async function browser(command: string | undefined, argv: string[], io: Io): Promise<0 | 1 | 3> {
  const me = io.env.ORCA_AGENT_SESSION_ID
  switch (command) {
    case 'create': {
      const { values } = args(argv, { name: text, ticket: text, login: text, json }, 0)
      const login = filled('login', values.login)
      if (!values.name?.trim()) throw new UsageError('--name is required.')
      const input: CliBrowserCreate = {
        name: values.name,
        ...(values.ticket === undefined ? {} : { ticket: key(values.ticket) }),
        ...(me ? { me } : {}),
        ...(login === undefined ? {} : { login }),
      }
      const r = await call(io, 'POST', '/browser/spaces', One, input)
      print(io, values.json, r, () => `Created: ${r.space.id} ${quote(r.space.name)}\n`)
      if (r.space.state === 'waiting') io.err(howToWait(r.space.id))
      return 0
    }
    case 'list': {
      const { values } = args(argv, { ticket: text, json }, 0)
      const given = filled('ticket', values.ticket)
      if (given === undefined && !me)
        throw new CliError(
          'My session is unknown. Add --ticket PIT-12, or use the space ID you received when you created it.',
        )
      const path = `/browser/spaces${query(given === undefined ? { me } : { ticket: key(given) })}`
      const r = await call(io, 'GET', path, Many)
      print(io, values.json, r, () => r.spaces.map(statusLine).join('') || 'No spaces.\n')
      return 0
    }
    case 'run': {
      const { values, positionals } = args(argv, { file: text }, 1)
      const id = spaceId(positionals[0]!)
      const code = await bodyText(values.file ?? '-', io, 'The script is empty.')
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
      const done = `${flat(positionals[0]!)}${values.keep ? ' (pages left for the user)' : ''}`
      print(io, values.json, r, () => `Finished: ${done}\n`)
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
      if (!values.reason?.trim()) throw new UsageError('--reason is required. Write what the user should do.')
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
        throw new UsageError(`--timeout is 0 to ${BROWSER_WAIT_MAX} seconds.`)
      const path = `/browser/spaces/${id}/wait?timeout=${s}`
      const r = await call(io, 'GET', path, CliBrowserWait, undefined, (s + 10) * 1000)
      print(io, values.json, r, () => statusLine(r.space))
      io.err(waited(r))
      return r.space.state === 'agent' ? 0 : 3
    }
    default:
      throw new UsageError(`Unknown browser command: ${command ?? '(none)'}`)
  }
}
