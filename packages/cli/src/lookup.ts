import {
  CLI_SESSION_STATUSES,
  CliHost,
  CliHostReport,
  CliSession,
  CliSessionDetail,
  CliSessionMark,
  CliWorktree,
  sessionMarkLine,
  type CliHostReport as Report,
} from '@pitter/protocol'
import * as z from 'zod'
import { args, filled, flat, json, noControl, text, UsageError } from './args.js'
import { call } from './client.js'
import { here } from './here.js'
import type { Io } from './run.js'

const Hosts = z.object({ hosts: z.array(CliHost) })
const Worktrees = z.object({ hosts: z.array(CliHostReport), worktrees: z.array(CliWorktree) })
const Current = z.object({ worktree: CliWorktree })
/** 이 명령을 부른 세션이 목록에 나오는 ID. 모르면 null. */
const Self = z.string().nullable()
const Sessions = z.object({ hosts: z.array(CliHostReport), sessions: z.array(CliSession), self: Self })
const Details = z.object({
  hosts: z.array(CliHostReport),
  sessions: z.array(CliSessionDetail),
  self: Self,
  /** 명령으로 멈추거나 닫은 기록. 옛 앱은 주지 않는다. */
  marks: z.array(CliSessionMark).optional(),
})

const unknown = (group: string, command: string | undefined) =>
  new UsageError(`모르는 ${group} 명령: ${command ?? '(없음)'}`)

/** 칸 사이는 공백 둘, 빈 값은 -. */
export const row = (cells: (string | null | undefined)[], mark = '') =>
  `${cells.map((c) => flat(c ?? '') || '-').join('  ')}${mark}\n`

export const fields = (list: [string, string | null][]) =>
  list.map(([k, v]) => `${k}: ${flat(v ?? '') || '-'}\n`).join('')

/** 결과에서 빠졌거나 잘린 기기. 빈 결과를 "없음"으로 읽지 않게 목록 뒤에 붙인다. */
export const notes = (hosts: Report[]) =>
  hosts
    .flatMap((h) => [
      ...(h.error ? [`! ${flat(h.name)}: ${flat(h.error)}\n`] : []),
      ...(h.truncated ? [`! ${flat(h.name)}: 목록이 길어 일부만 읽었다.\n`] : []),
    ])
    .join('')

export const query = (q: Record<string, string | undefined>) => {
  const p = new URLSearchParams(Object.entries(q).filter((e): e is [string, string] => e[1] !== undefined))
  return p.size ? `?${p}` : ''
}

export const print = (io: Io, asJson: boolean | undefined, data: unknown, human: () => string) =>
  io.out(asJson ? `${JSON.stringify(data)}\n` : human())

export async function host(command: string | undefined, argv: string[], io: Io): Promise<void> {
  if (command !== 'list') throw unknown('기기', command)
  const { values } = args(argv, { json }, 0)
  const r = await call(io, 'GET', '/hosts', Hosts)
  print(
    io,
    values.json,
    r,
    () =>
      r.hosts.map((h) => row([h.name, h.state, h.appVersion, h.id], h.isLocal ? '  (이 컴퓨터)' : '')).join('') ||
      '기기가 없다.\n',
  )
}

export async function worktree(command: string | undefined, argv: string[], io: Io): Promise<void> {
  if (command === 'list') {
    const { values } = args(argv, { host: text, repo: text, json }, 0)
    const r = await call(
      io,
      'GET',
      `/worktrees${query({ host: filled('host', values.host), repo: filled('repo', values.repo) })}`,
      Worktrees,
    )
    const line = (w: CliWorktree) => row([w.host, w.repo, w.name, w.branch, w.path, w.id])
    return print(io, values.json, r, () => (r.worktrees.map(line).join('') || '워크트리가 없다.\n') + notes(r.hosts))
  }
  if (command !== 'current') throw unknown('워크트리', command)
  const { values } = args(argv, { json }, 0)
  const r = await call(io, 'GET', `/worktrees/current${query(await here(io.cwd))}`, Current)
  const w = r.worktree
  print(io, values.json, r, () =>
    fields([
      ['기기', w.host],
      ['저장소', w.repo],
      ['이름', w.name],
      ['브랜치', w.branch],
      ['경로', w.path],
      ['ID', w.id],
    ]),
  )
}

export async function session(command: string | undefined, argv: string[], io: Io): Promise<void> {
  // orca가 채팅형 에이전트에 주는 자기 세션 ID. 터미널형에는 없다.
  const me = io.env.ORCA_AGENT_SESSION_ID || undefined
  /** me: 나인가. 내가 누구인지 모르면 null. */
  const withMe = <T extends CliSession, H>({
    hosts,
    sessions,
    self,
  }: {
    hosts: H
    sessions: T[]
    self: string | null
  }) => ({
    hosts,
    sessions: sessions.map((s) => ({ ...s, me: self === null ? null : s.id === self })),
  })
  const mark = (s: { me: boolean | null }) => (s.me ? '  (나)' : '')
  if (command === 'list') {
    const { values } = args(argv, { host: text, worktree: text, status: text, json }, 0)
    if (values.status !== undefined && !CLI_SESSION_STATUSES.some((s) => s === values.status))
      throw new UsageError(`모르는 상태: ${values.status}`)
    const q = query({
      host: filled('host', values.host),
      worktree: filled('worktree', values.worktree),
      status: values.status,
      me,
    })
    const r = withMe(await call(io, 'GET', `/sessions${q}`, Sessions))
    return print(
      io,
      values.json,
      r,
      () =>
        (r.sessions
          .map((s) => row([s.host, s.repo, s.workspace, s.agent, s.status, s.title, s.id], mark(s)))
          .join('') || '세션이 없다.\n') + notes(r.hosts),
    )
  }
  if (command !== 'show') throw unknown('세션', command)
  const { values, positionals } = args(argv, { host: text, json }, 1)
  const id = positionals[0]!
  if (!id.trim()) throw new UsageError('세션 ID가 필요하다.')
  const path = `/sessions/${encodeURIComponent(id)}${query({ host: filled('host', values.host), me })}`
  const { marks = [], ...found } = await call(io, 'GET', path, Details)
  const r = { ...withMe(found), marks }
  print(
    io,
    values.json,
    r,
    () =>
      r.sessions
        .map(
          (s) =>
            fields([
              ['제목', s.title],
              ['기기', s.host],
              ['저장소', s.repo],
              ['작업공간', s.workspace],
              ['워크트리', s.worktreeId],
              ['에이전트', s.agent],
              ['종류', s.kind],
              ['상태', s.status],
            ]) +
            `ID: ${flat(s.id ?? '-')}${mark(s)}\n` +
            (s.lastMessage
              ? `\n마지막 답변(일부일 수 있음):\n${s.lastMessage
                  .split(/\r?\n/)
                  .map((l) => `  ${noControl(l)}`)
                  .join('\n')}\n`
              : ''),
        )
        .join('\n') +
      (marks.length
        ? `\n명령으로 멈추거나 닫은 기록:\n${marks.map((m) => `  ${flat(sessionMarkLine(m))}\n`).join('')}`
        : '') +
      notes(r.hosts),
  )
}
