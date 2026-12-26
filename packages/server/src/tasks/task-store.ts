import type { CliTask, CliTaskState } from '@pitter/protocol'
import type { Store } from '../storage/store.js'
import { type SavedTask } from '../storage/records.js'

const OVER = new Set<CliTaskState>(['done', 'not_done', 'dropped', 'halted', 'retried'])
/** States that are no longer watched and do not count toward the number handed out at once. */
export const isOver = (s: CliTaskState) => OVER.has(s)
/** States in which the agent that took the work may be working now. */
export const isRunning = (s: CliTaskState) => s === 'starting' || s === 'working'

const OVER_MAX = 200

/** Records of handed-out work. Of finished work, only recent items are kept. */
export class TaskStore {
  private readonly tasks = new Map<string, SavedTask>()

  constructor(
    private readonly store: Pick<Store, 'tasks' | 'transaction'>,
    private readonly now: () => number = Date.now,
  ) {
    for (const t of store.tasks.list()) this.tasks.set(t.id, t)
    const over = this.all().filter((t) => isOver(t.state))
    const expired = over.sort((a, b) => b.updatedAt - a.updatedAt).slice(OVER_MAX)
    if (expired.length)
      this.store.transaction(() => {
        for (const t of expired) this.remove(t.id)
      })
  }

  all(): SavedTask[] {
    return [...this.tasks.values()]
  }

  get(id: string): SavedTask | undefined {
    return this.tasks.get(id)
  }

  save(t: SavedTask): void {
    this.store.tasks.save(t.id, t, t.createdAt)
    this.tasks.set(t.id, t)
  }

  /** Writes over the current value. Does not undo other values that changed while waiting. */
  update(id: string, patch: Partial<SavedTask>): SavedTask {
    const t = this.tasks.get(id)
    if (!t) throw new Error(`No such task: ${id}`)
    const next = { ...t, ...patch, updatedAt: this.now() }
    this.save(next)
    return next
  }

  remove(id: string): void {
    this.store.tasks.delete(id)
    this.tasks.delete(id)
  }
}

export const taskView = (t: SavedTask, host: string, now: CliTask['now']): CliTask => ({
  id: t.id,
  title: t.title,
  agent: t.agent,
  state: t.state,
  now,
  hostId: t.hostId,
  host,
  worktreeId: t.worktreeId,
  made: t.fresh !== undefined,
  sessionId: t.sessionId,
  ...(t.effort ? { effort: t.effort } : {}),
  ...(t.chatClosed ? { chatClosed: true } : {}),
  ...(t.retryOf ? { retryOf: t.retryOf } : {}),
  ...(t.retriedBy ? { retriedBy: t.retriedBy } : {}),
  createdAt: t.createdAt,
  updatedAt: t.updatedAt,
  news: t.news && {
    state: t.news.state,
    answer: t.news.answer,
    cut: t.news.cut,
    held: t.news.how === 'held',
  },
})
