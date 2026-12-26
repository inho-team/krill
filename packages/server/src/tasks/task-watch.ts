import { randomUUID } from 'node:crypto'
import { OrcaRpcError, SendRefused } from '@pitter/orca-client'
import type { CliTask, CliTaskState } from '@pitter/protocol'
import type { AgentStatusWatcher } from '../agents/agent-status.js'
import { ChatHalt, type Lists } from './chat-halt.js'
import { LookupError } from '../shared/errors.js'
import type { Halt, TaskWatchPort } from './cli-tasks.js'
import type { HostsService } from '../hosts/hosts-service.js'
import type { OrcaDeps } from '../orca/orca-deps.js'
import { isOver, taskView, type TaskStore } from './task-store.js'
import { type SavedTask } from '../storage/records.js'
import { ANSWER_MAX, newsText, tailOf, verdictOf } from './task-text.js'

const EVERY_MS = 5_000
/** Resting this long without a mark counts as stopped. */
const QUIET_MS = 30_000
const RESEND_MS = 30_000
const RESEND_MAX_MS = 10 * 60_000
/** How long to watch a chat that vanished from the list before deciding it was closed. */
const GONE_MS = 10_000
/** Reasons why it is still unknown whether orca accepted the sent text. Asks again a little later. */
const NOT_YET = new Set(['admission_unknown', 'host_stopped', 'unread'])
/** The command splits its wait into several calls. For this long, news arriving between them is not sent to the chat. */
const GAP_MS = 5_000
const TURN_MS = 5_000
const READ_LIMIT = 30

/** Observations that are not saved. After a restart, counting begins again. */
type Seen = {
  now: CliTask['now']
  /** When it began resting, and the state value at that time. */
  idle?: { at: number; stamp: number; read: boolean; settled: boolean }
  /** When it vanished from the list. done: treated as closed, and everything needed has been done. */
  missed?: { at: number; done: boolean } | undefined
  resendAt: number
  /** How many times the current news was refused. */
  refused: number
  /** Until this time the command may come back and ask again. */
  gapUntil: number
}

/** Decides how handed-out work turned out and tells the chat that handed it out, once each. */
export class TaskWatch implements TaskWatchPort {
  private readonly seen = new Map<string, Seen>()
  private readonly waiters = new Map<string, Set<() => void>>()
  /** Work being stopped. Keeps the stopped turn from being announced as a failure. */
  private readonly halting = new Set<string>()
  private readonly now: () => number
  private readonly chats: ChatHalt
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
      deps: Pick<OrcaDeps, 'agentPlaces' | 'agentLoad' | 'readAgent' | 'waitForAgent' | 'sendToAgent'>
      now?: () => number
      sleep?: (ms: number) => Promise<void>
      log: (line: string) => void
    },
  ) {
    this.now = opts.now ?? Date.now
    this.chats = new ChatHalt({ ...opts, note: (id, e) => this.note(id, e) })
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

  /** Returns at once if there is something to tell; otherwise waits up to timeoutMs. A wait whose connection dropped counts as not having received the news. */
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
   * Stops the chat that took the work and stores it as halted. If it is already resting, sends no stop and settles that turn first.
   * A stopped chat appears as resting, drops out of the list, or keeps its state while only the turn ends (conformance test).
   */
  async halt(id: string, cancel: () => Promise<void>, timeoutMs: number): Promise<Halt> {
    const was = this.get(id)
    const first = await this.chats.look(was)
    if (first === 'unknown') throw new LookupError(502, 'Not stopped, because the device could not be asked.')
    let sent = false
    if (first !== 'missing' && first.status === 'idle') {
      // Do not overwrite the result of a turn that just finished with halted.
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
    const { requestId, sendId } = was.round
    const turn = await this.chats.untilRest(was, timeoutMs, was.round.sent ? (sendId ?? requestId) : undefined)
    if (!turn) return { outcome: 'unconfirmed', queued: false }
    const t = this.get(id)
    // If there was a follow-up or the result was decided while waiting, do not overwrite it.
    if (t.state !== 'working' || t.round.requestId !== requestId) return { outcome: 'settled', queued: false }
    const news = t.news?.how === 'held' ? { ...t.news, how: 'taken' as const } : t.news
    this.opts.tasks.update(id, { state: 'halted', news })
    this.seen.delete(id)
    for (const wake of this.waiters.get(id) ?? []) wake()
    return { outcome: sent ? 'halted' : 'idle', queued: turn === 'queued' }
  }

  /** Looks once over unfinished work and undelivered news. */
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

  /** Looks without overlapping. If called while running, runs once more after it finishes. */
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
    if (!t) throw new LookupError(404, `No such task: ${id}`)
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
    const look = await this.chats.look({ hostId, sessionId }, lists)
    const t = this.get(id)
    if (isOver(t.state)) return
    const s = this.of(id)
    if (look === 'unknown') {
      // It may have worked again while unseen, so start counting the rest time anew.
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

  /** A resting chat. Decided by the last answer of this turn. */
  private async rested(t: SavedTask, s: Seen, stamp: number): Promise<void> {
    if (s.idle?.stamp !== stamp) s.idle = { at: this.now(), stamp, read: false, settled: false }
    const idle = s.idle
    const quiet = this.now() - idle.at >= QUIET_MS
    if (idle.settled || (idle.read && !quiet)) return
    const conn = this.opts.hosts.connection(t.hostId)
    const { requestId, sendId, sent } = t.round
    const turn = await this.opts.deps.waitForAgent(conn, { requestId: sendId ?? requestId, timeoutMs: TURN_MS })
    // The turn for the sent text has not come yet. The answer visible now belongs to the earlier turn.
    if (turn.status === 'timed_out') return
    // While sending, orca has no record yet. If the record disappeared after sending, decide by the current answer.
    if (turn.status === 'unproven' && (!sent || NOT_YET.has(turn.reason))) return
    const end = await this.tail(t)
    idle.read = true
    if (end.key === t.told) {
      idle.settled = true
      return
    }
    // A failure of the sent text is used only when that turn is first decided. Later turns are the user continuing.
    const broke =
      !t.round.judged && (turn.status === 'refused' || (turn.status === 'done' && turn.outcome !== 'success'))
    const state: CliTaskState | undefined =
      end.verdict ?? (broke || end.error !== null ? 'failed' : quiet ? 'stopped' : undefined)
    if (!state) return
    if (await this.settle(t, state, end.answer ?? end.error, end.key)) idle.settled = true
  }

  /** A chat missing from a complete list. It may be missing only briefly, so look again after a while and ask orca directly too. */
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
    // It may have finished and closed while unseen.
    const end = await this.tail(t).catch(() => undefined)
    if (end?.verdict && end.key !== t.told) await this.settle(t, end.verdict, end.answer, end.key)
    // Closing is not new news for a turn whose question or stop was already announced.
    else if (t.state === 'working') await this.settle(t, 'closed', null, t.told)
    s.missed.done = true
  }

  private async tail(t: SavedTask) {
    const conn = this.opts.hosts.connection(t.hostId)
    const { entries } = await this.opts.deps.readAgent(conn, { id: t.sessionId, limit: READ_LIMIT })
    const end = tailOf(entries)
    return { ...end, verdict: end.answer === null ? undefined : verdictOf(end.answer) }
  }

  /** Saves the state and the news together. Dropped if there was a follow-up or it was abandoned meanwhile. */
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

  /** Sends undelivered news to the chat that handed out the work. A closed chat is not opened; it waits. */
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
    const look = await this.chats.look({ hostId, sessionId }, lists)
    const news = ready()?.news
    if (!news || look === 'missing' || look === 'unknown') return
    try {
      const conn = this.opts.hosts.connection(hostId)
      await this.opts.deps.sendToAgent(conn, { id: sessionId, text: news.text, requestId: news.requestId })
    } catch (e) {
      const s = this.of(id)
      const t = this.opts.tasks.get(id)
      if (e instanceof SendRefused && t?.news?.requestId === news.requestId) {
        // orca repeats the same refusal for a refused request ID. It certainly did not arrive, so send with a new ID.
        this.opts.tasks.update(id, { news: { ...t.news, requestId: randomUUID() } })
        s.resendAt = this.now() + Math.min(RESEND_MS * 2 ** s.refused++, RESEND_MAX_MS)
      }
      // If it is unknown whether it arrived, send with the same request ID. It will not arrive twice.
      else s.resendAt = this.now() + RESEND_MS
      return this.note(id, e)
    }
    const t = this.opts.tasks.get(id)
    if (t?.news?.requestId === news.requestId) this.opts.tasks.update(id, { news: { ...t.news, how: 'sent' } })
  }

  /** Raw text that may contain the body or addresses is not kept. */
  private note(id: string, e: unknown): void {
    const code = e instanceof OrcaRpcError ? ` ${e.method} ${e.code}` : ''
    this.opts.log(
      `could not check handed-out work: ${id.slice(0, 11)}: ${e instanceof Error ? e.constructor.name : typeof e}${code}`,
    )
  }
}
