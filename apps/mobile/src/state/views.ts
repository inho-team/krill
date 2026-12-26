import {
  DEFAULT_ASSISTANT,
  exceptAssistant,
  memberOf,
  memberSession,
  memberStatus,
  statusOf,
  workSessions,
  sortTickets,
  ticketKey,
  type AgentSummary,
  type AssistantBot,
  type HostSummary,
  type Member,
  type MemberStatus,
  type TicketStatus,
  type TreeRepo,
  type TreeWorktree,
} from '@pitter/protocol'
import type { Lists } from './lists'
import { plainText } from './markdown'

export type Status = MemberStatus

export type SessionRef = { hostId: string; sessionId: string }

export type BotRow = {
  key: string
  /** Bot이면 그 id. 세션이 없어도 일을 맡길 수 있다. */
  memberId?: string
  name: string
  /** 얼굴 그림의 바탕. 없으면 회색이다. */
  iconId?: number
  color?: string
  lead: boolean
  status: Status
  /** 마지막 말. */
  text?: string
  role?: string
  at?: number
  host?: string
  branch?: string
  session?: SessionRef
  /** 터미널에서 도는 에이전트. 대화와 질문이 터미널 화면에만 있다. */
  terminal?: true
}

export type BotSection = { key: string; kind: 'team' | 'teamless' | 'loose'; name?: string; rows: BotRow[] }
export type BotsView = { assistant?: BotRow; sections: BotSection[]; needs: number }

/** 비서의 설정. 옛 서버는 보내지 않으므로 그때는 고칠 수 없다. 짓지 않은 이름은 뺀다. */
export function assistantBot(l: Lists): { bot?: AssistantBot; name?: string } {
  const bot = l.teams?.assistantBot
  if (!bot) return {}
  return { bot, ...(bot.name === DEFAULT_ASSISTANT.name ? {} : { name: bot.name }) }
}

/** 세션을 부르는 이름과 있는 곳. 비서는 이름이 따로 있어 assistant만 알린다. */
export function whoIs(l: Lists, ref: SessionRef): { name: string; assistant: boolean; host?: string; branch?: string } {
  const same = (b?: SessionRef) => b?.hostId === ref.hostId && b.sessionId === ref.sessionId
  const s = findSession(l, ref)
  return {
    name: memberOf(l.teams?.members ?? [], ref)?.name ?? (s ? s.title || s.agent : ''),
    assistant: same(l.teams?.assistant),
    ...(s ? place(l, s) : {}),
  }
}

export type SpaceRef = { hostId: string; worktreeId: string }
/** Bot에게 새 일을 맡길 때 먼저 고를 곳: 마지막으로 맡긴 곳, 메인 대화가 있는 곳, 팀의 기본 스페이스. */
export function homeOf(l: Lists, memberId: string): SpaceRef | undefined {
  const m = l.teams?.members.find((x) => x.id === memberId)
  const team = l.teams?.teams.find((t) => t.defaultSpace && t.memberIds.includes(memberId))
  return [m?.works?.[0], m?.session, team?.defaultSpace].find(
    (r): r is SpaceRef & NonNullable<typeof r> => !!r && !!findWorktree(l, r.hostId, r.worktreeId),
  )
}

/** 급한 것이 먼저다. 워크트리와 컴퓨터의 상태를 하나로 모을 때 쓴다. */
const URGENCY: Status[] = ['need', 'work', 'done', 'unknown', 'idle']

/** Bot이 맡은 세션은 Bot과 같은 상태로 보인다. 화면마다 다른 말이 나오면 안 된다. */
export function sessionStatus(l: Lists, s: AgentSummary): Status {
  if (memberOf(l.teams?.members ?? [], s)) return statusOf(s)
  if (s.status === 'attention') return 'need'
  if (s.status === 'working') return 'work'
  if (s.status === 'unknown') return 'unknown'
  return s.done ? 'done' : 'idle'
}

export function mostUrgent(all: Status[]): Status | undefined {
  return URGENCY.find((s) => all.includes(s))
}

export function findWorktree(
  l: Lists,
  hostId: string,
  worktreeId: string,
): { repo: TreeRepo; worktree: TreeWorktree } | undefined {
  for (const repo of l.trees[hostId]?.repos ?? [])
    for (const worktree of repo.worktrees) if (worktree.id === worktreeId) return { repo, worktree }
  return undefined
}

/** 터미널의 이름과 있는 곳. 방금 연 것은 목록에 아직 없다. */
export function findTerminal(
  l: Lists,
  hostId: string,
  terminalId: string,
): { terminal: TreeWorktree['terminals'][number]; host?: string; branch: string } | undefined {
  const host = hostName(l, hostId)
  for (const repo of l.trees[hostId]?.repos ?? [])
    for (const w of repo.worktrees) {
      const terminal = w.terminals.find((x) => x.id === terminalId)
      if (terminal) return { terminal, branch: w.branch, ...(host ? { host } : {}) }
    }
  return undefined
}

export function findSession(l: Lists, ref: SessionRef): AgentSummary | undefined {
  return l.sessions[ref.hostId]?.find((s) => s.sessionId === ref.sessionId)
}

const hostName = (l: Lists, id: string) => l.hosts?.find((h) => h.id === id)?.name

function place(l: Lists, s: { hostId: string; worktreeId: string }): Pick<BotRow, 'host' | 'branch'> {
  const host = hostName(l, s.hostId)
  const branch = findWorktree(l, s.hostId, s.worktreeId)?.worktree.branch
  return { ...(host ? { host } : {}), ...(branch ? { branch } : {}) }
}

export function sessionRow(l: Lists, s: AgentSummary): BotRow {
  return {
    key: `${s.hostId}/${s.sessionId}`,
    name: s.title || s.agent,
    lead: false,
    status: sessionStatus(l, s),
    ...(s.lastMessage ? { text: plainText(s.lastMessage) } : {}),
    at: s.updatedAt,
    ...place(l, s),
    session: { hostId: s.hostId, sessionId: s.sessionId },
    ...(s.terminalId === undefined ? {} : { terminal: true as const }),
  }
}

function memberRow(l: Lists, m: Member, lead: boolean, key: string): BotRow {
  const s = memberSession(m, l.sessions)
  return {
    ...(s ? sessionRow(l, s) : {}),
    key,
    memberId: m.id,
    name: m.name,
    color: m.color,
    ...(m.iconId !== undefined ? { iconId: m.iconId } : {}),
    lead,
    status: memberStatus(m, l.sessions),
    ...(m.role ? { role: m.role } : {}),
  }
}

/** Bot이 맡은 일을 하려고 따로 연 대화 가운데 열린 것. */
export const workRows = (l: Lists, memberId: string): BotRow[] =>
  workSessions(l.teams?.members.find((m) => m.id === memberId) ?? {}, l.sessions).map((s) => sessionRow(l, s))

/** 답이 필요한 것을 앞으로 옮긴다. 나머지 순서는 바꾸지 않는다. */
export const needsFirst = <T>(all: T[], needs: (v: T) => boolean): T[] => [
  ...all.filter(needs),
  ...all.filter((v) => !needs(v)),
]

export function botsView(l: Lists): BotsView {
  const teams = l.teams?.teams ?? []
  // 비서는 맨 위에 따로 보인다.
  const members = exceptAssistant(l.teams?.members ?? [])
  const bound = l.teams?.assistant
  const same = (a: SessionRef, b: SessionRef) => a.hostId === b.hostId && a.sessionId === b.sessionId

  const sections: BotSection[] = teams.map((t) => ({
    key: t.id,
    kind: 'team',
    name: t.name,
    rows: t.memberIds.flatMap((id) => {
      const m = members.find((x) => x.id === id)
      return m ? [memberRow(l, m, t.leadId === m.id, `${t.id}/${m.id}`)] : []
    }),
  }))
  const teamed = new Set(teams.flatMap((t) => t.memberIds))
  const teamless = members.filter((m) => !teamed.has(m.id)).map((m) => memberRow(l, m, false, m.id))
  if (teamless.length) sections.push({ key: 'teamless', kind: 'teamless', rows: teamless })
  const loose = Object.values(l.sessions)
    .flat()
    .filter((s) => !s.hidden && !(bound && same(bound, s)) && !memberOf(members, s))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((s) => sessionRow(l, s))
  if (loose.length) sections.push({ key: 'loose', kind: 'loose', rows: loose })

  const needs = (r: BotRow) => r.status === 'need'
  const assistantSession = bound && findSession(l, bound)
  const assistant = assistantSession && sessionRow(l, assistantSession)
  // 한 Bot이 여러 팀에 있어도 답할 일은 하나다.
  const waiting = Object.values(l.sessions)
    .flat()
    .filter((s) => s.status === 'attention' && !s.hidden)
  return {
    ...(assistant ? { assistant } : {}),
    sections: needsFirst(
      sections.map((s) => ({ ...s, rows: needsFirst(s.rows, needs) })),
      (s) => s.rows.some(needs),
    ),
    needs: waiting.length,
  }
}

export type WorktreeRow = {
  id: string
  name: string
  branch: string
  status?: Status
  sessions: AgentSummary[]
  terminals: TreeWorktree['terminals']
}
export type SpaceHost = {
  host: HostSummary
  /** 아직 저장소 목록을 받지 못했다. */
  loading: boolean
  error: boolean
  /** canAdd: 진짜 Git 저장소라 워크트리를 더 만들 수 있다. */
  repos: { id: string; name: string; canAdd: boolean; worktrees: WorktreeRow[] }[]
}

export function spacesView(l: Lists): SpaceHost[] {
  return (l.hosts ?? []).map((host) => {
    const tree = l.trees[host.id]
    const sessions = l.sessions[host.id] ?? []
    return {
      host,
      loading: !tree && host.state === 'connected',
      error: tree?.error === true,
      repos: (tree?.repos ?? []).map((r) => ({
        id: r.id,
        name: r.name,
        canAdd: r.kind !== 'krill' && !r.folderOnly,
        worktrees: r.worktrees.map((w) => {
          const here = sessions.filter((s) => s.worktreeId === w.id)
          const status = mostUrgent(here.map((s) => sessionStatus(l, s)))
          return {
            id: w.id,
            name: w.displayName || w.branch,
            branch: w.branch,
            ...(status ? { status } : {}),
            sessions: here,
            terminals: w.terminals,
          }
        }),
      })),
    }
  })
}

/** 진행 중인 일이 위로 온다(시안 T1). */
const TICKET_ORDER: TicketStatus[] = ['progress', 'todo', 'review', 'done']
export type TicketRow = { id: string; key: string; title: string; assignee?: string }

export function ticketsView(l: Lists): { status: TicketStatus; rows: TicketRow[] }[] {
  return TICKET_ORDER.map((status) => ({
    status,
    rows: sortTickets((l.tickets ?? []).filter((t) => t.status === status)).map((t) => {
      const who = l.teams?.members.find((m) => m.id === t.assigneeId)?.name
      return { id: t.id, key: ticketKey(t), title: t.title, ...(who ? { assignee: who } : {}) }
    }),
  })).filter((s) => s.rows.length > 0)
}
