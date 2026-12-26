import * as z from 'zod'
import type { AgentPart } from './agent.js'
import type { CliTaskState } from './cli-task.js'
import type { Member, Team } from './team.js'

const id = z.string().min(1).max(256)
const ref = z.object({ hostId: id, worktreeId: id }).strict()
export type ChannelRef = z.infer<typeof ref>
const access = z.enum(['ask', 'accept-edits', 'auto'])
export type ChannelAccess = z.infer<typeof access>

/** Exposes only the permission range allowed in channels, out of what Orca supports for each engine. */
export const channelAccessModes: Record<Member['engine'], readonly ChannelAccess[]> = {
  claude: access.options,
  codex: ['ask', 'auto'],
  gemini: ['ask'],
}

/** Even if an unsupported value remains from earlier settings or an engine change, the approval range is not widened. */
export function channelAccess(engine: Member['engine'], mode: ChannelAccess | undefined) {
  return mode && !channelAccessModes[engine].includes(mode) ? 'ask' : mode
}

const room = z
  .object({
    name: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(/^[^#@\r\n]+$/),
    leadId: id,
    teamIds: z.array(id).max(32).optional(),
    botIds: z.array(id).max(32).optional(),
    participants: z
      .array(z.object({ memberId: id, ref: ref.nullable() }).strict())
      .min(1)
      .max(32),
  })
  .strict()
export type RoomInput = z.infer<typeof room>
export type Room = RoomInput & { id: string }
export const ChannelAction = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('choose'), runId: id, workflowId: id.nullable(), workspace: ref.optional() }).strict(),
  z.object({ kind: z.literal('room'), id: id.optional(), room }).strict(),
  z
    .object({
      kind: z.literal('profile'),
      skills: z
        .array(
          z
            .string()
            .regex(/^[\w][\w.-]*$/)
            .max(128),
        )
        .max(16)
        .optional(),
      access: access.optional(),
      memberId: id,
      effort: z.string().trim().max(50),
      limit: z.number().int().min(1).max(16),
    })
    .strict(),
  z
    .object({
      kind: z.literal('post'),
      id: z.string().uuid(),
      roomId: id,
      threadId: id.optional(),
      text: z.string().trim().min(1).max(16000),
      dmRef: ref.optional(),
    })
    .strict(),
])
export type ChannelAction = z.infer<typeof ChannelAction>
export type ChannelMessage = {
  id: string
  roomId: string
  threadId: string
  author: string | null
  name: string
  text: string
  at: number
  targets: string[]
  unassigned?: string[]
  runId?: string
  /** The session that wrote this answer. A work procedure has several sessions in one run. */
  sessionId?: string
  /** The order of text and images, if there are images inside the answer. */
  parts?: AgentPart[]
}
export type ChannelSession = ChannelRef & {
  /** A chat the bot opened in its own folder. Workers handle project files. */
  home?: boolean
  /** Request IDs of worker reports already read. */
  heard?: string[]
  workflowRun?: string
  sessionId: string
  memberId: string
  roomId: string
  threadId: string
  agent: Member['engine']
  model?: string
  effort?: string
}
/** One worker a bot opened in a worktree. */
export type ChannelWorker = {
  id: string
  title: string
  agent: string
  state: CliTaskState
  /** The worker is waiting for a person. */
  asks?: boolean
  hostId: string
  worktreeId: string | null
  sessionId: string
}
export type ChannelRun = {
  /** worker: waiting for workers. review: the bot is checking a worker report. Unset: the bot is reading the request. */
  phase?: 'worker' | 'review'
  workers?: ChannelWorker[]
  recheck?: boolean
  routing?: boolean
  choices?: { id: string; name: string; updatedAt: number; approval: boolean; work?: boolean }[]
  flow?: { id: string; name: string; runId: string; number: number; posted: number; step: string }
  direct?: boolean
  id: string
  messageId: string
  origin: string
  memberId: string
  ref: ChannelRef | null
  sessionId?: string
  state: 'queued' | 'running' | 'waiting' | 'done' | 'failed' | 'unknown'
  reason?: string
}
export type ChannelSnapshot = {
  revision: number
  rooms: Room[]
  messages: ChannelMessage[]
  runs: ChannelRun[]
  sessions: ChannelSession[]
  profiles: { skills?: string[]; memberId: string; effort: string; limit: number; access?: ChannelAccess | undefined }[]
}
export const emptyChannels = (): ChannelSnapshot => ({
  revision: 0,
  rooms: [],
  messages: [],
  runs: [],
  sessions: [],
  profiles: [],
})
/** The session that wrote the answer. For old answers without a sessionId, looks for the session that member used in the same run. */
export function messageSession(s: ChannelSnapshot, m: ChannelMessage): ChannelSession | undefined {
  const run = m.runId ? s.runs.find((r) => r.id === m.runId) : undefined
  const here = s.sessions.filter((x) => x.roomId === m.roomId && x.threadId === m.threadId)
  if (m.sessionId) return here.find((x) => x.sessionId === m.sessionId)
  if (run?.flow) return here.findLast((x) => x.workflowRun === run.flow!.runId && x.memberId === m.author)
  return here.find((x) => x.sessionId === run?.sessionId)
}
/** The worktree that file paths in an answer refer to. For an answer written in a bot folder, use where the worker ran, or the linked worktree if there were several. */
export function messagePlace(s: ChannelSnapshot, m: ChannelMessage): ChannelRef | undefined {
  const session = messageSession(s, m)
  if (!session?.home) return session
  const run = s.runs.find((r) => r.id === m.runId)
  const [first, ...rest] = (run?.workers ?? []).flatMap(({ hostId, worktreeId }) =>
    worktreeId ? [{ hostId, worktreeId }] : [],
  )
  return first && rest.every((w) => sameResource(w, first)) ? first : (run?.ref ?? undefined)
}
export const sameResource = (a: ChannelRef, b: ChannelRef) => a.hostId === b.hostId && a.worktreeId === b.worktreeId
export const isPending = (r: ChannelRun) => r.state === 'running' || r.state === 'waiting' || r.state === 'queued'
export function channelRoom(
  s: ChannelSnapshot,
  roomId: string,
  members: Member[],
  dmRef?: ChannelRef,
): Room | undefined {
  if (!roomId.startsWith('dm:')) return s.rooms.find((r) => r.id === roomId)
  const member = members.find((m) => 'dm:' + m.id === roomId)
  if (!member) return
  return {
    id: roomId,
    name: member.name,
    leadId: member.id,
    participants: [{ memberId: member.id, ref: dmRef ?? null }],
  }
}
export class ChannelError extends Error {}
/** Combines teams and directly chosen bots. The leader of the first team takes priority, and the same bot is registered only once. */
export function channelRoster(teamIds: string[], botIds: string[], teams: Team[], members: Member[]) {
  const refs = new Map<string, ChannelRef | null>()
  let leadId = ''
  const add = (id: string, space?: ChannelRef | null) => {
    const m = members.find((x) => x.id === id)
    if (!m || refs.has(id)) return
    const at = space ?? m.session
    refs.set(id, at ? { hostId: at.hostId, worktreeId: at.worktreeId } : null)
  }
  for (const id of teamIds) {
    const team = teams.find((t) => t.id === id)
    if (!team) continue
    for (const memberId of team.memberIds) add(memberId, team.defaultSpace)
    if (!leadId && team.leadId && team.memberIds.includes(team.leadId) && refs.has(team.leadId)) leadId = team.leadId
  }
  for (const id of botIds) add(id)
  const participants = [...refs].map(([memberId, ref]) => ({ memberId, ref }))
  return { leadId: leadId || participants[0]?.memberId || '', participants }
}

/** Existing channels have no record of team choices. In no case is a bot that is not participating called. */
export function channelTeams(room: RoomInput, teams: Team[]) {
  return teams.filter(
    (t) =>
      (!room.teamIds || room.teamIds.includes(t.id)) &&
      t.memberIds.some((id) => room.participants.some((p) => p.memberId === id)),
  )
}

export function defaultRecipient(leadId: string, root: ChannelMessage | undefined, ids: string[]) {
  const prior = root?.targets.length === 1 ? root.targets[0] : undefined
  return prior && ids.includes(prior) ? prior : leadId
}

/** Removes code wrapped in backticks of the same length within a line. Scans only once so that text with very many backticks does not slow it down. */
function withoutCode(line: string) {
  const runs = [...line.matchAll(/`+/g)].map((m) => ({ start: m.index, end: m.index + m[0].length }))
  const later = new Map<number, number>()
  const close: (number | undefined)[] = []
  for (let i = runs.length - 1; i >= 0; i--) {
    const size = runs[i]!.end - runs[i]!.start
    close[i] = later.get(size)
    later.set(size, i)
  }
  let out = ''
  let from = 0
  for (let i = 0; i < runs.length; i++) {
    const end = close[i]
    if (end === undefined) continue
    out += line.slice(from, runs[i]!.start) + ' '
    from = runs[end]!.end
    i = end
  }
  return out + line.slice(from)
}

/** Keeps only the lines that really call someone. Examples in quotes and code are removed. */
function callLines(text: string) {
  const lines: string[] = []
  let fence = ''
  for (const raw of text.split('\n')) {
    const marker = raw.trimStart().match(/^`{3,}|^~{3,}/)?.[0]
    if (marker && !fence) fence = marker
    else if (marker?.startsWith(fence) && raw.trim() === marker) fence = ''
    else if (!marker && !fence && !/^\s*>/.test(raw)) lines.push(withoutCode(raw))
  }
  return lines
}

/** Examples mentioned in quotes or code are not called. A bot (handoff) names the receiver at the very start of a line. */
export function mentions(text: string, members: Member[], strict = true, teams: Team[] = [], handoff = false) {
  const names = [
    ...members.map((m) => ({ name: m.name, ids: [m.id] })),
    ...teams.map((t) => ({ name: t.name, ids: t.memberIds.filter((id) => members.some((m) => m.id === id)) })),
  ].sort((a, b) => b.name.length - a.name.length)
  /** The length of the called name and the bot to receive it. Absent if the name is unknown or shared by two or more. */
  const find = (word: string) => {
    const has = (n: string) => word.startsWith(n) && /^(?:[\s,!?;:，。！？]|\.(?:\s|$)|$)/.test(word.slice(n.length))
    const target = names.find((n) => has(n.name))
    if (has('all') && (!target || target.name.length <= 3)) return { length: 3, ids: members.map((m) => m.id) }
    if (!target?.ids.length || names.some((n) => n !== target && n.name === target.name)) return undefined
    return { length: target.name.length, ids: target.ids }
  }
  const result = new Set<string>()
  for (const line of callLines(text)) {
    if (handoff && !line.startsWith('@')) continue
    let end = 0
    for (const match of line.matchAll(/(?:^|[\s,，])@/gu)) {
      const start = match.index + match[0].length
      if (handoff && !/^[\s,，]*$/.test(line.slice(end, start - 1))) break
      const found = find(line.slice(start))
      if (found) {
        for (const id of found.ids) result.add(id)
        end = start + found.length
      } else if (strict)
        throw new ChannelError('Check the name of the tagged team or bot and whether it is in the channel.')
      else if (handoff) break
    }
  }
  return [...result]
}
export function enqueue(s: ChannelSnapshot, room: Room, msg: ChannelMessage, origin: string) {
  const threadMessages = new Set(s.messages.filter((m) => m.threadId === msg.threadId).map((m) => m.id))
  for (const memberId of msg.targets) {
    const participant = room.participants.find((p) => p.memberId === memberId)
    if (!participant) throw new ChannelError('Check the channel participants.')
    // A chat in a bot folder is not a place to work.
    const bound = s.sessions.find((x) => !x.home && x.threadId === msg.threadId && x.memberId === memberId)
    const previous = s.runs.find((r) => r.memberId === memberId && threadMessages.has(r.messageId))
    const target = participant.ref && (bound ?? (previous ? previous.ref : participant.ref))
    s.runs.push({
      id: crypto.randomUUID(),
      messageId: msg.id,
      origin,
      memberId,
      ref: target ? { hostId: target.hostId, worktreeId: target.worktreeId } : null,
      state: 'queued',
    })
  }
  s.messages.push(msg)
}
/** The server and the test client for the screen use the same participant and thread rules. */
export function applyChannelAction(s: ChannelSnapshot, a: ChannelAction, members: Member[], teams: Team[] = []) {
  const has = (id: string) => members.some((m) => m.id === id)
  if (a.kind === 'choose') throw new ChannelError('Choose the work procedure on the server.')
  if (a.kind === 'profile') {
    if (!has(a.memberId)) throw new ChannelError('The member was not found.')
    const skills = a.skills ?? s.profiles.find((p) => p.memberId === a.memberId)?.skills ?? []
    s.profiles = s.profiles.filter((p) => p.memberId !== a.memberId)
    s.profiles.push({ skills, memberId: a.memberId, effort: a.effort, limit: a.limit, access: a.access })
  } else if (a.kind === 'room') {
    const ids = a.room.participants.map((p) => p.memberId)
    if (!ids.includes(a.room.leadId) || !ids.every(has) || new Set(ids).size !== ids.length)
      throw new ChannelError('Check the channel participants and the assignee.')
    const { teamIds, botIds } = a.room
    if (teamIds || botIds) {
      if (
        !teamIds ||
        !botIds ||
        teamIds.some((id) => !teams.some((t) => t.id === id && t.memberIds.length)) ||
        !botIds.every(has)
      )
        throw new ChannelError('Check the selected teams and bots.')
      const roster = channelRoster(teamIds, botIds, teams, members)
      if (ids.length !== roster.participants.length || roster.participants.some((p) => !ids.includes(p.memberId)))
        throw new ChannelError('The team changed. Check the participants again.')
    }
    if (s.rooms.some((r) => r.id !== a.id && r.name === a.room.name))
      throw new ChannelError('A channel with the same name exists.')
    const existing = s.rooms.find((r) => r.id === a.id)
    if (a.id && !existing) throw new ChannelError('The channel was not found.')
    if (existing) s.rooms[s.rooms.indexOf(existing)] = { ...a.room, id: existing.id }
    else s.rooms.push({ ...a.room, id: crypto.randomUUID() })
  } else {
    if (s.messages.some((m) => m.id === a.id)) return
    const room = channelRoom(s, a.roomId, members, a.dmRef)
    if (!room) throw new ChannelError('Check the channel and the worktree to work in.')
    const root = s.messages.find((m) => m.roomId === a.roomId && m.id === a.threadId && m.id === m.threadId)
    if (a.threadId && !root) throw new ChannelError('The thread was not found.')
    const people = members.filter((m) => room.participants.some((p) => p.memberId === m.id))
    const explicit = a.roomId.startsWith('dm:') ? [] : mentions(a.text, people, true, channelTeams(room, teams))
    const targets = explicit.length
      ? explicit
      : [
          defaultRecipient(
            room.leadId,
            root,
            people.map((m) => m.id),
          ),
        ]
    if (!targets.every(has)) throw new ChannelError('Choose the assigned member again.')
    enqueue(
      s,
      room,
      {
        id: a.id,
        threadId: root?.id ?? a.id,
        roomId: a.roomId,
        text: a.text,
        author: null,
        name: '',
        at: Date.now(),
        targets,
      },
      a.id,
    )
  }
  s.revision++
}
