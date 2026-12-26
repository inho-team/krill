// Knowledge service: joins the folder, reading, indexing and asking. When the folder location changes, all four are opened anew.
import { randomBytes } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { existsSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { extname, isAbsolute, join, resolve } from 'node:path'
import {
  KNOWLEDGE_TEXT_MAX,
  type KnowledgeAnswer,
  type KnowledgeAsk,
  type KnowledgeHit,
  type KnowledgeLink,
  type KnowledgeSearch,
  type KnowledgeServerMessage,
  type KnowledgeSnapshot,
  type KnowledgeSource,
  type KnowledgeSourceAdd,
  type KnowledgeSourceAdded,
  type KnowledgeText,
  type KnowledgeTopic,
  type KnowledgeTopicCreate,
  type KnowledgeTopicPatch,
} from '@pitter/protocol'
import type { Store } from '../storage/store.js'
import { KnowledgeAsker, type AiRun } from './ask.js'
import { KnowledgeError } from './errors.js'
import { KnowledgeFolder, type NewSource } from './folder.js'
import { KnowledgeIndex } from './index-client.js'
import { KnowledgeIntake, type IntakeOptions } from './intake.js'
import { SourceReader, type ReaderSpawn } from './reader-process.js'

/** What the app passes in. Without it, the knowledge feature stays off. */
export type KnowledgeFiles = {
  /** Location of the knowledge folder on first use. Created when a topic is made. */
  dir: string
  /** Bundled reader file and index thread file. */
  reader: string
  indexWorker: string
  spawnReader: ReaderSpawn
  /** The following are for tests. */
  execArgv?: string[]
  ai?: AiRun
  fetch?: IntakeOptions['fetch']
}

export type KnowledgeOptions = KnowledgeFiles & {
  store: Store
  /** App data folder. Holds the index. */
  dataDir: string
  ai: AiRun
  /** Takes out a file uploaded to `/api/v1/files`. Throws if missing. */
  takeFile: (id: string) => { name: string; bytes: Buffer }
  log: (line: string) => void
}

type Opened = { folder: KnowledgeFolder; index: KnowledgeIndex; intake: KnowledgeIntake; asker: KnowledgeAsker }

const DIR_KEY = 'knowledgeDir'
const LINK_MS = 5 * 60_000
const FILE_KINDS: Record<string, 'text' | 'csv' | 'pdf'> = {
  '.pdf': 'pdf',
  '.csv': 'csv',
  '.txt': 'text',
  '.md': 'text',
  '.markdown': 'text',
}

/** On change, emits a notification message as a 'knowledge' event. */
export class KnowledgeService extends EventEmitter {
  private opened: Opened | undefined
  private opening: Promise<unknown> = Promise.resolve()
  private closed = false
  private revision = 0
  private readonly links = new Map<string, { sourceId: string; expiresAt: number }>()

  constructor(private readonly opts: KnowledgeOptions) {
    super()
    // Each screen adds one listener.
    this.setMaxListeners(0)
  }

  /** Opens the folder. It need not be awaited, so it does not hold up server startup. A failure is reported on request. */
  start(): Promise<void> {
    return this.queue(() => this.open(this.dir()))
  }

  async close(): Promise<void> {
    this.closed = true
    await this.opening
    await this.shut()
  }

  async snapshot(): Promise<KnowledgeSnapshot> {
    const { folder } = await this.now()
    const counts = new Map(this.counts().map((c) => [c.id, c]))
    return {
      available: this.available(),
      revision: this.revision,
      topics: folder.topics().map((t) => ({ ...t, ...counts.get(t.id)! })),
      broken: folder.broken.length,
      dir: folder.root,
    }
  }

  /** The current state, sent when a screen attaches. */
  message(): KnowledgeServerMessage {
    return { v: 1, type: 'knowledge.changed', revision: this.revision, topics: this.counts() }
  }

  /** Changes the folder's location. Existing sources are not moved. */
  async move(dir: string): Promise<void> {
    const next = resolve(dir)
    const found = isAbsolute(dir) && (await stat(next).catch(() => undefined))
    if (!found || !found.isDirectory())
      throw new KnowledgeError('bad_request', 'That is not the full path of an existing folder.')
    await this.queue(() => this.open(next))
    await this.now()
    if (this.opened?.folder.root !== next) throw new KnowledgeError('bad_request', 'Could not read this folder.')
    this.opts.store.setSetting(DIR_KEY, next)
  }

  async createTopic(q: KnowledgeTopicCreate): Promise<KnowledgeTopic> {
    const topic = await (await this.now()).folder.createTopic(q)
    this.changed()
    return topic
  }

  async updateTopic(id: string, patch: KnowledgeTopicPatch): Promise<KnowledgeTopic> {
    const o = await this.now()
    const topic = await o.folder.updateTopic(id, patch)
    this.refresh(o)
    return topic
  }

  async removeTopic(id: string): Promise<void> {
    const o = await this.now()
    await o.folder.removeTopic(id)
    o.asker.forget(id)
    this.refresh(o)
  }

  /** Only the latest versions. An earlier version that an answer points to is found with `source`. */
  async sources(topicId: string): Promise<KnowledgeSource[]> {
    const { folder } = await this.now()
    folder.topic(topicId)
    return folder.current(topicId)
  }

  async source(topicId: string, id: string): Promise<KnowledgeSource> {
    return this.sourceIn(await this.now(), topicId, id)
  }

  async add(topicId: string, q: KnowledgeSourceAdd): Promise<KnowledgeSourceAdded> {
    const { folder, intake } = await this.now()
    // An uploaded file is gone once taken out. First check whether it can be added.
    folder.topic(topicId)
    this.needParts()
    const added = await intake.add({ topicId, ...this.input(q) })
    this.changed()
    return added
  }

  async setAi(topicId: string, id: string, ai: boolean): Promise<KnowledgeSource> {
    const o = await this.now()
    this.sourceIn(o, topicId, id)
    const source = await o.folder.setAi(id, ai)
    this.refresh(o)
    return source
  }

  async remove(topicId: string, id: string): Promise<void> {
    const o = await this.now()
    this.sourceIn(o, topicId, id)
    await o.folder.remove(id)
    this.refresh(o)
  }

  async text(topicId: string, id: string, start: number, end?: number): Promise<KnowledgeText> {
    const o = await this.now()
    this.sourceIn(o, topicId, id)
    const all = await o.folder.text(id)
    const from = Math.min(start, all.length)
    const to = Math.min(Math.max(from, end ?? all.length), from + KNOWLEDGE_TEXT_MAX, all.length)
    return { text: all.slice(from, to), start: from, end: to, total: all.length }
  }

  async link(topicId: string, id: string): Promise<KnowledgeLink> {
    const source = await this.source(topicId, id)
    if (!source.original) throw new KnowledgeError('not_found', 'There is no received file.')
    const now = Date.now()
    for (const [token, l] of this.links) if (l.expiresAt <= now) this.links.delete(token)
    const token = randomBytes(24).toString('hex')
    const expiresAt = now + LINK_MS
    this.links.set(token, { sourceId: id, expiresAt })
    return { url: `/knowledge-file/${token}`, expiresAt }
  }

  /** The original file at an address. Throws if it expired or was deleted. */
  async linked(token: string): Promise<{ name: string; bytes: Buffer }> {
    const link = this.links.get(token)
    if (!link || link.expiresAt <= Date.now()) throw new KnowledgeError('not_found', 'The address expired.')
    const { folder } = await this.now()
    const source = folder.source(link.sourceId)
    const ext = extname(source.original ?? '')
    const name = source.title.toLowerCase().endsWith(ext) ? source.title : source.title + ext
    return { name, bytes: await folder.original(source.id) }
  }

  async search({ text, topicId }: KnowledgeSearch): Promise<KnowledgeHit[]> {
    const { folder, index } = await this.now()
    if (topicId !== undefined) folder.topic(topicId)
    const topics = new Map(folder.current().map((s) => [s.id, s.topicId]))
    // A source just deleted may still be in the index.
    return (await index.search(text, topicId)).flatMap((h) => {
      const at = topics.get(h.sourceId)
      return at === undefined ? [] : [{ ...h, topicId: at }]
    })
  }

  async ask(q: KnowledgeAsk): Promise<KnowledgeAnswer> {
    const { asker } = await this.now()
    this.needParts()
    return asker.ask(q)
  }

  async answers(topicId: string): Promise<KnowledgeAnswer[]> {
    const { folder, asker } = await this.now()
    folder.topic(topicId)
    return asker.list(topicId)
  }

  async answer(id: string): Promise<KnowledgeAnswer> {
    return (await this.now()).asker.get(id)
  }

  async cancel(id: string): Promise<KnowledgeAnswer> {
    return (await this.now()).asker.cancel(id)
  }

  /** Reads the folder again and builds the index from scratch. Files edited outside are picked up at this time. */
  async reindex(): Promise<void> {
    const { folder, index } = await this.now()
    await folder.load()
    this.changed()
    await index.rebuild()
  }

  /** An unexpected error. Paths or source text may be mixed in, so only the kind is kept. */
  failed(e: unknown): void {
    const { name, code } = e as NodeJS.ErrnoException
    this.opts.log(`knowledge: could not process a request (${code ?? name})`)
  }

  private available(): boolean {
    return existsSync(this.opts.reader) && existsSync(this.opts.indexWorker)
  }

  private needParts(): void {
    if (!this.available())
      throw new KnowledgeError(
        'knowledge_unavailable',
        'This app does not include the part that reads and searches sources.',
      )
  }

  /** A source of another topic is answered as missing. */
  private sourceIn({ folder }: Opened, topicId: string, id: string): KnowledgeSource {
    const source = folder.source(id)
    if (source.topicId !== topicId) throw new KnowledgeError('not_found', 'No such source.')
    return source
  }

  private input(q: KnowledgeSourceAdd): DistributiveOmit<NewSource, 'topicId'> {
    if (q.kind === 'web') return { kind: 'web', title: q.url, url: q.url }
    if (q.kind === 'paste') {
      const title = q.title ?? q.text.trim().split('\n', 1)[0]!
      return { kind: 'text', title, original: { bytes: Buffer.from(q.text), ext: 'txt' } }
    }
    const { name, bytes } = this.uploaded(q.file)
    const ext = extname(name).toLowerCase()
    const kind = FILE_KINDS[ext]
    if (!kind) throw new KnowledgeError('bad_request', 'Only PDF, CSV, TXT and Markdown files can be added.')
    return { kind, title: name, original: { bytes, ext: ext.slice(1) } }
  }

  private uploaded(id: string): { name: string; bytes: Buffer } {
    try {
      return this.opts.takeFile(id)
    } catch {
      throw new KnowledgeError('bad_request', 'The uploaded file expired. Upload it again.')
    }
  }

  private dir(): string {
    return this.opts.store.getSetting(DIR_KEY, this.opts.dir)
  }

  /** Opens and changes in order. Failures are recorded, and if nothing is open, the request reports it. */
  private queue(work: () => Promise<void>): Promise<void> {
    const run = this.opening.then(work).catch((e: unknown) => {
      const { name, code } = e as NodeJS.ErrnoException
      this.opts.log(`knowledge: could not open the folder (${code ?? name})`)
    })
    this.opening = run
    return run
  }

  private async now(): Promise<Opened> {
    await this.opening
    if (!this.opened)
      throw new KnowledgeError('knowledge_unavailable', 'Could not open the knowledge folder. Check its location.')
    return this.opened
  }

  private async open(dir: string): Promise<void> {
    if (this.closed) return
    const { store, log, reader, spawnReader, indexWorker, execArgv, ai, fetch, dataDir } = this.opts
    const folder = new KnowledgeFolder(dir)
    // Close the previous one only when the new folder can be read. Only one index file is open at a time.
    await folder.load()
    await this.shut()
    const node = execArgv ? { execArgv } : {}
    const index = new KnowledgeIndex({ folder, worker: indexWorker, file: join(dataDir, 'knowledge.db'), log, ...node })
    const intake = new KnowledgeIntake({
      folder,
      reader: new SourceReader({ file: reader, spawn: spawnReader }),
      onRead: () => this.refresh(o),
      log,
      ...(fetch ? { fetch } : {}),
    })
    const asker = new KnowledgeAsker({ folder, index, store, run: ai, onChange: () => this.changed(), log })
    const o: Opened = { folder, index, intake, asker }
    this.opened = o
    intake.resume()
    this.refresh(o)
  }

  private async shut(): Promise<void> {
    const o = this.opened
    this.opened = undefined
    if (!o) return
    o.asker.close()
    o.intake.close()
    await o.index.close()
  }

  /** Sources changed. The index catches up in the background. Asking filters by the folder's current values, so there is no need to wait. */
  private refresh(o: Opened): void {
    this.changed()
    // If it was never used, do not start the index thread.
    if (!o.folder.sources().length && !existsSync(join(this.opts.dataDir, 'knowledge.db'))) return
    void o.index.sync().catch((e: Error) => {
      if (this.opened === o) this.opts.log(`knowledge: could not update the index (${e.name})`)
    })
  }

  private changed(): void {
    this.revision++
    this.emit('knowledge', this.message())
  }

  private counts(): KnowledgeServerMessage['topics'] {
    if (!this.opened) return []
    const { folder, asker } = this.opened
    return folder.topics().map(({ id }) => {
      const sources = folder.current(id)
      return {
        id,
        sources: sources.length,
        reading: sources.filter((s) => s.status === 'reading').length,
        running: asker.list(id).filter((a) => a.status === 'running').length,
      }
    })
  }
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never
