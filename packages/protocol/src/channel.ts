import * as z from 'zod'
import type { Member, Team } from './team.js'

const id = z.string().min(1).max(256)
const ref = z.object({ hostId: id, worktreeId: id }).strict()
export type ChannelRef = z.infer<typeof ref>
const access = z.enum(['ask', 'accept-edits', 'auto'])
export type ChannelAccess = z.infer<typeof access>
const room = z
  .object({
    name: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(/^[^#@\r\n]+$/),
    leadId: id,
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
}
export type ChannelSession = ChannelRef & {
  workflowRun?: string
  sessionId: string
  memberId: string
  roomId: string
  threadId: string
  agent: Member['engine']
  model?: string
  effort?: string
}
export type ChannelRun = {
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
/** members는 채널 참여자다. 팀을 부르면 그 팀에서 참여 중인 팀원을 모두 부른다. */
export function mentions(text: string, members: Member[], strict = true, teams: Team[] = []) {
  const names = [...members].sort((a, b) => b.name.length - a.name.length)
  const result = new Set<string>()
  const boundary = /^[\s,.!?;:，。！？]|^$/
  for (const match of text.matchAll(/(?:^|\s)@/gu)) {
    const word = text.slice(match.index + match[0].length)
    const has = (n: string) => word.startsWith(n) && boundary.test(word.slice(n.length))
    if (['팀', '전체', 'all', 'team'].some(has)) {
      for (const m of names) result.add(m.id)
      continue
    }
    const m = names.find((n) => has(n.name))
    const team = teams.filter((x) => has(x.name)).sort((a, b) => b.name.length - a.name.length)[0]
    if (team && team.name.length > (m?.name.length ?? 0)) {
      const inside = names.filter((n) => team.memberIds.includes(n.id))
      if (inside.length && !teams.some((x) => x.id !== team.id && x.name === team.name)) {
        for (const n of inside) result.add(n.id)
        continue
      }
    }
    if (!m || names.some((n) => n.id !== m.id && n.name === m.name)) {
      if (strict) throw new ChannelError('멘션할 팀원의 이름과 채널 참여 여부를 확인해 주세요.')
      continue
    }
    result.add(m.id)
  }
  return [...result]
}
export function enqueue(s: ChannelSnapshot, room: Room, msg: ChannelMessage, origin: string) {
  const threadMessages = new Set(s.messages.filter((m) => m.threadId === msg.threadId).map((m) => m.id))
  for (const memberId of msg.targets) {
    const participant = room.participants.find((p) => p.memberId === memberId)
    if (!participant) throw new ChannelError('채널 참여자를 확인해 주세요.')
    const bound = s.sessions.find((x) => x.threadId === msg.threadId && x.memberId === memberId)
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
    if (s.rooms.some((r) => r.id !== a.id && r.name === a.room.name))
      throw new ChannelError('같은 이름의 채널이 있어요.')
    const existing = s.rooms.find((r) => r.id === a.id)
    if (a.id && !existing) throw new ChannelError('채널을 찾을 수 없어요.')
    if (existing) Object.assign(existing, a.room)
    else s.rooms.push({ ...a.room, id: crypto.randomUUID() })
  } else {
    if (s.messages.some((m) => m.id === a.id)) return
    const room = channelRoom(s, a.roomId, members, a.dmRef)
    if (!room) throw new ChannelError('채널과 작업할 워크트리를 확인해 주세요.')
    const root = s.messages.find((m) => m.roomId === a.roomId && m.id === a.threadId && m.id === m.threadId)
    if (a.threadId && !root) throw new ChannelError('스레드를 찾을 수 없어요.')
    const people = members.filter((m) => room.participants.some((p) => p.memberId === m.id))
    const explicit = a.roomId.startsWith('dm:') ? [] : mentions(a.text, people, true, teams)
    const targets = explicit.length ? explicit : root ? root.targets : [room.leadId]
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
