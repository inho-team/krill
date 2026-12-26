// 지식 서비스: 폴더, 읽기, 색인, 묻기를 하나로 잇는다. 폴더 위치를 바꾸면 넷을 새로 연다.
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

/** 앱이 넘기는 것. 없으면 지식 기능을 켜지 않는다. */
export type KnowledgeFiles = {
  /** 처음 쓰는 지식 폴더의 위치. 주제를 만들 때 생긴다. */
  dir: string
  /** 묶은 읽기 파일과 색인 스레드 파일. */
  reader: string
  indexWorker: string
  spawnReader: ReaderSpawn
  /** 아래는 시험용이다. */
  execArgv?: string[]
  ai?: AiRun
  fetch?: IntakeOptions['fetch']
}

export type KnowledgeOptions = KnowledgeFiles & {
  store: Store
  /** 앱 데이터 폴더. 색인을 둔다. */
  dataDir: string
  ai: AiRun
  /** `/api/v1/files`로 올린 파일을 꺼낸다. 없으면 던진다. */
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

/** 바뀌면 'knowledge' 이벤트로 알림 메시지를 낸다. */
export class KnowledgeService extends EventEmitter {
  private opened: Opened | undefined
  private opening: Promise<unknown> = Promise.resolve()
  private closed = false
  private revision = 0
  private readonly links = new Map<string, { sourceId: string; expiresAt: number }>()

  constructor(private readonly opts: KnowledgeOptions) {
    super()
    // 화면마다 하나씩 듣는다.
    this.setMaxListeners(0)
  }

  /** 폴더를 연다. 서버 시작을 붙잡지 않도록 기다리지 않아도 된다. 실패하면 요청할 때 알린다. */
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

  /** 화면이 붙을 때 보내는 지금 상태. */
  message(): KnowledgeServerMessage {
    return { v: 1, type: 'knowledge.changed', revision: this.revision, topics: this.counts() }
  }

  /** 폴더의 위치를 바꾼다. 있던 자료는 옮기지 않는다. */
  async move(dir: string): Promise<void> {
    const next = resolve(dir)
    const found = isAbsolute(dir) && (await stat(next).catch(() => undefined))
    if (!found || !found.isDirectory()) throw new KnowledgeError('bad_request', '있는 폴더의 전체 경로가 아니다.')
    await this.queue(() => this.open(next))
    await this.now()
    if (this.opened?.folder.root !== next) throw new KnowledgeError('bad_request', '이 폴더를 읽지 못했다.')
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

  /** 새 판만. 답이 가리키는 앞 판은 `source`로 찾는다. */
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
    // 올린 파일은 한 번 꺼내면 사라진다. 넣을 수 있는지 먼저 본다.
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
    if (!source.original) throw new KnowledgeError('not_found', '받은 파일이 없다.')
    const now = Date.now()
    for (const [token, l] of this.links) if (l.expiresAt <= now) this.links.delete(token)
    const token = randomBytes(24).toString('hex')
    const expiresAt = now + LINK_MS
    this.links.set(token, { sourceId: id, expiresAt })
    return { url: `/knowledge-file/${token}`, expiresAt }
  }

  /** 주소의 원본 파일. 만료됐거나 지웠으면 던진다. */
  async linked(token: string): Promise<{ name: string; bytes: Buffer }> {
    const link = this.links.get(token)
    if (!link || link.expiresAt <= Date.now()) throw new KnowledgeError('not_found', '주소가 만료됐다.')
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
    // 방금 지운 자료가 색인에 아직 남아 있을 수 있다.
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

  /** 폴더를 다시 읽고 색인을 처음부터 만든다. 밖에서 고친 파일은 이때 반영된다. */
  async reindex(): Promise<void> {
    const { folder, index } = await this.now()
    await folder.load()
    this.changed()
    await index.rebuild()
  }

  /** 뜻밖의 오류. 경로나 자료의 글이 섞일 수 있어 종류만 남긴다. */
  failed(e: unknown): void {
    const { name, code } = e as NodeJS.ErrnoException
    this.opts.log(`knowledge: 요청을 처리하지 못했다(${code ?? name})`)
  }

  private available(): boolean {
    return existsSync(this.opts.reader) && existsSync(this.opts.indexWorker)
  }

  private needParts(): void {
    if (!this.available())
      throw new KnowledgeError('knowledge_unavailable', '자료를 읽고 찾는 부분이 이 앱에 들어 있지 않다.')
  }

  /** 다른 주제의 자료면 없는 것으로 답한다. */
  private sourceIn({ folder }: Opened, topicId: string, id: string): KnowledgeSource {
    const source = folder.source(id)
    if (source.topicId !== topicId) throw new KnowledgeError('not_found', '없는 자료다.')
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
    if (!kind) throw new KnowledgeError('bad_request', 'PDF, CSV, TXT, 마크다운 파일만 넣을 수 있다.')
    return { kind, title: name, original: { bytes, ext: ext.slice(1) } }
  }

  private uploaded(id: string): { name: string; bytes: Buffer } {
    try {
      return this.opts.takeFile(id)
    } catch {
      throw new KnowledgeError('bad_request', '올린 파일이 만료됐다. 다시 올린다.')
    }
  }

  private dir(): string {
    return this.opts.store.getSetting(DIR_KEY, this.opts.dir)
  }

  /** 열기와 바꾸기를 차례로 한다. 실패는 기록하고, 열린 것이 없으면 요청이 알린다. */
  private queue(work: () => Promise<void>): Promise<void> {
    const run = this.opening.then(work).catch((e: unknown) => {
      const { name, code } = e as NodeJS.ErrnoException
      this.opts.log(`knowledge: 폴더를 열지 못했다(${code ?? name})`)
    })
    this.opening = run
    return run
  }

  private async now(): Promise<Opened> {
    await this.opening
    if (!this.opened) throw new KnowledgeError('knowledge_unavailable', '지식 폴더를 열지 못했다. 위치를 확인한다.')
    return this.opened
  }

  private async open(dir: string): Promise<void> {
    if (this.closed) return
    const { store, log, reader, spawnReader, indexWorker, execArgv, ai, fetch, dataDir } = this.opts
    const folder = new KnowledgeFolder(dir)
    // 새 폴더를 읽을 수 있을 때만 앞의 것을 닫는다. 색인 파일은 한 번에 하나만 연다.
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

  /** 자료가 바뀌었다. 색인은 뒤에서 맞춘다. 묻기는 폴더의 지금 값으로 거르므로 기다리지 않아도 된다. */
  private refresh(o: Opened): void {
    this.changed()
    // 한 번도 쓰지 않았으면 색인 스레드를 띄우지 않는다.
    if (!o.folder.sources().length && !existsSync(join(this.opts.dataDir, 'knowledge.db'))) return
    void o.index.sync().catch((e: Error) => {
      if (this.opened === o) this.opts.log(`knowledge: 색인을 맞추지 못했다(${e.name})`)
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
