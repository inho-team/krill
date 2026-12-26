// The side that calls the indexing worker thread. If the thread dies it is restarted once; if it dies again, the failure is reported.
import { existsSync } from 'node:fs'
import { Worker } from 'node:worker_threads'
import type { KnowledgeSource } from '@pitter/protocol'
import { KnowledgeError } from './errors.js'
import type { KnowledgeFolder } from './folder.js'
import type { Hit } from './index-db.js'
import type { IndexCalls, IndexEntry, IndexReply } from './index-worker.js'
import type { MarkKind } from './marks.js'

export type IndexOptions = {
  folder: KnowledgeFolder
  /** Bundled worker thread file (index-worker.mjs). Without it, searching is not possible. */
  worker: string | undefined
  /** Where knowledge.db is. Kept in the app data folder. */
  file: string
  log: (line: string) => void
  /** Node execution arguments (for tests). */
  execArgv?: string[]
}

class WorkerDied extends Error {}
type Waiting = { resolve: (value: unknown) => void; reject: (e: Error) => void }

/** The kind of the original file decides the kind of mark. A PDF from the web has pages too. */
export function marksOf(source: KnowledgeSource): MarkKind | undefined {
  if (source.original === 'original.pdf') return 'page'
  return source.kind === 'csv' ? 'row' : undefined
}

export class KnowledgeIndex {
  private worker: Worker | undefined
  private waiting = new Map<number, Waiting>()
  private nextId = 1
  private closed = false
  private syncing: Promise<void> = Promise.resolve()

  constructor(private readonly opts: IndexOptions) {}

  /** Matches the folder's current list. Called whenever sources change, or whether they may be sent. Adds one at a time, so searching works meanwhile. */
  sync(): Promise<void> {
    const run = this.syncing.then(() => this.retry(() => this.syncNow()))
    this.syncing = run.catch(() => {})
    return run
  }

  /** Deletes the index and builds it again from the folder. */
  rebuild(): Promise<void> {
    const run = this.syncing.then(() =>
      this.retry(async () => {
        await this.call('reset', undefined)
        await this.syncNow()
      }),
    )
    this.syncing = run.catch(() => {})
    return run
  }

  /** Search from the screen. Sources not sent to AI appear too. */
  search(text: string, topicId?: string, limit = 50): Promise<Hit[]> {
    return this.retry(() => this.call('search', { text, limit, ...(topicId === undefined ? {} : { topicId }) }))
  }

  /** Excerpts to send to AI. The index may still be in an old state, so checks the folder again for whether each source may be sent now. */
  async forAi(question: string, topicId: string, limit: number): Promise<Hit[]> {
    const { folder } = this.opts
    const hits = await this.retry(() => this.call('forAi', { question, topicId, limit }))
    const allowed = new Set(
      folder
        .current(topicId)
        .filter((s) => folder.sendable(s))
        .map((s) => s.id),
    )
    return hits.filter((h) => allowed.has(h.sourceId))
  }

  async close(): Promise<void> {
    this.closed = true
    await this.worker?.terminate()
  }

  private async syncNow(): Promise<void> {
    const { folder } = this.opts
    const entry = (s: KnowledgeSource): IndexEntry => {
      const marks = marksOf(s)
      return { id: s.id, topicId: s.topicId, ai: s.ai, path: folder.textPath(s), ...(marks ? { marks } : {}) }
    }
    const list = () => folder.current().filter((s) => s.status === 'ready')
    const topics = folder.topics().map(({ id, ai }) => ({ id, ai }))
    const stale = await this.call('sync', { topics, sources: list().map(entry) })
    for (const id of stale) {
      // If it was deleted or got a new version while waiting, the next sync fixes it.
      const source = list().find((s) => s.id === id)
      if (!source) continue
      try {
        await this.call('put', entry(source))
      } catch (e) {
        if (e instanceof WorkerDied) throw e
        this.opts.log(`knowledge: could not index one source (${id})`)
      }
    }
  }

  private async retry<T>(work: () => Promise<T>): Promise<T> {
    for (let again = false; ; again = true) {
      try {
        return await work()
      } catch (e) {
        if (!(e instanceof WorkerDied)) throw e
        if (this.closed || again)
          throw new KnowledgeError('knowledge_unavailable', 'Search stopped. Try indexing again.')
        this.opts.log('knowledge: restarting the index thread')
      }
    }
  }

  private call<K extends keyof IndexCalls>(call: K, input: IndexCalls[K]['in']): Promise<IndexCalls[K]['out']> {
    return new Promise((resolve, reject) => {
      const worker = this.start()
      const id = this.nextId++
      this.waiting.set(id, { resolve: resolve as (value: unknown) => void, reject })
      worker.ref()
      worker.postMessage({ id, call, input })
    })
  }

  private start(): Worker {
    if (this.worker) return this.worker
    const { worker: script, file, execArgv } = this.opts
    if (this.closed) throw new WorkerDied()
    if (!script || !existsSync(script))
      throw new KnowledgeError('knowledge_unavailable', 'This app does not include the part that searches sources.')
    const worker = new Worker(script, { workerData: { file }, ...(execArgv ? { execArgv } : {}) })
    worker.on('message', ({ id, value, error }: IndexReply) => {
      const waiting = this.waiting.get(id)
      this.waiting.delete(id)
      // With no answer pending, do not let the index keep the app from quitting.
      if (!this.waiting.size) worker.unref()
      if (error === undefined) waiting?.resolve(value)
      else waiting?.reject(new Error(error))
    })
    worker.on('error', (e) => this.opts.log(`knowledge: the index thread stopped (${(e as Error).name})`))
    worker.once('exit', () => {
      if (this.worker !== worker) return
      this.worker = undefined
      const waiting = [...this.waiting.values()]
      this.waiting.clear()
      for (const w of waiting) w.reject(new WorkerDied())
    })
    this.worker = worker
    return worker
  }
}
