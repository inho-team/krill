import * as z from 'zod'
import type { AgentSummary } from './agent.js'
import type { AssistantBot } from './assistant.js'

/** Team colors (swatches in section 4.10 of the mockup). The screen maps them to CSS colors. */
export const TEAM_COLORS = ['purple', 'blue', 'green', 'orange'] as const
/** Default member colors (avatar colors in section 2.3 of the mockup). */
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
/** A new team. Only the name and color are required. */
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
    /** Teams to join on creation. */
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
  /** Reasoning effort. Only the assistant sets it for now. */
  effort?: string
  personality: Personality
  instructions: string
  /** The main conversation. This is the session a person keeps going with this Bot, and assigned work does not change it. */
  session?: SessionBinding
  /** Sessions opened separately for assigned work. Most recent first. */
  works?: SessionBinding[]
  createdAt: number
}

export type AssistantBinding = SessionBinding
export type TeamsSnapshot = {
  teams: Team[]
  /** Includes the assistant (ASSISTANT_ID). The assistant carries no session. */
  members: Member[]
  /** The assistant's main conversation. Absent if it has not started yet. */
  assistant?: AssistantBinding
  /** The assistant's settings. Old servers that do not know this value do not send it. */
  assistantBot?: AssistantBot
  /** The assistant's conversations from before a new one was started. Most recent first. */
  assistantPast?: AssistantBinding[]
}
export type TeamServerMessage = { v: 1; type: 'teams.changed' } & TeamsSnapshot

export type MemberStatus = 'need' | 'work' | 'done' | 'idle' | 'unknown'

type Bound = Pick<Member, 'session' | 'works'>
type Sessions = Record<string, AgentSummary[]>

const listed = (b: SessionBinding | undefined, sessions: Sessions) =>
  b && sessions[b.hostId]?.find((s) => s.sessionId === b.sessionId)

/** Most urgent first. */
const URGENCY: MemberStatus[] = ['need', 'work', 'done', 'unknown', 'idle']
/** Status of one open session. */
export const statusOf = (s: AgentSummary): MemberStatus =>
  s.status === 'attention' ? 'need' : s.status === 'working' ? 'work' : s.status === 'unknown' ? 'unknown' : 'done'
// Hermes on the phone has no toSorted.
const mostUrgent = (all: AgentSummary[]): AgentSummary | undefined =>
  URGENCY.flatMap((u) => all.find((s) => statusOf(s) === u) ?? [])[0]

/** The main conversation (only while it is still in orca's list). */
export const mainSession = (m: Bound, sessions: Sessions): AgentSummary | undefined => listed(m.session, sessions)

/** Sessions doing assigned work that are still open. */
export const workSessions = (m: Bound, sessions: Sessions): AgentSummary[] =>
  (m.works ?? []).flatMap((b) => listed(b, sessions) ?? [])

/** The session that represents this member: one waiting for an answer, then the main conversation, then the most urgent assigned work. */
export function memberSession(m: Bound, sessions: Sessions): AgentSummary | undefined {
  const main = mainSession(m, sessions)
  const works = workSessions(m, sessions)
  const all = main ? [main, ...works] : works
  return all.find((s) => statusOf(s) === 'need') ?? main ?? mostUrgent(works)
}

/** The most urgent status among the main conversation and assigned work. Idle if no session is open. */
export function memberStatus(m: Bound, sessions: Sessions): MemberStatus {
  const main = mainSession(m, sessions)
  const first = mostUrgent([...(main ? [main] : []), ...workSessions(m, sessions)])
  return first ? statusOf(first) : 'idle'
}

/** The member using this session. Looks at both the main conversation and assigned work. */
export const memberOf = <M extends Bound>(
  members: readonly M[],
  at: { hostId: string | undefined; sessionId?: string | undefined },
): M | undefined => {
  const same = (b?: SessionBinding) => !!b && b.hostId === at.hostId && b.sessionId === at.sessionId
  return members.find((m) => same(m.session) || m.works?.some(same))
}

/** Turns the personality into sentences for the agent to follow. */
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

/** First message of a member session: instructions, personality and the user's text, separated by blank lines. */
export function composeFirstMessage(m: Pick<Member, 'instructions' | 'personality'>, text: string): string {
  const style = personalityLines(m.personality).map((x) => `- ${x}`)
  return [m.instructions.trim(), style.join('\n'), text].filter(Boolean).join('\n\n')
}
