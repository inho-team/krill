import * as z from 'zod'
import type { AgentPart } from './agent.js'
import type { CliTaskState } from './cli-task.js'
import type { Member, Team } from './team.js'

const id = z.string().min(1).max(256)
const ref = z.object({ hostId: id, worktreeId: id }).strict()
export type ChannelRef = z.infer<typeof ref>
const access = z.enum(['ask', 'accept-edits', 'auto'])
export type ChannelAccess = z.infer<typeof access>

/** Orca가 엔진별로 지원하는 권한 중 채널에서 허용한 범위만 노출한다. */
export const channelAccessModes: Record<Member['engine'], readonly ChannelAccess[]> = {
  claude: access.options,
  codex: ['ask', 'auto'],
  gemini: ['ask'],
}

/** 이전 설정이나 엔진 교체로 지원하지 않는 값이 남아도 승인 범위를 넓히지 않는다. */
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
  /** 이 답을 쓴 세션. 업무 절차는 한 실행에 세션이 여럿이다. */
  sessionId?: string
  /** 답 중간에 그림이 있으면 글과 그림의 순서. */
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
/** 답을 쓴 세션. sessionId가 없는 옛 답은 같은 실행에서 그 팀원이 쓴 세션을 찾는다. */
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
/** 팀과 직접 고른 봇을 합친다. 첫 팀의 리더를 우선하고 같은 봇은 한 번만 등록한다. */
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

/** 기존 채널에는 팀 선택 기록이 없다. 어느 경우에도 참여하지 않은 봇은 호출하지 않는다. */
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

/** 한 줄에서 같은 길이의 백틱으로 감싼 코드를 뺀다. 백틱이 아주 많은 글에도 느려지지 않게 한 번만 훑는다. */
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

/** 실제로 부르는 줄만 남긴다. 인용과 코드 안의 예시는 뺀다. */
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

/** 인용이나 코드 안에서 언급한 예시는 호출하지 않는다. 봇(handoff)은 줄 맨 앞에 수신자를 명시한다. */
export function mentions(text: string, members: Member[], strict = true, teams: Team[] = [], handoff = false) {
  const names = [
    ...members.map((m) => ({ name: m.name, ids: [m.id] })),
    ...teams.map((t) => ({ name: t.name, ids: t.memberIds.filter((id) => members.some((m) => m.id === id)) })),
  ].sort((a, b) => b.name.length - a.name.length)
  /** 부른 이름의 길이와 받을 봇. 모르는 이름이거나 둘 이상이 같은 이름이면 없다. */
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
      } else if (strict) throw new ChannelError('태그한 팀이나 봇의 이름과 채널 참여 여부를 확인해 주세요.')
      else if (handoff) break
    }
  }
  return [...result]
}
export function enqueue(s: ChannelSnapshot, room: Room, msg: ChannelMessage, origin: string) {
  const threadMessages = new Set(s.messages.filter((m) => m.threadId === msg.threadId).map((m) => m.id))
  for (const memberId of msg.targets) {
    const participant = room.participants.find((p) => p.memberId === memberId)
    if (!participant) throw new ChannelError('채널 참여자를 확인해 주세요.')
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
/** 서버와 화면 시험용 클라이언트가 같은 참여자·스레드 규칙을 쓴다. */
export function applyChannelAction(s: ChannelSnapshot, a: ChannelAction, members: Member[], teams: Team[] = []) {
  const has = (id: string) => members.some((m) => m.id === id)
  if (a.kind === 'choose') throw new ChannelError('서버에서 업무 절차를 선택해 주세요.')
  if (a.kind === 'profile') {
    if (!has(a.memberId)) throw new ChannelError('팀원을 찾을 수 없어요.')
    const skills = a.skills ?? s.profiles.find((p) => p.memberId === a.memberId)?.skills ?? []
    s.profiles = s.profiles.filter((p) => p.memberId !== a.memberId)
    s.profiles.push({ skills, memberId: a.memberId, effort: a.effort, limit: a.limit, access: a.access })
  } else if (a.kind === 'room') {
    const ids = a.room.participants.map((p) => p.memberId)
    if (!ids.includes(a.room.leadId) || !ids.every(has) || new Set(ids).size !== ids.length)
      throw new ChannelError('채널 참여자와 담당자를 확인해 주세요.')
    const { teamIds, botIds } = a.room
    if (teamIds || botIds) {
      if (
        !teamIds ||
        !botIds ||
        teamIds.some((id) => !teams.some((t) => t.id === id && t.memberIds.length)) ||
        !botIds.every(has)
      )
        throw new ChannelError('선택한 팀과 봇을 확인해 주세요.')
      const roster = channelRoster(teamIds, botIds, teams, members)
      if (ids.length !== roster.participants.length || roster.participants.some((p) => !ids.includes(p.memberId)))
        throw new ChannelError('팀 구성이 바뀌었어요. 참여자를 다시 확인해 주세요.')
    }
    if (s.rooms.some((r) => r.id !== a.id && r.name === a.room.name))
      throw new ChannelError('같은 이름의 채널이 있어요.')
    const existing = s.rooms.find((r) => r.id === a.id)
    if (a.id && !existing) throw new ChannelError('채널을 찾을 수 없어요.')
    if (existing) s.rooms[s.rooms.indexOf(existing)] = { ...a.room, id: existing.id }
    else s.rooms.push({ ...a.room, id: crypto.randomUUID() })
  } else {
    if (s.messages.some((m) => m.id === a.id)) return
    const room = channelRoom(s, a.roomId, members, a.dmRef)
    if (!room) throw new ChannelError('채널과 작업할 워크트리를 확인해 주세요.')
    const root = s.messages.find((m) => m.roomId === a.roomId && m.id === a.threadId && m.id === m.threadId)
    if (a.threadId && !root) throw new ChannelError('스레드를 찾을 수 없어요.')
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
    if (!targets.every(has)) throw new ChannelError('담당 팀원을 다시 지정해 주세요.')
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
