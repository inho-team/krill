import { randomUUID } from 'node:crypto'
import { OrcaRpcError, SendRefused, type OpenAgent } from '@pitter/orca-client'
import type { AgentSummary, CliTask, CliTaskState } from '@pitter/protocol'
import type { AgentStatusWatcher } from '../agents/agent-status.js'
import { LookupError } from '../shared/errors.js'
import type { Halt, TaskWatchPort } from './cli-tasks.js'
import type { HostsService } from '../hosts/hosts-service.js'
import type { OrcaDeps } from '../orca/orca-deps.js'
import { isOver, taskView, type TaskStore } from './task-store.js'
import { type SavedTask } from '../storage/records.js'
import { ANSWER_MAX, newsText, tailOf, verdictOf } from './task-text.js'

const EVERY_MS = 5_000
/** 표시 없이 이만큼 쉬면 멈춘 것으로 본다. */
const QUIET_MS = 30_000
const RESEND_MS = 30_000
const RESEND_MAX_MS = 10 * 60_000
/** 목록에서 사라진 채팅을 닫혔다고 정하기까지 지켜보는 시간. */
const GONE_MS = 10_000
/** 보낸 글을 orca가 접수했는지 아직 모르는 이유. 잠시 뒤 다시 묻는다. */
const NOT_YET = new Set(['admission_unknown', 'host_stopped', 'unread'])
/** 명령은 기다림을 나눠 묻는다. 그 사이에 온 소식을 채팅으로 보내지 않는 시간. */
const GAP_MS = 5_000
const TURN_MS = 5_000
const READ_LIMIT = 30
/** 정지를 보낸 뒤 멈춘 것을 다시 묻는 간격. */
const HALT_EVERY_MS = 1000

/** 채팅 하나의 지금 모습. missing: 온전한 목록에 없다. unknown: 물어보지 못했다. */
type Look = { status: 'working' | 'attention' | 'idle'; updatedAt: number } | 'missing' | 'unknown'

/** 저장하지 않는 관찰. 다시 켜면 처음부터 센다. */
type Seen = {
  now: CliTask['now']
  /** 쉬기 시작한 때와 그때의 상태 값. */
  idle?: { at: number; stamp: number; read: boolean; settled: boolean }
  /** 목록에서 사라진 때. done: 닫힌 것으로 보고 할 일을 마쳤다. */
  missed?: { at: number; done: boolean } | undefined
  resendAt: number
  /** 지금 소식이 거부된 횟수. */
  refused: number
  /** 이때까지는 명령이 이어서 물을 수 있다. */
  gapUntil: number
}

type Lists = Map<string, Promise<{ agents: OpenAgent[]; truncated: boolean } | undefined>>

/** 맡긴 일이 어떻게 됐는지 정하고, 맡긴 채팅에 한 번씩 알린다. */
export class TaskWatch implements TaskWatchPort {
  private readonly seen = new Map<string, Seen>()
  private readonly waiters = new Map<string, Set<() => void>>()
  /** 멈추는 중인 일. 멈춘 차례를 실패로 정해 알리지 않게 한다. */
  private readonly halting = new Set<string>()
  private readonly now: () => number
  private timer: ReturnType<typeof setInterval> | undefined
  private running: Promise<void> | undefined
  private again = false
  private stopped = false

  constructor(
    private readonly opts: {
      tasks: TaskStore
      hosts: Pick<HostsService, 'summaries' | 'openAgents' | 'connection'>
      watcher: Pick<AgentStatusWatcher, 'find' | 'ready'> & {
        on(event: 'agents', cb: () => void): unknown
        off(event: 'agents', cb: () => void): unknown
      }
      deps: Pick<OrcaDeps, 'agentPlaces' | 'readAgent' | 'waitForAgent' | 'sendToAgent'>
      now?: () => number
      sleep?: (ms: number) => Promise<void>
      log: (line: string) => void
    },
  ) {
    this.now = opts.now ?? Date.now
  }

  start(): void {
    this.opts.watcher.on('agents', this.kick)
    this.timer = setInterval(this.kick, EVERY_MS)
    this.timer.unref?.()
  }

  stop(): void {
    this.stopped = true
    this.opts.watcher.off('agents', this.kick)
    clearInterval(this.timer)
    for (const wake of [...this.waiters.values()].flatMap((s) => [...s])) wake()
  }

  check(_id: string): void {
    this.kick()
  }

  view(t: SavedTask): CliTask {
    const host = this.opts.hosts.summaries().find((h) => h.id === t.hostId)
    const now = isOver(t.state) ? 'ok' : host?.state !== 'connected' ? 'unknown' : (this.seen.get(t.id)?.now ?? 'ok')
    return taskView(t, host?.name ?? t.hostId, now)
  }

  /** 알릴 것이 있으면 바로, 없으면 timeoutMs까지 기다린다. 연결이 끊긴 대기는 소식을 받지 않은 것으로 둔다. */
  async wait(id: string, timeoutMs: number, signal?: AbortSignal): Promise<{ task: CliTask; timedOut: boolean }> {
    const waiting = () => {
      const { state } = this.get(id)
      return state === 'working' || state === 'starting'
    }
    if (waiting()) {
      let wake = () => {}
      const woken = new Promise<void>((resolve) => (wake = resolve))
      const all = this.waiters.get(id) ?? new Set()
      this.waiters.set(id, all.add(wake))
      const timer = setTimeout(wake, timeoutMs)
      signal?.addEventListener('abort', wake)
      if (signal?.aborted || this.stopped) wake()
      this.kick()
      await woken
      clearTimeout(timer)
      signal?.removeEventListener('abort', wake)
      all.delete(wake)
      if (!all.size) this.waiters.delete(id)
    }
    const t = this.get(id)
    if (waiting()) {
      if (!signal?.aborted) this.of(id).gapUntil = this.now() + GAP_MS
      return { task: this.view(t), timedOut: true }
    }
    const taken =
      t.news?.how === 'held' && !signal?.aborted ? this.opts.tasks.update(id, { news: { ...t.news, how: 'taken' } }) : t
    return { task: this.view(taken), timedOut: false }
  }

  /**
   * 맡은 채팅을 멈추고 멈춤으로 저장한다. 이미 쉬고 있으면 정지를 보내지 않고 그 차례부터 정한다.
   * 멈춘 채팅은 쉬는 것으로 보이거나, 목록에서 빠지거나, 상태가 남은 채 차례만 끝난다(적합성 시험).
   */
  async halt(id: string, cancel: () => Promise<void>, timeoutMs: number): Promise<Halt> {
    const was = this.get(id)
    const { hostId, sessionId } = was
    const first = await this.look(hostId, sessionId, new Map())
    if (first === 'unknown') throw new LookupError(502, '기기에 물어보지 못해 멈추지 않았다.')
    let sent = false
    if (first !== 'missing' && first.status === 'idle') {
      // 방금 끝낸 차례의 결과를 멈춤으로 덮지 않는다.
      await this.judge(id, new Map())
      if (this.get(id).state !== 'working') return { outcome: 'settled', queued: false }
    }
    this.halting.add(id)
    try {
      if (first !== 'missing' && first.status !== 'idle') {
        await cancel()
        sent = true
      }
      return await this.confirm(was, sent, timeoutMs)
    } finally {
      this.halting.delete(id)
    }
  }

  private async confirm(was: SavedTask, sent: boolean, timeoutMs: number): Promise<Halt> {
    const { id } = was
    const until = this.now() + timeoutMs
    const sleep = this.opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
    for (;;) {
      const turn = await this.rests(was)
      if (turn) {
        const t = this.get(id)
        // 기다리는 사이에 이어서 맡겼거나 결과가 정해졌으면 덮지 않는다.
        if (t.state !== 'working' || t.round.requestId !== was.round.requestId)
          return { outcome: 'settled', queued: false }
        const news = t.news?.how === 'held' ? { ...t.news, how: 'taken' as const } : t.news
        this.opts.tasks.update(id, { state: 'halted', news })
        this.seen.delete(id)
        for (const wake of this.waiters.get(id) ?? []) wake()
        return { outcome: sent ? 'halted' : 'idle', queued: turn === 'queued' }
      }
      if (this.now() >= until) return { outcome: 'unconfirmed', queued: false }
      await sleep(HALT_EVERY_MS)
    }
  }

  /** 멈췄는가. queued: 멈췄고 마지막으로 보낸 글이 대기로 남았다. */
  private async rests(t: SavedTask): Promise<'yes' | 'queued' | undefined> {
    const conn = this.opts.hosts.connection(t.hostId)
    const { requestId, sendId, sent } = t.round
    const turn = sent
      ? await this.opts.deps.waitForAgent(conn, { requestId: sendId ?? requestId, timeoutMs: HALT_EVERY_MS })
      : undefined
    if (turn?.status === 'done') return 'yes'
    const look = await this.look(t.hostId, t.sessionId, new Map())
    if (look === 'unknown') return undefined
    const still =
      look === 'missing' ? (await this.opts.deps.agentPlaces(conn, t.sessionId)) === 0 : look.status === 'idle'
    if (!still) return undefined
    return turn?.status === 'timed_out' && turn.stage === 'queued' ? 'queued' : 'yes'
  }

  /** 끝나지 않은 일과 전하지 못한 소식을 한 번 살핀다. */
  async sweep(): Promise<void> {
    const lists: Lists = new Map()
    await Promise.all(
      this.opts.tasks
        .all()
        .filter((t) => t.state !== 'starting' && t.state !== 'dropped' && !this.halting.has(t.id))
        .filter((t) => !isOver(t.state) || t.news?.how === 'held')
        .map(async (t) => {
          try {
            if (!isOver(t.state)) await this.judge(t.id, lists)
            await this.deliver(t.id, lists)
          } catch (e) {
            this.note(t.id, e)
          }
        }),
    )
  }

  /** 겹치지 않게 살핀다. 도는 중에 부르면 끝난 뒤 한 번 더 돈다. */
  private readonly kick = (): void => {
    if (this.stopped) return
    if (this.running) {
      this.again = true
      return
    }
    this.running = this.sweep().finally(() => {
      this.running = undefined
      if (!this.again) return
      this.again = false
      this.kick()
    })
  }

  private get(id: string): SavedTask {
    const t = this.opts.tasks.get(id)
    if (!t) throw new LookupError(404, `맡긴 일이 없다: ${id}`)
    return t
  }

  private of(id: string): Seen {
    const known = this.seen.get(id)
    if (known) return known
    const made: Seen = { now: 'ok', resendAt: 0, refused: 0, gapUntil: 0 }
    this.seen.set(id, made)
    return made
  }

  private async judge(id: string, lists: Lists): Promise<void> {
    const { hostId, sessionId } = this.get(id)
    const look = await this.look(hostId, sessionId, lists)
    const t = this.get(id)
    if (isOver(t.state)) return
    const s = this.of(id)
    if (look === 'unknown') {
      // 못 본 사이에 다시 일했을 수 있으므로 쉰 시간을 새로 센다.
      s.now = 'unknown'
      s.idle = undefined
      s.missed = undefined
      return
    }
    if (look === 'missing') return await this.gone(t, s)
    s.missed = undefined
    s.now = look.status === 'attention' ? 'attention' : 'ok'
    if (look.status !== 'idle') {
      s.idle = undefined
      if (t.state !== 'working' || t.told !== null) this.opts.tasks.update(id, { state: 'working', told: null })
      return
    }
    if (t.state === 'closed') this.opts.tasks.update(id, { state: 'working' })
    await this.rested(this.get(id), s, look.updatedAt)
  }

  /** 쉬고 있는 채팅. 이번 차례의 마지막 답으로 정한다. */
  private async rested(t: SavedTask, s: Seen, stamp: number): Promise<void> {
    if (s.idle?.stamp !== stamp) s.idle = { at: this.now(), stamp, read: false, settled: false }
    const idle = s.idle
    const quiet = this.now() - idle.at >= QUIET_MS
    if (idle.settled || (idle.read && !quiet)) return
    const conn = this.opts.hosts.connection(t.hostId)
    const { requestId, sendId, sent } = t.round
    const turn = await this.opts.deps.waitForAgent(conn, { requestId: sendId ?? requestId, timeoutMs: TURN_MS })
    // 보낸 글의 차례가 아직 오지 않았다. 지금 보이는 답은 앞 차례의 것이다.
    if (turn.status === 'timed_out') return
    // 보내는 중이면 orca에 기록이 아직 없다. 보낸 뒤에 기록이 사라졌으면 지금 답으로 정한다.
    if (turn.status === 'unproven' && (!sent || NOT_YET.has(turn.reason))) return
    const end = await this.tail(t)
    idle.read = true
    if (end.key === t.told) {
      idle.settled = true
      return
    }
    // 보낸 글의 실패는 그 차례를 처음 정할 때만 쓴다. 그 뒤의 차례는 사용자가 이어 간 것이다.
    const broke =
      !t.round.judged && (turn.status === 'refused' || (turn.status === 'done' && turn.outcome !== 'success'))
    const state: CliTaskState | undefined =
      end.verdict ?? (broke || end.error !== null ? 'failed' : quiet ? 'stopped' : undefined)
    if (!state) return
    if (await this.settle(t, state, end.answer ?? end.error, end.key)) idle.settled = true
  }

  /** 온전한 목록에 없는 채팅. 잠깐 빠졌을 수 있으므로 시간을 두고 다시 보고, orca에 직접도 묻는다. */
  private async gone(t: SavedTask, s: Seen): Promise<void> {
    s.now = 'ok'
    s.idle = undefined
    if (t.state === 'closed' || s.missed?.done) return
    s.missed ??= { at: this.now(), done: false }
    if (this.now() - s.missed.at < GONE_MS) return
    const conn = this.opts.hosts.connection(t.hostId)
    const places = await this.opts.deps.agentPlaces(conn, t.sessionId).catch((e: unknown) => {
      this.note(t.id, e)
      return undefined
    })
    if (places !== 0) {
      s.now = 'unknown'
      return
    }
    // 보지 못한 사이에 끝내고 닫혔을 수 있다.
    const end = await this.tail(t).catch(() => undefined)
    if (end?.verdict && end.key !== t.told) await this.settle(t, end.verdict, end.answer, end.key)
    // 질문이나 멈춤을 이미 알린 차례는 닫혀도 새 소식이 아니다.
    else if (t.state === 'working') await this.settle(t, 'closed', null, t.told)
    s.missed.done = true
  }

  private async tail(t: SavedTask) {
    const conn = this.opts.hosts.connection(t.hostId)
    const { entries } = await this.opts.deps.readAgent(conn, { id: t.sessionId, limit: READ_LIMIT })
    const end = tailOf(entries)
    return { ...end, verdict: end.answer === null ? undefined : verdictOf(end.answer) }
  }

  /** 상태와 소식을 함께 저장한다. 그사이 이어서 맡겼거나 그만뒀으면 버린다. */
  private async settle(
    was: SavedTask,
    state: CliTaskState,
    answer: string | null,
    told: string | null,
  ): Promise<boolean> {
    const t = this.get(was.id)
    if (isOver(t.state) || t.round.requestId !== was.round.requestId || this.halting.has(t.id)) return false
    const { text, cut } = newsText({
      id: t.id,
      title: t.title,
      state,
      host: this.view(t).host,
      worktreeId: t.worktreeId ?? '',
      sessionId: t.sessionId,
      answer,
    })
    this.opts.tasks.update(t.id, {
      state,
      told,
      round: { ...t.round, judged: true },
      news: { requestId: randomUUID(), state, text, answer: answer?.slice(0, ANSWER_MAX) ?? null, cut, how: 'held' },
    })
    Object.assign(this.of(t.id), { resendAt: 0, refused: 0 })
    for (const wake of this.waiters.get(t.id) ?? []) wake()
    return true
  }

  /** 전하지 못한 소식을 맡긴 채팅에 보낸다. 닫힌 채팅은 열지 않고 기다린다. */
  private async deliver(id: string, lists: Lists): Promise<void> {
    const ready = () => {
      const t = this.opts.tasks.get(id)
      const s = this.of(id)
      if (t?.news?.how !== 'held' || t.state === 'dropped' || !t.owner.chat) return undefined
      if (this.waiters.has(id) || this.now() < s.gapUntil || this.now() < s.resendAt) return undefined
      return t
    }
    const { hostId, sessionId } = ready()?.owner ?? {}
    if (!hostId || !sessionId) return
    const look = await this.look(hostId, sessionId, lists)
    const news = ready()?.news
    if (!news || look === 'missing' || look === 'unknown') return
    try {
      const conn = this.opts.hosts.connection(hostId)
      await this.opts.deps.sendToAgent(conn, { id: sessionId, text: news.text, requestId: news.requestId })
    } catch (e) {
      const s = this.of(id)
      const t = this.opts.tasks.get(id)
      if (e instanceof SendRefused && t?.news?.requestId === news.requestId) {
        // orca는 거부한 요청 ID에 같은 거부를 되풀이한다. 도착하지 않은 것이 확실하므로 새 ID로 보낸다.
        this.opts.tasks.update(id, { news: { ...t.news, requestId: randomUUID() } })
        s.resendAt = this.now() + Math.min(RESEND_MS * 2 ** s.refused++, RESEND_MAX_MS)
      }
      // 도착했는지 모르면 같은 요청 ID로 보낸다. 두 번 도착하지 않는다.
      else s.resendAt = this.now() + RESEND_MS
      return this.note(id, e)
    }
    const t = this.opts.tasks.get(id)
    if (t?.news?.requestId === news.requestId) this.opts.tasks.update(id, { news: { ...t.news, how: 'sent' } })
  }

  private async look(hostId: string, sessionId: string, lists: Lists): Promise<Look> {
    const { hosts, watcher } = this.opts
    if (hosts.summaries().find((h) => h.id === hostId)?.state !== 'connected') return 'unknown'
    const live: AgentSummary | undefined = watcher.find(hostId, sessionId)
    if (live && live.status !== 'unknown') return { status: live.status, updatedAt: live.updatedAt }
    if (!lists.has(hostId))
      lists.set(
        hostId,
        hosts.openAgents(hostId).catch((e: unknown) => {
          this.note(hostId, e)
          return undefined
        }),
      )
    const list = await lists.get(hostId)
    const found = list?.agents.find((a) => a.sessionId === sessionId)
    if (found) return { status: found.status, updatedAt: found.updatedAt }
    return !list || list.truncated || !watcher.ready(hostId) ? 'unknown' : 'missing'
  }

  /** 본문과 주소가 섞일 수 있는 원문은 남기지 않는다. */
  private note(id: string, e: unknown): void {
    const code = e instanceof OrcaRpcError ? ` ${e.method} ${e.code}` : ''
    this.opts.log(`맡긴 일 확인 실패: ${id.slice(0, 11)}: ${e instanceof Error ? e.constructor.name : typeof e}${code}`)
  }
}
