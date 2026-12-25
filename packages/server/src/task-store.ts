import type { CliTask, CliTaskState } from '@pitter/protocol'
import type { Store } from './store.js'

/** 저장하는 맡긴 일. */
export type SavedTask = {
  id: string
  title: string
  agent: string
  model?: string
  effort?: string
  /** 처음 맡긴 본문. 다시 맡길 때 쓴다. 이 칸이 생기기 전의 작업에는 없다. */
  body?: string
  /** task close로 맡은 채팅을 닫았다. */
  chatClosed?: boolean
  /** 다시 맡긴 앞뒤 작업. */
  retryOf?: string
  retriedBy?: string
  state: CliTaskState
  /** 맡긴 쪽. sessionId는 목록에 나오는 첫 ID. chat이면 소식을 채팅으로 보낼 수 있다. */
  owner: { hostId: string | undefined; sessionId: string | null; chat: boolean }
  hostId: string
  worktreeId: string | null
  sessionId: string
  /** 새 워크트리. 다시 부를 때 같은 값으로 묻는다. */
  fresh?: {
    repoId: string
    name: string
    baseBranch: string
    left: number | null
    setupSkipped: boolean
    baseChanged: boolean
  }
  /** 마지막으로 맡긴 글. sendId: orca에 쓴 요청 ID(거부되어 새로 정했을 때만 requestId와 다르다). 다시 보낼 때 같은 글이 되게 저장한다. judged: 이 글의 차례를 이미 정했다. digest: 이어서 맡긴 본문의 해시. */
  round: { requestId: string; sendId?: string; text: string; sent: boolean; judged?: boolean; digest?: string }
  /** 같은 요청인지 가리는 입력의 해시. */
  input: string
  /** 이미 알린 차례. */
  told: string | null
  /** 마지막 소식. held: 아직 전하지 못했다, sent: 채팅으로 보냈다, taken: 기다리던 명령이 받았다. */
  news: {
    requestId: string
    state: CliTaskState
    text: string
    answer: string | null
    cut: boolean
    how: 'held' | 'sent' | 'taken'
  } | null
  createdAt: number
  updatedAt: number
}

const OVER = new Set<CliTaskState>(['done', 'not_done', 'dropped', 'halted', 'retried'])
/** 더 살피지 않고, 동시에 맡기는 수에서 빠지는 상태. */
export const isOver = (s: CliTaskState) => OVER.has(s)
/** 맡은 쪽이 지금 일하고 있을 수 있는 상태. */
export const isRunning = (s: CliTaskState) => s === 'starting' || s === 'working'

const OVER_MAX = 200

/** 맡긴 일의 기록. 끝난 일은 최근 것만 남긴다. */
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

  /** 지금 값에 덧쓴다. 기다리는 사이에 바뀐 다른 값을 되돌리지 않는다. */
  update(id: string, patch: Partial<SavedTask>): SavedTask {
    const t = this.tasks.get(id)
    if (!t) throw new Error(`맡긴 일이 없다: ${id}`)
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
