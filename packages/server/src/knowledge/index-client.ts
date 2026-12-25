// 색인 작업 스레드를 부르는 쪽. 스레드가 죽으면 한 번 다시 띄우고, 또 죽으면 실패를 알린다.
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
  /** 묶은 작업 스레드 파일(index-worker.mjs). 없으면 찾을 수 없다. */
  worker: string | undefined
  /** knowledge.db의 자리. 앱 데이터 폴더에 둔다. */
  file: string
  log: (line: string) => void
  /** Node 실행 인자(시험용). */
  execArgv?: string[]
}

class WorkerDied extends Error {}
type Waiting = { resolve: (value: unknown) => void; reject: (e: Error) => void }

/** 원본 파일의 종류가 표시의 종류를 정한다. 웹에서 받은 PDF에도 쪽이 있다. */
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

  /** 폴더의 지금 목록에 맞춘다. 자료나 보내도 되는지가 바뀔 때마다 부른다. 하나씩 넣어 그사이에도 찾을 수 있다. */
  sync(): Promise<void> {
    const run = this.syncing.then(() => this.retry(() => this.syncNow()))
    this.syncing = run.catch(() => {})
    return run
  }

  /** 색인을 지우고 폴더에서 다시 만든다. */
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

  /** 화면 검색. AI에 보내지 않는 자료도 나온다. */
  search(text: string, topicId?: string, limit = 50): Promise<Hit[]> {
    return this.retry(() => this.call('search', { text, limit, ...(topicId === undefined ? {} : { topicId }) }))
  }

  /** AI에 보낼 조각. 색인이 아직 옛 상태일 수 있어, 지금 보내도 되는 자료인지 폴더에서 다시 본다. */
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
      // 기다리는 동안 지웠거나 새 판이 생겼으면 다음 sync가 맞춘다.
      const source = list().find((s) => s.id === id)
      if (!source) continue
      try {
        await this.call('put', entry(source))
      } catch (e) {
        if (e instanceof WorkerDied) throw e
        this.opts.log(`knowledge: 자료 하나를 색인하지 못했다(${id})`)
      }
    }
  }

  private async retry<T>(work: () => Promise<T>): Promise<T> {
    for (let again = false; ; again = true) {
      try {
        return await work()
      } catch (e) {
        if (!(e instanceof WorkerDied)) throw e
        if (this.closed || again) throw new KnowledgeError('knowledge_unavailable', '검색이 멈췄다. 다시 색인해 본다.')
        this.opts.log('knowledge: 색인 스레드를 다시 띄운다')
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
      throw new KnowledgeError('knowledge_unavailable', '자료를 찾는 부분이 이 앱에 들어 있지 않다.')
    const worker = new Worker(script, { workerData: { file }, ...(execArgv ? { execArgv } : {}) })
    worker.on('message', ({ id, value, error }: IndexReply) => {
      const waiting = this.waiting.get(id)
      this.waiting.delete(id)
      // 기다리는 답이 없으면 색인 때문에 앱이 꺼지지 못하는 일이 없게 한다.
      if (!this.waiting.size) worker.unref()
      if (error === undefined) waiting?.resolve(value)
      else waiting?.reject(new Error(error))
    })
    worker.on('error', (e) => this.opts.log(`knowledge: 색인 스레드가 멈췄다(${(e as Error).name})`))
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
