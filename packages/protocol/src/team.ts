import * as z from 'zod'
import type { AgentSummary } from './agent.js'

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

export type Member = {
  id: string
  name: string
  color: string
  role: string
  engine: (typeof ENGINES)[number]
  model?: string
  personality: Personality
  instructions: string
  /** 지금 묶인 orca 에이전트 세션. */
  session?: { hostId: string; worktreeId: string; sessionId: string }
  createdAt: number
}

export type AssistantBinding = NonNullable<Member['session']>
export type TeamsSnapshot = { teams: Team[]; members: Member[]; assistant?: AssistantBinding }
export type TeamServerMessage = { v: 1; type: 'teams.changed' } & TeamsSnapshot

export type MemberStatus = 'need' | 'work' | 'done' | 'idle' | 'unknown'

/** 팀원에 묶인 세션(orca 목록에 아직 있을 때만). */
export function memberSession(m: Member, sessions: Record<string, AgentSummary[]>): AgentSummary | undefined {
  const b = m.session
  if (!b) return undefined
  return sessions[b.hostId]?.find((s) => s.sessionId === b.sessionId)
}

/** 묶인 세션의 orca 상태로 팀원 상태를 정한다. 세션이 없으면 Idle. */
export function memberStatus(m: Member, sessions: Record<string, AgentSummary[]>): MemberStatus {
  const s = memberSession(m, sessions)
  if (!s) return 'idle'
  if (s.status === 'attention') return 'need'
  if (s.status === 'working') return 'work'
  return s.status === 'unknown' ? 'unknown' : 'done'
}

/** 팀원 세션의 첫 메시지: 지시문 + 빈 줄 + 사용자 글. */
export function composeFirstMessage(instructions: string, text: string): string {
  const head = instructions.trim()
  return head ? `${head}\n\n${text}` : text
}
