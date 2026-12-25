// 지식 폴더. 원본은 모두 여기에 있고, 이 폴더만 있으면 주제와 자료 목록을 그대로 다시 읽는다.
//
//   <지식 폴더>/<주제 이름>/topic.json
//   <지식 폴더>/<주제 이름>/sources/<자료 ID>/{source.json, original.*, text.md}
import { createHash, randomBytes } from 'node:crypto'
import { mkdir, rename, rm, rmdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  KNOWLEDGE_FILE_MAX,
  KnowledgeSource,
  knowledgeStartsWithAi,
  KnowledgeTopic,
  type KnowledgeReason,
  type KnowledgeSourceKind,
  type KnowledgeTopicCreate,
} from '@pitter/protocol'
import { KnowledgeError } from './errors.js'
import { entries, isFolder, readPlain, writeWhole } from './files.js'

/** 폴더 이름이 주제의 이름이고, 자료가 든 폴더가 그 자료의 주제다. 파일에는 다시 적지 않는다. */
const SavedTopic = KnowledgeTopic.omit({ name: true })
const SavedSource = KnowledgeSource.omit({ topicId: true })

const ADDING = '.adding-'
const REMOVING = '.removing-'

/** 새로 넣을 자료. 웹 글은 주소만으로 넣고 받은 뒤에 `finish`로 내용을 채운다. */
export type NewSource = {
  topicId: string
  title: string
} & ({ kind: 'web'; url: string } | { kind: Exclude<KnowledgeSourceKind, 'web'>; original: Original })

/** 받은 그대로의 파일. ext는 `pdf`처럼 점이 없는 확장자다. */
export type Original = { bytes: Uint8Array; ext: string }

/** 자료를 넣은 결과. duplicate면 새로 만들지 않고 있던 자료를 돌려준다. */
export type Added = { source: KnowledgeSource; duplicate: boolean }

export const defaultKnowledgeDir = () => join(homedir(), 'Pitter Knowledge')

const sha256 = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex')
/** 맥과 Windows의 기본 디스크는 대소문자를 구분하지 않는다. */
const sameName = (a: string, b: string) => fold(a) === fold(b)
const fold = (name: string) => name.normalize('NFC').toLowerCase()
const cutTitle = (title: string) =>
  title
    .replace(/[\s\p{Cc}]+/gu, ' ')
    .trim()
    .slice(0, 200) || '제목 없음'

export class KnowledgeFolder {
  /** 폴더 이름은 사용자가 만든 그대로 둔다. NFD일 수 있어 보이는 이름과 다를 수 있다. */
  private topicMap = new Map<string, { topic: KnowledgeTopic; dir: string }>()
  private sourceMap = new Map<string, KnowledgeSource>()
  /** 읽지 못해 목록에 넣지 않은 폴더(지식 폴더에서의 경로). 지우지 않는다. */
  broken: string[] = []
  private tail: Promise<unknown> = Promise.resolve()

  constructor(
    readonly root: string,
    private readonly now: () => number = Date.now,
    private readonly newId: () => string = () => randomBytes(8).toString('hex'),
  ) {}

  /** 폴더를 읽어 목록을 새로 만들고, 쓰다 만 것을 치운다. 폴더가 없으면 만들지 않는다. */
  load(): Promise<void> {
    return this.alone(async () => {
      const topics: typeof this.topicMap = new Map()
      const sources: typeof this.sourceMap = new Map()
      const broken: string[] = []
      for (const entry of await entries(this.root)) {
        if (!entry.isDirectory()) continue
        const dir = join(this.root, entry.name)
        if (entry.name.startsWith(ADDING)) await rm(dir, { recursive: true, force: true })
        if (entry.name.startsWith('.')) continue
        const topic = await this.readTopic(dir, entry.name)
        // topic.json이 없는 폴더는 사용자가 다른 일로 둔 것이다.
        if (topic === undefined) continue
        if (topic === null || topics.has(topic.id)) broken.push(entry.name)
        else {
          topics.set(topic.id, { topic, dir })
          await this.readSources(topic.id, dir, entry.name, sources, broken)
        }
      }
      this.topicMap = topics
      this.sourceMap = sources
      this.broken = broken
    })
  }

  topics(): KnowledgeTopic[] {
    return [...this.topicMap.values()]
      .map((t) => t.topic)
      .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
  }

  /** 앞 판까지 모두. */
  sources(topicId?: string): KnowledgeSource[] {
    return [...this.sourceMap.values()]
      .filter((s) => topicId === undefined || s.topicId === topicId)
      .sort((a, b) => a.addedAt - b.addedAt || a.id.localeCompare(b.id))
  }

  /** 새 판만. 검색과 묻기는 이것만 쓴다. */
  current(topicId?: string): KnowledgeSource[] {
    const old = new Set([...this.sourceMap.values()].map((s) => s.replaces))
    return this.sources(topicId).filter((s) => !old.has(s.id))
  }

  topic(id: string): KnowledgeTopic {
    return this.topicEntry(id).topic
  }

  source(id: string): KnowledgeSource {
    const source = this.sourceMap.get(id)
    if (!source) throw new KnowledgeError('not_found', '없는 자료다.')
    return source
  }

  /** 자료와 주제가 모두 AI에 보내도 되는가. */
  sendable(source: KnowledgeSource): boolean {
    return source.ai && this.topic(source.topicId).ai
  }

  createTopic({ name, kind }: KnowledgeTopicCreate): Promise<KnowledgeTopic> {
    return this.alone(async () => {
      // 형식은 화면에서 온 값에서 이미 보았지만, 폴더를 벗어나는 이름은 여기서도 막는다.
      const topic = KnowledgeTopic.parse({
        id: this.newId(),
        name,
        kind,
        ai: knowledgeStartsWithAi(kind),
        createdAt: this.now(),
      })
      await mkdir(this.root, { recursive: true, mode: 0o700 })
      await this.freeName(topic.name)
      const adding = join(this.root, ADDING + topic.id)
      const dir = join(this.root, topic.name)
      await mkdir(join(adding, 'sources'), { recursive: true, mode: 0o700 })
      await writeWhole(join(adding, 'topic.json'), json(SavedTopic.parse(topic)))
      await rename(adding, dir)
      this.topicMap.set(topic.id, { topic, dir })
      return topic
    })
  }

  updateTopic(id: string, change: { name?: string; ai?: boolean }): Promise<KnowledgeTopic> {
    return this.alone(async () => {
      const { topic, dir } = this.topicEntry(id)
      const next = KnowledgeTopic.parse({ ...topic, ...change })
      let nextDir = dir
      if (next.name !== topic.name) {
        await this.freeName(next.name, id)
        nextDir = join(this.root, next.name)
      }
      if (next.ai !== topic.ai) await writeWhole(join(dir, 'topic.json'), json(SavedTopic.parse(next)))
      if (nextDir !== dir) await rename(dir, nextDir)
      this.topicMap.set(id, { topic: next, dir: nextDir })
      return next
    })
  }

  /** 주제와 자료를 지운다. 사용자가 그 폴더에 따로 둔 파일은 남긴다. 지운 자료를 돌려준다. */
  removeTopic(id: string): Promise<KnowledgeSource[]> {
    return this.alone(async () => {
      const { dir } = this.topicEntry(id)
      const gone = this.sources(id)
      // topic.json을 먼저 지운다. 도중에 꺼져도 주제가 반만 남아 보이지 않는다.
      await rm(join(dir, 'topic.json'), { force: true })
      this.topicMap.delete(id)
      for (const s of gone) this.sourceMap.delete(s.id)
      await rm(join(dir, 'sources'), { recursive: true, force: true })
      await rm(join(dir, '.DS_Store'), { force: true })
      await rmdir(dir).catch((e: NodeJS.ErrnoException) => {
        if (e.code !== 'ENOTEMPTY' && e.code !== 'EEXIST') throw e
      })
      return gone
    })
  }

  add(input: NewSource): Promise<Added> {
    return this.alone(async () => {
      this.topicEntry(input.topicId)
      const current = this.current(input.topicId)
      const base = { topicId: input.topicId, title: cutTitle(input.title), addedAt: this.now(), ai: true }
      if (input.kind === 'web') {
        // 앞서 받지 못한 같은 주소는 그 자리에서 다시 받는다. 읽는 중이면 두 번 받지 않는다.
        const unread = current.find((s) => s.url === input.url && s.status !== 'ready')
        if (unread?.status === 'reading') return { source: unread, duplicate: true }
        if (unread) return { source: await this.save({ ...pick(unread), status: 'reading' }), duplicate: false }
        // 앞 판을 AI에 보내지 않게 했으면 새 판도 보내지 않는다.
        const ai = current.find((s) => s.url === input.url)?.ai ?? true
        const source = { ...base, ai, id: this.newId(), kind: input.kind, url: input.url, status: 'reading' as const }
        return { source: await this.create(source), duplicate: false }
      }
      const { bytes, ext } = input.original
      if (bytes.byteLength > KNOWLEDGE_FILE_MAX)
        throw new KnowledgeError('bad_request', '파일이 너무 크다. 50MB까지 넣을 수 있다.')
      const hash = sha256(bytes)
      const same = current.find((s) => s.hash === hash)
      if (same) return { source: same, duplicate: true }
      const source = {
        ...base,
        id: this.newId(),
        kind: input.kind,
        hash,
        original: `original.${ext}`,
        status: 'reading' as const,
      }
      return { source: await this.create(source, bytes), duplicate: false }
    })
  }

  /**
   * 꺼낸 글을 넣어 읽을 수 있게 한다. 웹 글은 이때 원본과 제목을 함께 넣고, 본문의 해시로 중복과 새 판을 가린다.
   * 본문이 그대로면 방금 넣은 자료를 지우고 있던 자료를 돌려준다.
   */
  finish(id: string, read: { text: string; title?: string; original?: Original }): Promise<Added> {
    return this.alone(async () => {
      const source = this.source(id)
      const text = read.text.normalize('NFC')
      const next: KnowledgeSource = { ...pick(source), status: 'ready' }
      if (read.title) next.title = cutTitle(read.title)
      if (source.kind === 'web') {
        next.hash = sha256(text)
        const others = this.current(source.topicId).filter((s) => s.id !== id && s.status === 'ready')
        const same = others.find((s) => s.hash === next.hash)
        if (same) {
          await this.drop([source])
          return { source: same, duplicate: true }
        }
        const before = others.find((s) => s.url === source.url)
        if (before) Object.assign(next, { replaces: before.id, ai: next.ai && before.ai })
      }
      const dir = this.sourceDir(source)
      if (read.original) {
        next.original = `original.${read.original.ext}`
        KnowledgeSource.parse(next)
        await writeWhole(join(dir, next.original), read.original.bytes)
      }
      await writeWhole(join(dir, 'text.md'), text)
      return { source: await this.save(next), duplicate: false }
    })
  }

  fail(id: string, reason: KnowledgeReason): Promise<KnowledgeSource> {
    return this.alone(() => this.save({ ...pick(this.source(id)), status: 'unreadable', reason }))
  }

  /** 판이 여럿이면 모두 같은 값으로 바꾼다. 앞 판의 글도 이어서 묻기에 실릴 수 있다. */
  setAi(id: string, ai: boolean): Promise<KnowledgeSource> {
    return this.alone(async () => {
      for (const s of this.versions(id)) await this.save({ ...s, ai })
      return this.source(id)
    })
  }

  /** 자료를 앞뒤 판까지 모두 지운다. 지운 자료를 돌려준다. */
  remove(id: string): Promise<KnowledgeSource[]> {
    return this.alone(async () => {
      const gone = this.versions(id)
      await this.drop(gone)
      return gone
    })
  }

  /** 꺼낸 글. 원문 자리는 이 글에서의 위치다. */
  async text(id: string): Promise<string> {
    const source = this.source(id)
    if (source.status !== 'ready') throw new KnowledgeError('conflict', '아직 읽지 못한 자료다.')
    return (await readPlain(this.textPath(source))).toString('utf8').normalize('NFC')
  }

  textPath(source: KnowledgeSource): string {
    return join(this.sourceDir(source), 'text.md')
  }

  async original(id: string): Promise<Buffer> {
    const source = this.source(id)
    if (!source.original) throw new KnowledgeError('not_found', '받은 파일이 없다.')
    return readPlain(join(this.sourceDir(source), source.original))
  }

  /** 같은 주소의 앞뒤 판을 모두 찾는다. */
  private versions(id: string): KnowledgeSource[] {
    const found = new Set([this.source(id)])
    for (const s of found)
      for (const other of this.sourceMap.values())
        if (other.replaces === s.id || s.replaces === other.id) found.add(other)
    return [...found]
  }

  private async create(source: KnowledgeSource, bytes?: Uint8Array): Promise<KnowledgeSource> {
    KnowledgeSource.parse(source)
    const sources = join(this.topicEntry(source.topicId).dir, 'sources')
    await mkdir(sources, { recursive: true, mode: 0o700 })
    if (!(await isFolder(sources))) throw new KnowledgeError('conflict', '주제의 sources가 폴더가 아니다.')
    const adding = join(sources, ADDING + source.id)
    await mkdir(adding, { mode: 0o700 })
    try {
      if (bytes) await writeWhole(join(adding, source.original!), bytes)
      await writeWhole(join(adding, 'source.json'), json(SavedSource.parse(source)))
      await rename(adding, join(sources, source.id))
    } catch (e) {
      await rm(adding, { recursive: true, force: true })
      throw e
    }
    this.sourceMap.set(source.id, source)
    return source
  }

  private async save(source: KnowledgeSource): Promise<KnowledgeSource> {
    await writeWhole(join(this.sourceDir(source), 'source.json'), json(SavedSource.parse(source)))
    this.sourceMap.set(source.id, source)
    return source
  }

  /** 이름을 먼저 바꾸고 지운다. 도중에 꺼지면 다음에 켤 때 마저 지운다. */
  private async drop(gone: KnowledgeSource[]): Promise<void> {
    const moved: string[] = []
    for (const s of gone) {
      const dir = this.sourceDir(s)
      const removing = join(dir, '..', REMOVING + s.id)
      await rename(dir, removing)
      this.sourceMap.delete(s.id)
      moved.push(removing)
    }
    for (const dir of moved) await rm(dir, { recursive: true, force: true })
  }

  private topicEntry(id: string) {
    const entry = this.topicMap.get(id)
    if (!entry) throw new KnowledgeError('not_found', '없는 주제다.')
    return entry
  }

  private sourceDir(source: KnowledgeSource): string {
    return join(this.topicEntry(source.topicId).dir, 'sources', source.id)
  }

  /** 대소문자만 다른 이름도 같은 이름으로 본다. */
  private async freeName(name: string, own?: string): Promise<void> {
    const ownDir = own && this.topicEntry(own).dir
    const taken = (await entries(this.root)).some((e) => sameName(e.name, name) && join(this.root, e.name) !== ownDir)
    if (taken) throw new KnowledgeError('conflict', `같은 이름의 폴더가 이미 있다: ${name}`)
  }

  /** undefined: 주제가 아니다, null: 주제인데 읽을 수 없다. */
  private async readTopic(dir: string, name: string): Promise<KnowledgeTopic | null | undefined> {
    if (!(await entries(dir)).some((e) => e.name === 'topic.json')) return undefined
    try {
      return KnowledgeTopic.parse({ ...parse(await readPlain(join(dir, 'topic.json'))), name })
    } catch {
      return null
    }
  }

  private async readSources(topicId: string, dir: string, name: string, into: typeof this.sourceMap, broken: string[]) {
    const sources = join(dir, 'sources')
    if (!(await isFolder(sources))) return
    for (const entry of await entries(sources)) {
      if (!entry.isDirectory()) continue
      const path = join(sources, entry.name)
      if (entry.name.startsWith(ADDING) || entry.name.startsWith(REMOVING))
        await rm(path, { recursive: true, force: true })
      if (entry.name.startsWith('.')) continue
      try {
        const source = KnowledgeSource.parse({ ...parse(await readPlain(join(path, 'source.json'))), topicId })
        if (source.id !== entry.name || into.has(source.id)) throw new Error('폴더 이름과 자료 ID가 다르다.')
        into.set(source.id, source)
      } catch {
        broken.push(join(name, 'sources', entry.name))
      }
    }
  }

  /** 폴더를 바꾸는 일은 한 번에 하나씩 한다. */
  private alone<T>(work: () => Promise<T>): Promise<T> {
    const run = this.tail.then(work)
    this.tail = run.catch(() => {})
    return run
  }
}

/** 다시 읽을 때 앞의 이유를 지운다. */
function pick(source: KnowledgeSource): KnowledgeSource {
  const next = { ...source }
  delete next.reason
  return next
}

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`
const parse = (bytes: Buffer) => JSON.parse(bytes.toString('utf8')) as Record<string, unknown>
