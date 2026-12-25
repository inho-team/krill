import {
  type AssistantBot,
  type AssistantPatch,
  DEFAULT_PERSONALITY,
  MEMBER_COLORS,
  TEAM_COLORS,
  type Member,
  type MemberInput,
  type MemberPatch,
  type Personality,
  type Team,
  type TeamInput,
  type TeamPatch,
} from '@pitter/protocol'

type Engine = Member['engine']

/** Bot을 고치는 화면의 칸. traits는 쉼표나 줄바꿈으로 나눈 글이다. 일하는 방식(workStyle)은 폰에서 고치지 않는다. */
export type BotForm = {
  name: string
  role: string
  engine: Engine
  model: string
  /** 추론 강도. 비서만 고른다. */
  effort: string
  color: string
  tone: Personality['tone']
  reporting: Personality['reporting']
  whenStuck: Personality['whenStuck']
  traits: string
  instructions: string
  teamIds: string[]
}

/** 서버의 한도와 같다. */
export const BOT_LIMITS = {
  name: 64,
  role: 60,
  model: 120,
  effort: 40,
  instructions: 8000,
  trait: 40,
  traits: 12,
} as const

export const EMPTY_BOT: BotForm = {
  name: '',
  role: '',
  engine: 'claude',
  model: '',
  effort: '',
  color: MEMBER_COLORS[0],
  tone: DEFAULT_PERSONALITY.tone,
  reporting: DEFAULT_PERSONALITY.reporting,
  whenStuck: DEFAULT_PERSONALITY.whenStuck,
  traits: DEFAULT_PERSONALITY.traits.join(', '),
  instructions: '',
  teamIds: [],
}

/** 적은 특징을 하나씩 나눈다. 빈 것과 겹친 것은 뺀다. */
export const traitsOf = (text: string): string[] => [
  ...new Set(
    text
      .split(/[,\n]/)
      .map((s) => s.trim())
      .filter(Boolean),
  ),
]

const teamsOf = (teams: Team[], memberId: string) =>
  teams.filter((t) => t.memberIds.includes(memberId)).map((t) => t.id)

export const botFormOf = (m: Member | AssistantBot, teams: Team[]): BotForm => ({
  name: m.name,
  role: m.role,
  engine: m.engine,
  model: m.model ?? '',
  effort: 'effort' in m ? (m.effort ?? '') : '',
  color: m.color,
  tone: m.personality.tone,
  reporting: m.personality.reporting,
  whenStuck: m.personality.whenStuck,
  traits: m.personality.traits.join(', '),
  instructions: m.instructions,
  teamIds: teamsOf(teams, m.id),
})

export type BotProblem = {
  field: 'name' | 'role' | 'model' | 'effort' | 'instructions' | 'traits'
  why: 'empty' | 'long' | 'many'
}

/** 저장할 수 없는 까닭이 있는 칸. 없으면 undefined다. */
export function botProblem(f: BotForm): BotProblem | undefined {
  if (!f.name.trim()) return { field: 'name', why: 'empty' }
  if (f.name.trim().length > BOT_LIMITS.name) return { field: 'name', why: 'long' }
  if (f.role.trim().length > BOT_LIMITS.role) return { field: 'role', why: 'long' }
  if (f.model.trim().length > BOT_LIMITS.model) return { field: 'model', why: 'long' }
  if (f.effort.trim().length > BOT_LIMITS.effort) return { field: 'effort', why: 'long' }
  const traits = traitsOf(f.traits)
  if (traits.length > BOT_LIMITS.traits) return { field: 'traits', why: 'many' }
  if (traits.some((x) => x.length > BOT_LIMITS.trait)) return { field: 'traits', why: 'long' }
  if (f.instructions.length > BOT_LIMITS.instructions) return { field: 'instructions', why: 'long' }
  return undefined
}

const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i])
const sorted = (a: string[]) => [...a].sort()

/** 새 Bot으로 보낼 값. 일하는 방식은 기본값을 쓴다. */
export function botInput(f: BotForm): MemberInput {
  return {
    name: f.name.trim(),
    engine: f.engine,
    color: f.color,
    role: f.role.trim(),
    ...(f.model.trim() ? { model: f.model.trim() } : {}),
    personality: {
      ...DEFAULT_PERSONALITY,
      tone: f.tone,
      reporting: f.reporting,
      whenStuck: f.whenStuck,
      traits: traitsOf(f.traits),
    },
    instructions: f.instructions,
    ...(f.teamIds.length ? { teamIds: f.teamIds } : {}),
  }
}

/** 바뀐 칸만 담는다. 바뀐 것이 없으면 undefined다. */
export function botPatch(m: Member | AssistantBot, teams: Team[], f: BotForm): MemberPatch | undefined {
  const patch: MemberPatch = {}
  if (f.name.trim() !== m.name) patch.name = f.name.trim()
  if (f.role.trim() !== m.role) patch.role = f.role.trim()
  if (f.engine !== m.engine) patch.engine = f.engine
  if (f.color !== m.color) patch.color = f.color
  // 모델을 비우면 에이전트의 기본 모델을 쓴다.
  if (f.model.trim() !== (m.model ?? '')) patch.model = f.model.trim() || null
  if (f.instructions !== m.instructions) patch.instructions = f.instructions
  const p: NonNullable<MemberPatch['personality']> = {}
  if (f.tone !== m.personality.tone) p.tone = f.tone
  if (f.reporting !== m.personality.reporting) p.reporting = f.reporting
  if (f.whenStuck !== m.personality.whenStuck) p.whenStuck = f.whenStuck
  const traits = traitsOf(f.traits)
  if (!same(traits, m.personality.traits)) p.traits = traits
  if (Object.keys(p).length) patch.personality = p
  if (!same(sorted(f.teamIds), sorted(teamsOf(teams, m.id)))) patch.teamIds = f.teamIds
  return Object.keys(patch).length ? patch : undefined
}

/** 비서에서 바뀐 칸만 담는다. 비서는 팀에 넣지 않는다. */
export function assistantPatch(bot: AssistantBot, f: BotForm): AssistantPatch | undefined {
  const { teamIds: _teams, ...patch }: AssistantPatch & MemberPatch = botPatch(bot, [], f) ?? {}
  if (f.effort.trim() !== (bot.effort ?? '')) patch.effort = f.effort.trim() || null
  return Object.keys(patch).length ? patch : undefined
}

/** 에이전트를 고른다. 비서는 모델과 강도를 정해 두고 쓰므로, 앞 에이전트의 값을 비운다. */
export const pickEngine = (f: BotForm, engine: Engine, assistant: boolean): BotForm => ({
  ...f,
  engine,
  ...(assistant && engine !== f.engine ? { model: '', effort: '' } : {}),
})

/** 팀을 고치는 화면의 칸. 기본 작업 공간, 일 받는 방식, 워크플로는 폰에서 고치지 않는다. */
export type TeamForm = { name: string; color: Team['color']; owns: string; memberIds: string[]; leadId: string | null }

export const TEAM_LIMITS = { name: 64, owns: 2000 } as const
export const EMPTY_TEAM: TeamForm = { name: '', color: TEAM_COLORS[0], owns: '', memberIds: [], leadId: null }

export const teamFormOf = (t: Team): TeamForm => ({
  name: t.name,
  color: t.color,
  owns: t.owns,
  memberIds: [...t.memberIds],
  leadId: t.leadId,
})

/** 팀원을 넣거나 뺀다. 팀장을 빼면 팀장 자리도 비운다. */
export function toggleMember(f: TeamForm, id: string): TeamForm {
  const has = f.memberIds.includes(id)
  return {
    ...f,
    memberIds: has ? f.memberIds.filter((x) => x !== id) : [...f.memberIds, id],
    leadId: has && f.leadId === id ? null : f.leadId,
  }
}

export function teamProblem(f: TeamForm): { field: 'name' | 'owns'; why: 'empty' | 'long' } | undefined {
  if (!f.name.trim()) return { field: 'name', why: 'empty' }
  if (f.name.trim().length > TEAM_LIMITS.name) return { field: 'name', why: 'long' }
  if (f.owns.length > TEAM_LIMITS.owns) return { field: 'owns', why: 'long' }
  return undefined
}

export function teamInput(f: TeamForm): TeamInput {
  return {
    name: f.name.trim(),
    color: f.color,
    ...(f.owns.trim() ? { owns: f.owns } : {}),
    ...(f.memberIds.length ? { memberIds: f.memberIds } : {}),
    ...(f.leadId ? { leadId: f.leadId } : {}),
  }
}

/** 바뀐 칸만 담는다. 바뀐 것이 없으면 undefined다. */
export function teamPatch(t: Team, f: TeamForm): TeamPatch | undefined {
  const patch: TeamPatch = {}
  if (f.name.trim() !== t.name) patch.name = f.name.trim()
  if (f.color !== t.color) patch.color = f.color
  if (f.owns !== t.owns) patch.owns = f.owns
  if (!same(f.memberIds, t.memberIds)) patch.memberIds = f.memberIds
  if (f.leadId !== t.leadId) patch.leadId = f.leadId
  return Object.keys(patch).length ? patch : undefined
}
