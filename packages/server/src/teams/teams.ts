import { EventEmitter } from 'node:events'
import { Assistant } from './assistant.js'
import { randomUUID } from 'node:crypto'
import {
  ASSISTANT_ID,
  DEFAULT_PERSONALITY,
  MEMBER_COLORS,
  BOT_ICON_COUNT,
  type AssistantPatch,
  type Member,
  type MemberInput,
  type MemberPatch,
  type SessionBinding,
  type Team,
  type TeamInput,
  type TeamPatch,
  type TeamsSnapshot,
} from '@pitter/protocol'
import type { Store } from '../storage/store.js'

export class TeamNotFound extends Error {
  constructor(kind: string, id: string) {
    super(`${kind} not found: ${id}`)
  }
}
export class TeamBadInput extends Error {}

/** Number of task sessions remembered per member. */
const WORK_LIMIT = 20
const recent = (all: SessionBinding[], but: SessionBinding) =>
  all.filter((x) => x.hostId !== but.hostId || x.sessionId !== but.sessionId).slice(0, WORK_LIMIT)

// 기본 그림이 다 쓰이면 다른 배색의 다음 묶음을 연다. 삭제된 자리는 먼저 다시 쓴다.
function drawIcon(used: Set<number>) {
  for (let start = 0; ; start += BOT_ICON_COUNT) {
    const free = Array.from({ length: BOT_ICON_COUNT }, (_, i) => start + i).filter((id) => !used.has(id))
    if (free.length) return free[Math.floor(Math.random() * free.length)]!
  }
}

type DocStore = Pick<
  Store,
  'teams' | 'members' | 'assistant' | 'assistantHome' | 'getSetting' | 'setSetting' | 'transaction'
>

/**
 * Teams and members (Pitter's own state). Membership is defined by the team's memberIds. Every change announces a snapshot via 'teams'.
 */
export class TeamsService extends EventEmitter {
  readonly assistant: Assistant
  private teams: Team[]
  private members: Member[]

  constructor(
    private readonly store: DocStore,
    private readonly newId: () => string = randomUUID,
  ) {
    super()
    this.assistant = new Assistant(store, () => this.changed())
    this.teams = store.teams.list()
    this.members = store.members.list()
    if (this.members.some((m) => m.iconId === undefined)) {
      const used = this.usedIcons()
      this.changeTogether(() => {
        this.members = this.members.map((m) => {
          if (m.iconId !== undefined) return m
          const iconId = drawIcon(used)
          used.add(iconId)
          const updated = { ...m, iconId }
          this.saveMember(updated)
          return updated
        })
      })
    }
  }

  private usedIcons() {
    return new Set(this.members.flatMap((m) => (m.iconId === undefined ? [] : [m.iconId])))
  }

  snapshot(): TeamsSnapshot {
    return {
      ...(this.assistant.session ? { assistant: this.assistant.session } : {}),
      assistantBot: this.assistant.bot,
      ...(this.assistant.past.length ? { assistantPast: this.assistant.past } : {}),
      teams: this.teams.map((t) => ({ ...t })),
      // The assistant is listed without its main conversation link. Its tasks always run in separately opened sessions.
      members: [...this.members, this.assistant.bot].map((m) => ({ ...m })),
    }
  }

  patchAssistant(patch: AssistantPatch): TeamsSnapshot {
    this.assistant.patch(patch)
    return this.snapshot()
  }

  renewAssistant(): TeamsSnapshot {
    this.assistant.renew()
    return this.snapshot()
  }

  member(id: string): Member {
    if (id === ASSISTANT_ID) return this.assistant.bot
    const m = this.members.find((x) => x.id === id)
    if (!m) throw new TeamNotFound('Member', id)
    return m
  }

  createTeam(input: TeamInput): TeamsSnapshot {
    this.checkMembers(input.memberIds ?? [], input.leadId ?? null)
    const team: Team = {
      id: this.newId(),
      name: input.name,
      color: input.color,
      owns: input.owns ?? '',
      memberIds: [...new Set(input.memberIds ?? [])],
      leadId: input.leadId ?? null,
      defaultSpace: input.defaultSpace ?? null,
      pickUp: input.pickUp ?? 'label',
      workflow: input.workflow ?? 'review',
      createdAt: Date.now(),
    }
    this.saveTeam(team)
    this.teams.push(team)
    return this.changed()
  }

  patchTeam(id: string, patch: TeamPatch): TeamsSnapshot {
    const team = this.team(id)
    const next: Team = { ...team, ...patch, ...(patch.memberIds ? { memberIds: [...new Set(patch.memberIds)] } : {}) }
    this.checkMembers(next.memberIds, next.leadId)
    this.changeTogether(() => {
      this.replaceTeam(next)
      if (next.workflow !== team.workflow) this.emit('teamWorkflow', id)
    })
    return this.changed()
  }

  deleteTeam(id: string): TeamsSnapshot {
    this.team(id)
    this.changeTogether(() => {
      this.teams = this.teams.filter((t) => t.id !== id)
      this.store.teams.delete(id)
      this.emit('teamDeleted', id)
    })
    return this.changed()
  }

  createMember(input: MemberInput): TeamsSnapshot {
    for (const t of input.teamIds ?? []) this.team(t)
    const member: Member = {
      id: this.newId(),
      name: input.name,
      iconId: drawIcon(this.usedIcons()),
      color: input.color ?? MEMBER_COLORS[this.members.length % MEMBER_COLORS.length]!,
      role: input.role ?? '',
      engine: input.engine,
      ...(input.model ? { model: input.model } : {}),
      personality: input.personality ?? DEFAULT_PERSONALITY,
      instructions: input.instructions ?? '',
      createdAt: Date.now(),
    }
    this.changeTogether(() => {
      this.members = [...this.members, member]
      this.saveMember(member)
      if (input.teamIds) this.setTeams(member.id, input.teamIds)
    })
    return this.changed()
  }

  patchMember(id: string, patch: MemberPatch): TeamsSnapshot {
    const m = this.member(id)
    for (const t of patch.teamIds ?? []) this.team(t)
    const { teamIds, personality, model, ...rest } = patch
    if (id === ASSISTANT_ID) {
      this.changeTogether(() => {
        if (teamIds) this.setTeams(id, teamIds)
      })
      return this.patchAssistant({
        ...rest,
        ...(personality ? { personality } : {}),
        ...(model !== undefined ? { model } : {}),
      })
    }
    const next: Member = { ...m, ...rest, personality: { ...m.personality, ...personality } }
    if (model !== undefined) {
      if (model === null) delete next.model
      else next.model = model
    }
    this.changeTogether(() => {
      this.replaceMember(next)
      if (teamIds) this.setTeams(id, teamIds)
    })
    return this.changed()
  }

  deleteMember(id: string): TeamsSnapshot {
    if (id === ASSISTANT_ID) throw new TeamBadInput('The assistant cannot be deleted.')
    this.member(id)
    this.changeTogether(() => {
      this.members = this.members.filter((m) => m.id !== id)
      this.store.members.delete(id)
      this.emit('memberDeleted', id)
      for (const t of this.teams)
        if (t.memberIds.includes(id) || t.leadId === id)
          this.replaceTeam({
            ...t,
            memberIds: t.memberIds.filter((x) => x !== id),
            leadId: t.leadId === id ? null : t.leadId,
          })
    })
    return this.changed()
  }

  /** Sets the main conversation. The previous one stays with the tasks. The assistant's main conversation is not changed here. */
  bindSession(id: string, session: SessionBinding): TeamsSnapshot {
    if (id === ASSISTANT_ID) return this.snapshot()
    const { session: before, works, ...m } = this.member(id)
    const rest = recent([...(before ? [before] : []), ...(works ?? [])], session)
    this.replaceMember({ ...m, session, ...(rest.length ? { works: rest } : {}) })
    return this.changed()
  }

  /** Records a session opened to do a task. The main conversation stays as it is. */
  addWork(id: string, session: SessionBinding): TeamsSnapshot {
    if (id === ASSISTANT_ID) return this.snapshot()
    const m = this.member(id)
    this.replaceMember({ ...m, works: [session, ...recent(m.works ?? [], session)].slice(0, WORK_LIMIT) })
    return this.changed()
  }

  // Synchronous listeners that change membership, assignees and workflows also run in the same transaction.
  // The template is computed from the new team lineup, so on failure the array from before the swap is restored.
  private changeTogether(write: () => undefined): void {
    const { teams, members } = this
    this.store.transaction(write, () => {
      this.teams = teams
      this.members = members
    })
  }

  private setTeams(memberId: string, teamIds: string[]): void {
    for (const t of this.teams) {
      const want = teamIds.includes(t.id)
      const has = t.memberIds.includes(memberId)
      if (want && !has) this.replaceTeam({ ...t, memberIds: [...t.memberIds, memberId] })
      if (!want && has)
        this.replaceTeam({
          ...t,
          memberIds: t.memberIds.filter((x) => x !== memberId),
          leadId: t.leadId === memberId ? null : t.leadId,
        })
    }
  }

  private checkMembers(ids: string[], leadId: string | null): void {
    const known = new Set([ASSISTANT_ID, ...this.members.map((m) => m.id)])
    const missing = ids.filter((id) => !known.has(id))
    if (missing.length) throw new TeamBadInput(`Unknown members: ${missing.join(', ')}`)
    if (leadId !== null && !ids.includes(leadId)) throw new TeamBadInput('The team lead must be one of the members.')
  }

  team(id: string): Team {
    const t = this.teams.find((x) => x.id === id)
    if (!t) throw new TeamNotFound('Team', id)
    return t
  }

  private replaceTeam(t: Team): void {
    this.teams = this.teams.map((x) => (x.id === t.id ? t : x))
    this.saveTeam(t)
  }

  private replaceMember(m: Member): void {
    this.saveMember(m)
    this.members = this.members.map((x) => (x.id === m.id ? m : x))
  }

  private saveTeam(t: Team): void {
    this.store.teams.save(t.id, t, t.createdAt)
  }

  private saveMember(m: Member): void {
    this.store.members.save(m.id, m, m.createdAt)
  }

  private changed(): TeamsSnapshot {
    const snap = this.snapshot()
    this.emit('teams', snap)
    return snap
  }
}
