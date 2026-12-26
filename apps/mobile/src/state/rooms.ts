import {
  callTargets,
  channelTeams,
  channelRoster,
  defaultRecipient,
  emptyChannels,
  isPending,
  messageSession,
  type AgentCommands,
  type ChannelAction,
  type ChannelMessage,
  type ChannelRun,
  type ChannelSnapshot,
  type Member,
  type Room,
  type RoomInput,
  type Team,
} from '@pitter/protocol'
import { plainText } from './markdown'
import type { SessionRef, Status } from './views'

/** 채널을 읽고 쓰는 길. 연결이 바뀌면 새로 받는다. */
export type RoomsIo = {
  list(revision: number): Promise<ChannelSnapshot | null | 'unsupported'>
  act(action: ChannelAction): Promise<ChannelSnapshot>
  /** 채널에서 /로 고를 수 있는 스킬. */
  skills(): Promise<{ name: string; description: string }[]>
}

export type RoomsState = {
  /** unsupported: 컴퓨터의 pitter가 채널을 모른다. */
  phase: 'loading' | 'ready' | 'unsupported'
  data: ChannelSnapshot
}

const POLL_MS = 2000
/** 채널을 모르는 컴퓨터에는 가끔만 다시 묻는다. */
const RECHECK_MS = 60_000

/** 채널의 지금 상태를 주기적으로 받아 둔다. 서버가 바뀐 것만 알려 주므로 짧게 물어도 가볍다. */
export class Rooms {
  state: RoomsState = { phase: 'loading', data: emptyChannels() }
  private readonly listeners = new Set<() => void>()
  private io: RoomsIo | undefined
  private timer: ReturnType<typeof setTimeout> | undefined
  /** 멈추거나 다시 시작하면 올라간다. 앞선 요청의 답을 버린다. */
  private round = 0

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  start(io: RoomsIo): void {
    this.stop()
    this.io = io
    void this.poll(this.round)
  }

  stop(): void {
    this.round++
    this.io = undefined
    clearTimeout(this.timer)
  }

  /** 등록을 해제하면 받은 것을 지운다. */
  clear(): void {
    this.stop()
    this.put({ phase: 'loading', data: emptyChannels() })
  }

  async act(action: ChannelAction): Promise<void> {
    const { io, round } = this
    if (!io) throw new Error('offline')
    const next = await io.act(action)
    if (round === this.round) this.accept(next)
  }

  async skills(): Promise<AgentCommands> {
    if (!this.io) throw new Error('offline')
    const found = await this.io.skills()
    return { commands: found.map((s) => ({ kind: 'skill', ...s })), pending: false }
  }

  private async poll(round: number): Promise<void> {
    const io = this.io
    if (!io) return
    let wait = POLL_MS
    try {
      const next = await io.list(this.state.phase === 'ready' ? this.state.data.revision : -1)
      if (round !== this.round) return
      if (next === 'unsupported') {
        wait = RECHECK_MS
        this.put({ phase: 'unsupported', data: emptyChannels() })
      } else if (next) this.accept(next)
      else if (this.state.phase !== 'ready') this.put({ phase: 'ready', data: this.state.data })
    } catch {
      // 닿지 않으면 마지막으로 받은 것을 둔다. 끊김은 연결 띠가 알린다.
      if (round !== this.round) return
    }
    this.timer = setTimeout(() => void this.poll(round), wait)
  }

  private accept(next: ChannelSnapshot): void {
    // 늦게 온 옛 답이 새 상태를 덮지 않게 한다.
    if (this.state.phase === 'ready' && next.revision < this.state.data.revision) return
    this.put({ phase: 'ready', data: next })
  }

  private put(state: RoomsState): void {
    this.state = state
    for (const fn of this.listeners) fn()
  }
}

export type RoomRow = {
  id: string
  name: string
  people: number
  /** How many runs wait for an answer. */
  waits: number
  working: boolean
  /** The message behind the first waiting run. `choose` means a workflow has to be picked for it. */
  asked?: { text: string; choose: boolean }
}

/** 첫 화면의 채널 줄. 답을 기다리는 일이 있는 채널을 표시한다. */
export function roomRows(s: ChannelSnapshot): RoomRow[] {
  const messageOf = new Map(s.messages.map((m) => [m.id, m]))
  const pending = s.runs.filter(isPending)
  return s.rooms.map((r) => {
    const here = pending.filter((x) => messageOf.get(x.messageId)?.roomId === r.id)
    const waiting = here.filter((x) => x.state === 'waiting')
    const first = waiting[0]
    return {
      id: r.id,
      name: r.name,
      people: r.participants.length,
      waits: waiting.length,
      working: here.length > waiting.length,
      ...(first ? { asked: { text: plainText(messageOf.get(first.messageId)!.text), choose: !!first.choices } } : {}),
    }
  })
}

export type RunLine = {
  run: ChannelRun
  status: Status
  /** 맡은 Bot의 이름. 업무 절차로 도는 일에는 없다. */
  who?: string
  /** 이 일이 도는 세션. 눌러서 대화를 연다. */
  session?: SessionRef
}

export type RoomLine = {
  message: ChannelMessage
  /** 내가 쓴 말. */
  mine: boolean
  author?: Member
  /** 스레드에서만 볼 수 있는 답글 수. 스레드로 가는 단추를 둘 줄에만 있다. */
  replies?: number
  /** Who replied, in first-reply order; null is me. Only set when there are replies. */
  repliers?: (string | null)[]
  /** Time of the last reply. */
  repliedAt?: number
  runs: RunLine[]
  /** Bot의 답이 나온 세션. */
  session?: SessionRef
}

const repliesOf = (all: ChannelMessage[]): Pick<RoomLine, 'replies' | 'repliers' | 'repliedAt'> => ({
  replies: all.length,
  ...(all.length ? { repliers: [...new Set(all.map((m) => m.author))], repliedAt: all.at(-1)!.at } : {}),
})

/** Splits out the names called with @name. Longer names match first. */
export function splitCalls(text: string, names: string[]): { text: string; call: boolean }[] {
  const known = names
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)
    .map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  if (!known.length) return [{ text, call: false }]
  return text
    .split(new RegExp(`(@(?:${known.join('|')}))`))
    .map((part, i) => ({ text: part, call: i % 2 === 1 }))
    .filter((p) => p.text)
}

const RUN_STATUS: Record<ChannelRun['state'], Status> = {
  queued: 'idle',
  running: 'work',
  waiting: 'need',
  done: 'done',
  failed: 'need',
  unknown: 'unknown',
}

/**
 * 채널이나 스레드 하나의 말. 채널에서는 스레드의 첫 말만, 스레드에서는 그 안의 말을 모두 보인다.
 * answers면 첫 말에 바로 온 답도 이어 보인다(DM. 컴퓨터의 화면과 같다).
 */
export function roomLines(
  s: ChannelSnapshot,
  roomId: string,
  thread: string | undefined,
  members: Member[],
  answers = false,
): RoomLine[] {
  const here = s.messages.filter((m) => m.roomId === roomId)
  const runOf = new Map(s.runs.map((r) => [r.id, r]))
  const isAnswer = (m: ChannelMessage) => !!m.runId && runOf.get(m.runId)?.origin === m.threadId
  const shown = thread
    ? here.filter((m) => m.threadId === thread)
    : here
        .filter((m) => m.id === m.threadId)
        .flatMap((root) => [
          root,
          ...(answers ? here.filter((m) => m.threadId === root.id && m !== root && isAnswer(m)) : []),
        ])
  const sessionOf = (run: ChannelRun | undefined): SessionRef | undefined => {
    if (!run?.sessionId) return undefined
    const bound = s.sessions.find((x) => x.roomId === roomId && x.sessionId === run.sessionId)
    const hostId = bound?.hostId ?? run.ref?.hostId
    return hostId ? { hostId, sessionId: run.sessionId } : undefined
  }
  return shown.map((message, i) => {
    const author = members.find((m) => m.id === message.author)
    const wrote = messageSession(s, message)
    const session = wrote
      ? { hostId: wrote.hostId, sessionId: wrote.sessionId }
      : sessionOf(message.runId ? runOf.get(message.runId) : undefined)
    const runs = s.runs
      // 끝난 일은 답글로 보인다. 업무 절차는 끝난 뒤에도 남긴다.
      .filter((r) => r.messageId === message.id && (r.state !== 'done' || r.flow))
      .map((run): RunLine => {
        const who = run.flow || run.routing ? undefined : members.find((m) => m.id === run.memberId)?.name
        const at = sessionOf(run)
        return { run, status: RUN_STATUS[run.state], ...(who ? { who } : {}), ...(at ? { session: at } : {}) }
      })
    return {
      message,
      mine: message.author === null,
      ...(author ? { author } : {}),
      // 한 스레드에서 이어 보인 말 가운데 마지막 줄에만 단추를 둔다.
      ...(thread || shown[i + 1]?.threadId === message.threadId
        ? {}
        : repliesOf(here.filter((m) => m.threadId === message.threadId && !shown.includes(m)))),
      runs,
      ...(session ? { session } : {}),
    }
  })
}

/** 서버가 같은 말을 두 번 받지 않게 붙이는 id. */
export function newId(): string {
  const native = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto?.randomUUID
  if (native) return native.call((globalThis as { crypto?: unknown }).crypto)
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16)
    return (c === 'x' ? r : (r & 3) | 8).toString(16)
  })
}

/** 팀을 따로 저장하지 않던 채널은 참여자가 속한 팀을 보여 준다. */
export function roomTargets(room: Room, teams: Team[], members: Member[]) {
  const joined = new Set(room.participants.map((p) => p.memberId))
  return callTargets({
    teams: channelTeams(room, teams),
    members: members.filter((m) => joined.has(m.id)),
  }).filter((target) => target.name !== 'all')
}

/** 저장하기 전에 사라진 팀과 Bot은 선택에서 뺀다. */
export function roomInput(
  name: string,
  selectedTeams: string[],
  selectedBots: string[],
  teams: Team[],
  members: Member[],
): RoomInput {
  const teamIds = selectedTeams.filter((id) => teams.some((team) => team.id === id && team.memberIds.length))
  const botIds = selectedBots.filter((id) => members.some((member) => member.id === id))
  return { name: name.trim(), teamIds, botIds, ...channelRoster(teamIds, botIds, teams, members) }
}

export function originalRecipient(room: Room, root: ChannelMessage | undefined, members: Member[]): string | undefined {
  if (root?.targets.length !== 1) return undefined
  const recipient = defaultRecipient(
    room.leadId,
    root,
    room.participants.map((p) => p.memberId),
  )
  return recipient === root.targets[0] ? members.find((m) => m.id === recipient)?.name : undefined
}
