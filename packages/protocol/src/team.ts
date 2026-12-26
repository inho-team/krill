import * as z from 'zod'
import type { AgentSummary } from './agent.js'
import type { AssistantBot } from './assistant.js'

/** 팀 색(시안 4.10절 견본). 화면이 CSS 색으로 바꾼다. */
export const TEAM_COLORS = ['purple', 'blue', 'green', 'orange'] as const
/** 팀원 기본 색(시안 2.3절 아바타색). */
export const MEMBER_COLORS = ['#D0694A', '#4B76D1', '#348F63', '#8455C9', '#5B6675', '#B8507A'] as const
export const ENGINES = ['claude', 'codex', 'gemini'] as const
export const TEAM_WORKFLOWS = ['release', 'review', 'blank'] as const
export type TeamWorkflow = (typeof TEAM_WORKFLOWS)[number]

const Name = z.string().trim().min(1).max(64)
const Ref = z.object({ hostId: z.string().min(1), worktreeId: z.string().min(1) }).strict()

const Personality = z
  .object({
    tone: z.enum(['polite', 'casual']),
    reporting: z.enum(['brief', 'detailed']),
    whenStuck: z.enum(['ask', 'autonomous']),
    workStyle: z.number().int().min(0).max(100),
    traits: z.array(z.string().trim().min(1).max(40)).max(12),
  })
  .strict()
export type Personality = z.infer<typeof Personality>
export const DEFAULT_PERSONALITY: Personality = {
  tone: 'polite',
  reporting: 'brief',
  whenStuck: 'ask',
  workStyle: 35,
  traits: ['Thorough', 'Test first'],
}

const TeamFields = {
  name: Name,
  color: z.enum(TEAM_COLORS),
  owns: z.string().max(2000),
  memberIds: z.array(z.string()).max(64),
  leadId: z.string().nullable(),
  defaultSpace: Ref.nullable(),
  pickUp: z.enum(['label', 'assigned']),
  workflow: z.enum(TEAM_WORKFLOWS),
}
/** 새 팀. 이름·색만 필수. */
export const TeamInput = z
  .object(TeamFields)
  .partial()
  .extend({ name: Name, color: z.enum(TEAM_COLORS) })
  .strict()
export type TeamInput = z.infer<typeof TeamInput>
export const TeamPatch = z.object(TeamFields).partial().strict()
export type TeamPatch = z.infer<typeof TeamPatch>

export type Team = {
  id: string
  name: string
  color: (typeof TEAM_COLORS)[number]
  owns: string
  memberIds: string[]
  leadId: string | null
  defaultSpace: { hostId: string; worktreeId: string } | null
  pickUp: 'label' | 'assigned'
  workflow: (typeof TEAM_WORKFLOWS)[number]
  createdAt: number
}

const MemberFields = {
  name: Name,
  color: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
  role: z.string().trim().max(60),
  engine: z.enum(ENGINES),
  model: z.string().max(120).nullable(),
  personality: Personality,
  instructions: z.string().max(8000),
}
export const MemberInput = z
  .object({
    name: Name,
    engine: z.enum(ENGINES),
    color: MemberFields.color.optional(),
    role: MemberFields.role.optional(),
    model: MemberFields.model.optional(),
    personality: Personality.optional(),
    instructions: MemberFields.instructions.optional(),
    /** 만들면서 넣을 팀. */
    teamIds: z.array(z.string()).max(64).optional(),
  })
  .strict()
export type MemberInput = z.infer<typeof MemberInput>
export const MemberPatch = z
  .object({
    ...MemberFields,
    personality: Personality.partial().strict(),
    teamIds: z.array(z.string()).max(64),
  })
  .partial()
  .strict()
export type MemberPatch = z.infer<typeof MemberPatch>

export type SessionBinding = { hostId: string; worktreeId: string; sessionId: string }
export function memberLabel(m: { name: string; role?: string }) {
  return m.role?.trim() ? `${m.name} - ${m.role.trim()}` : m.name
}

export type Member = {
  iconId?: number
  id: string
  name: string
  color: string
  role: string
  engine: (typeof ENGINES)[number]
  model?: string
  /** 추론 강도. 지금은 비서만 정한다. */
  effort?: string
  personality: Personality
  instructions: string
  /** 메인 대화. 사람이 이 Bot과 이어 가는 세션이며, 맡은 일로는 바뀌지 않는다. */
  session?: SessionBinding
  /** 맡은 일을 하려고 따로 연 세션. 최근 것이 앞이다. */
  works?: SessionBinding[]
  createdAt: number
}

export type AssistantBinding = SessionBinding
export type TeamsSnapshot = {
  teams: Team[]
  /** 비서(ASSISTANT_ID)도 들어 있다. 비서에는 session을 싣지 않는다. */
  members: Member[]
  /** 비서의 메인 대화. 아직 시작하지 않았으면 없다. */
  assistant?: AssistantBinding
  /** 비서의 설정. 이 값을 모르는 옛 서버는 보내지 않는다. */
  assistantBot?: AssistantBot
  /** 새 대화를 시작하기 전의 비서 대화들. 최근 것이 앞이다. */
  assistantPast?: AssistantBinding[]
}
export type TeamServerMessage = { v: 1; type: 'teams.changed' } & TeamsSnapshot

export type MemberStatus = 'need' | 'work' | 'done' | 'idle' | 'unknown'

type Bound = Pick<Member, 'session' | 'works'>
type Sessions = Record<string, AgentSummary[]>

const listed = (b: SessionBinding | undefined, sessions: Sessions) =>
  b && sessions[b.hostId]?.find((s) => s.sessionId === b.sessionId)

/** 급한 것이 앞이다. */
const URGENCY: MemberStatus[] = ['need', 'work', 'done', 'unknown', 'idle']
/** 열린 세션 하나의 상태. */
export const statusOf = (s: AgentSummary): MemberStatus =>
  s.status === 'attention' ? 'need' : s.status === 'working' ? 'work' : s.status === 'unknown' ? 'unknown' : 'done'
// 폰의 Hermes에는 toSorted가 없다.
const mostUrgent = (all: AgentSummary[]): AgentSummary | undefined =>
  URGENCY.flatMap((u) => all.find((s) => statusOf(s) === u) ?? [])[0]

/** 메인 대화(orca 목록에 아직 있을 때만). */
export const mainSession = (m: Bound, sessions: Sessions): AgentSummary | undefined => listed(m.session, sessions)

/** 맡은 일을 하는 세션 가운데 아직 열린 것. */
export const workSessions = (m: Bound, sessions: Sessions): AgentSummary[] =>
  (m.works ?? []).flatMap((b) => listed(b, sessions) ?? [])

/** 이 팀원을 대표해 보일 세션: 답을 기다리는 것, 메인 대화, 맡은 일 가운데 급한 것의 차례. */
export function memberSession(m: Bound, sessions: Sessions): AgentSummary | undefined {
  const main = mainSession(m, sessions)
  const works = workSessions(m, sessions)
  const all = main ? [main, ...works] : works
  return all.find((s) => statusOf(s) === 'need') ?? main ?? mostUrgent(works)
}

/** 메인 대화와 맡은 일 가운데 가장 급한 상태. 열린 세션이 없으면 Idle. */
export function memberStatus(m: Bound, sessions: Sessions): MemberStatus {
  const main = mainSession(m, sessions)
  const first = mostUrgent([...(main ? [main] : []), ...workSessions(m, sessions)])
  return first ? statusOf(first) : 'idle'
}

/** 이 세션을 쓰는 팀원. 메인 대화와 맡은 일을 모두 본다. */
export const memberOf = <M extends Bound>(
  members: readonly M[],
  at: { hostId: string | undefined; sessionId?: string | undefined },
): M | undefined => {
  const same = (b?: SessionBinding) => !!b && b.hostId === at.hostId && b.sessionId === at.sessionId
  return members.find((m) => same(m.session) || m.works?.some(same))
}

/** 성격을 에이전트가 따를 문장으로 바꾼다. */
export function personalityLines(p: Personality): string[] {
  return [
    p.tone === 'polite' ? 'Use a polite tone.' : 'Use a casual, friendly tone.',
    p.reporting === 'brief' ? 'Keep reports short.' : 'Report in detail: what you did, why, and what is left.',
    p.whenStuck === 'ask'
      ? 'If you get stuck or go out of scope, stop and ask first.'
      : 'If you get stuck, decide and move on by yourself, then report what you decided.',
    ...(p.workStyle <= 35
      ? ['Prefer small, careful changes over large refactors.']
      : p.workStyle >= 65
        ? ['Refactor boldly when it makes the code better.']
        : []),
    ...(p.traits.length ? [`Working traits: ${p.traits.join(', ')}.`] : []),
  ]
}

/** 팀원 세션의 첫 메시지: 지시문, 성격, 사용자 글을 빈 줄로 나눈다. */
export function composeFirstMessage(m: Pick<Member, 'instructions' | 'personality'>, text: string): string {
  const style = personalityLines(m.personality).map((x) => `- ${x}`)
  return [m.instructions.trim(), style.join('\n'), text].filter(Boolean).join('\n\n')
}
