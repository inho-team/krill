// The knowledge folder. All originals are here, and with this folder alone the topics and source list can be read back as they were.
//
//   <knowledge folder>/<topic name>/topic.json
//   <knowledge folder>/<topic name>/sources/<source ID>/{source.json, original.*, text.md}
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

/** The folder name is the topic's name, and the folder holding a source is that source's topic. They are not written again in the files. */
const SavedTopic = KnowledgeTopic.omit({ name: true })
const SavedSource = KnowledgeSource.omit({ topicId: true })

const ADDING = '.adding-'
const REMOVING = '.removing-'

/** A new source to add. A web page is added with just its address, and its content is filled in with `finish` after it is fetched. */
export type NewSource = {
  topicId: string
  title: string
} & ({ kind: 'web'; url: string } | { kind: Exclude<KnowledgeSourceKind, 'web'>; original: Original })

/** The file as received. ext is the extension without a dot, such as `pdf`. */
export type Original = { bytes: Uint8Array; ext: string }

/** Result of adding a source. With duplicate, nothing new is made and the existing source is returned. */
export type Added = { source: KnowledgeSource; duplicate: boolean }

export const defaultKnowledgeDir = () => join(homedir(), 'Pitter Knowledge')

const sha256 = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex')
/** The default disks on macOS and Windows do not distinguish case. */
const sameName = (a: string, b: string) => fold(a) === fold(b)
const fold = (name: string) => name.normalize('NFC').toLowerCase()
const cutTitle = (title: string) =>
  title
    .replace(/[\s\p{Cc}]+/gu, ' ')
    .trim()
    .slice(0, 200) || 'Untitled'

export class KnowledgeFolder {
  /** Folder names stay exactly as the user made them. They may be NFD, so they may differ from the displayed name. */
  private topicMap = new Map<string, { topic: KnowledgeTopic; dir: string }>()
  private sourceMap = new Map<string, KnowledgeSource>()
  /** Folders that could not be read and were left out of the list (paths within the knowledge folder). They are not deleted. */
  broken: string[] = []
  private tail: Promise<unknown> = Promise.resolve()

  constructor(
    readonly root: string,
    private readonly now: () => number = Date.now,
    private readonly newId: () => string = () => randomBytes(8).toString('hex'),
  ) {}

  /** Reads the folder to build the list anew and clears unfinished items. Does not create the folder if it is missing. */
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
        // A folder without topic.json was put there by the user for something else.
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

  /** All of them, including earlier versions. */
  sources(topicId?: string): KnowledgeSource[] {
    return [...this.sourceMap.values()]
      .filter((s) => topicId === undefined || s.topicId === topicId)
      .sort((a, b) => a.addedAt - b.addedAt || a.id.localeCompare(b.id))
  }

  /** Only the latest versions. Searching and asking use only these. */
  current(topicId?: string): KnowledgeSource[] {
    const old = new Set([...this.sourceMap.values()].map((s) => s.replaces))
    return this.sources(topicId).filter((s) => !old.has(s.id))
  }

  topic(id: string): KnowledgeTopic {
    return this.topicEntry(id).topic
  }

  source(id: string): KnowledgeSource {
    const source = this.sourceMap.get(id)
    if (!source) throw new KnowledgeError('not_found', 'No such source.')
    return source
  }

  /** Whether both the source and the topic may be sent to AI. */
  sendable(source: KnowledgeSource): boolean {
    return source.ai && this.topic(source.topicId).ai
  }

  createTopic({ name, kind }: KnowledgeTopicCreate): Promise<KnowledgeTopic> {
    return this.alone(async () => {
      // The format was already checked on values from the screen, but names that leave the folder are blocked here too.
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

  /** Deletes a topic and its sources. Files the user put in that folder separately are kept. Returns the deleted sources. */
  removeTopic(id: string): Promise<KnowledgeSource[]> {
    return this.alone(async () => {
      const { dir } = this.topicEntry(id)
      const gone = this.sources(id)
      // Delete topic.json first, so quitting partway does not leave a half-visible topic.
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
        // The same address that failed before is fetched again in place. If it is being read, it is not fetched twice.
        const unread = current.find((s) => s.url === input.url && s.status !== 'ready')
        if (unread?.status === 'reading') return { source: unread, duplicate: true }
        if (unread) return { source: await this.save({ ...pick(unread), status: 'reading' }), duplicate: false }
        // If the earlier version was set not to be sent to AI, the new version is not sent either.
        const ai = current.find((s) => s.url === input.url)?.ai ?? true
        const source = { ...base, ai, id: this.newId(), kind: input.kind, url: input.url, status: 'reading' as const }
        return { source: await this.create(source), duplicate: false }
      }
      const { bytes, ext } = input.original
      if (bytes.byteLength > KNOWLEDGE_FILE_MAX)
        throw new KnowledgeError('bad_request', 'The file is too large. Files up to 50 MB can be added.')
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
   * Adds the extracted text so it can be read. For a web page, the original and title are added now too, and the hash of the body tells duplicates and new versions apart.
   * If the body is unchanged, deletes the source just added and returns the existing one.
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

  /** With several versions, all get the same value. Text of an earlier version can also be included in a follow-up question. */
  setAi(id: string, ai: boolean): Promise<KnowledgeSource> {
    return this.alone(async () => {
      for (const s of this.versions(id)) await this.save({ ...s, ai })
      return this.source(id)
    })
  }

  /** Deletes a source with all its versions. Returns the deleted sources. */
  remove(id: string): Promise<KnowledgeSource[]> {
    return this.alone(async () => {
      const gone = this.versions(id)
      await this.drop(gone)
      return gone
    })
  }

  /** The extracted text. Positions in the original are positions in this text. */
  async text(id: string): Promise<string> {
    const source = this.source(id)
    if (source.status !== 'ready') throw new KnowledgeError('conflict', 'This source has not been read yet.')
    return (await readPlain(this.textPath(source))).toString('utf8').normalize('NFC')
  }

  textPath(source: KnowledgeSource): string {
    return join(this.sourceDir(source), 'text.md')
  }

  async original(id: string): Promise<Buffer> {
    const source = this.source(id)
    if (!source.original) throw new KnowledgeError('not_found', 'There is no received file.')
    return readPlain(join(this.sourceDir(source), source.original))
  }

  /** Finds all versions of the same address. */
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
    if (!(await isFolder(sources))) throw new KnowledgeError('conflict', 'sources of the topic is not a folder.')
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

  /** Renames first, then deletes. If it quits partway, deletes the rest at the next start. */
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
    if (!entry) throw new KnowledgeError('not_found', 'No such topic.')
    return entry
  }

  private sourceDir(source: KnowledgeSource): string {
    return join(this.topicEntry(source.topicId).dir, 'sources', source.id)
  }

  /** Names that differ only in case count as the same name. */
  private async freeName(name: string, own?: string): Promise<void> {
    const ownDir = own && this.topicEntry(own).dir
    const taken = (await entries(this.root)).some((e) => sameName(e.name, name) && join(this.root, e.name) !== ownDir)
    if (taken) throw new KnowledgeError('conflict', `A folder with the same name already exists: ${name}`)
  }

  /** undefined: not a topic, null: a topic that cannot be read. */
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
        if (source.id !== entry.name || into.has(source.id))
          throw new Error('The folder name and the source ID differ.')
        into.set(source.id, source)
      } catch {
        broken.push(join(name, 'sources', entry.name))
      }
    }
  }

  /** Changes to the folder run one at a time. */
  private alone<T>(work: () => Promise<T>): Promise<T> {
    const run = this.tail.then(work)
    this.tail = run.catch(() => {})
    return run
  }
}

/** Clears the earlier reason when reading again. */
function pick(source: KnowledgeSource): KnowledgeSource {
  const next = { ...source }
  delete next.reason
  return next
}

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`
const parse = (bytes: Buffer) => JSON.parse(bytes.toString('utf8')) as Record<string, unknown>
