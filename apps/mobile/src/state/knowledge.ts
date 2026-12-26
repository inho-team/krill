import {
  KNOWLEDGE_FILE_MAX,
  type KnowledgeAnswer,
  type KnowledgeSentence,
  type KnowledgeSource,
  type KnowledgeSpot,
  type KnowledgeTopicView,
} from '@pitter/protocol'
import { RequestFailed } from '../connection/api'
import type { TextKey, Translate } from '../i18n/text'

const BY_CODE: Partial<Record<string, TextKey>> = {
  knowledge_unavailable: 'knowledge.error.unavailable',
  not_found: 'knowledge.error.notFound',
  locked: 'knowledge.error.locked',
  internal: 'knowledge.error.internal',
}

/** Why a request failed. The meaning of conflict differs per action, so the caller chooses the wording. */
export function knowledgeProblem(t: Translate, e: unknown, conflict?: TextKey): string {
  if (!(e instanceof RequestFailed)) throw e
  if (e.reason !== 'refused')
    // Old servers that do not know knowledge give a different reply at this address.
    return t(e.status === 404 || e.status === 200 ? 'knowledge.error.unsupported' : 'knowledge.error.offline')
  const key = e.code === 'conflict' ? conflict : BY_CODE[e.code ?? 'internal']
  return key ? t(key) : (e.detail ?? t('knowledge.error.internal'))
}

/** The page or row of a spot in the original. Some sources have none. */
export function placeText(t: Translate, spot: Pick<KnowledgeSpot, 'page' | 'row'>): string {
  if (spot.page !== undefined) return t('knowledge.page', { n: spot.page })
  return spot.row === undefined ? '' : t('knowledge.row', { n: spot.row })
}

export function statusText(t: Translate, s: KnowledgeSource): string {
  const why = s.status === 'unreadable' && s.reason ? `: ${t(`knowledge.reason.${s.reason}`)}` : ''
  return t(`knowledge.status.${s.status}`) + why
}

export const topicMeta = (t: Translate, topic: KnowledgeTopicView): string =>
  [
    t('knowledge.count', { n: topic.sources }),
    topic.reading ? t('knowledge.countReading', { n: topic.reading }) : '',
    topic.running ? t('knowledge.countRunning') : '',
    topic.ai ? '' : t('knowledge.ai.off'),
  ]
    .filter(Boolean)
    .join(' · ')

/** Why a question cannot be asked now. undefined if it can. */
export function whyNot(
  available: boolean,
  topic: KnowledgeTopicView,
  sources: KnowledgeSource[] | undefined,
): TextKey | undefined {
  if (!available) return 'knowledge.error.unavailable'
  if (!topic.ai) return 'knowledge.ask.aiOff'
  if (!sources) return 'common.loading'
  if (!sources.length) return 'knowledge.ask.noSources'
  const ready = sources.filter((s) => s.status === 'ready')
  if (!ready.length)
    return sources.some((s) => s.status === 'reading') ? 'knowledge.ask.reading' : 'knowledge.ask.unreadable'
  return ready.some((s) => s.ai) ? undefined : 'knowledge.ask.allOff'
}

/** The conversation being viewed. If none is chosen, the last one; 'new' asks a new one. */
export function threadOf(answers: KnowledgeAnswer[], picked: string | undefined) {
  const id = picked ?? answers.at(-1)?.threadId ?? 'new'
  return {
    id,
    shown: answers.filter((a) => a.threadId === id),
    /** The first question of each conversation. Newest first. */
    heads: answers.filter((a) => a.id === a.threadId).reverse(),
  }
}

/** The numbers to attach to each sentence. Quoting the same spot again uses the same number, attached only once per sentence. */
export function citesOf(sentences: KnowledgeSentence[]): { n: number; spot: KnowledgeSpot }[][] {
  const numbers = new Map<string, number>()
  return sentences.map(({ quotes }) => {
    const cites = new Map<number, KnowledgeSpot>()
    for (const { spot } of quotes) {
      if (!spot) continue
      const key = `${spot.sourceId}:${spot.start}:${spot.end}`
      const n = numbers.get(key) ?? numbers.size + 1
      numbers.set(key, n)
      cites.set(n, spot)
    }
    return [...cites].map(([n, spot]) => ({ n, spot }))
  })
}

/** current: the version in use, old: an earlier version replaced by a newer one, gone: a deleted source. */
export type FoundSource =
  { state: 'current' | 'old'; source: KnowledgeSource } | { state: 'gone' | 'loading' | 'failed'; source?: undefined }

/** The list has only the newest versions, so earlier versions and deleted sources are asked for separately. Throws if out of reach. */
export async function findSource(
  read: (id: string) => Promise<KnowledgeSource>,
  sources: KnowledgeSource[],
  id: string,
): Promise<FoundSource> {
  const source = sources.find((s) => s.id === id)
  if (source) return { state: 'current', source }
  try {
    return { state: 'old', source: await read(id) }
  } catch (e) {
    if (e instanceof RequestFailed && e.code === 'not_found') return { state: 'gone' }
    throw e
  }
}

export function titleOf(t: Translate, found: FoundSource): string {
  if (found.source) return found.source.title
  if (found.state === 'loading') return t('common.loading')
  return t(found.state === 'gone' ? 'knowledge.gone' : 'knowledge.untitled')
}

type Spot = { start: number; end: number; page?: number; row?: number }
/** The values put in the address of the original text screen. Without quoted, the spot came from a search. */
export type SpotParams = { start?: string; end?: string; page?: string; row?: string; quoted?: string }

export const spotParams = (s: Spot, quoted: boolean): SpotParams => ({
  start: String(s.start),
  end: String(s.end),
  ...(s.page === undefined ? {} : { page: String(s.page) }),
  ...(s.row === undefined ? {} : { row: String(s.row) }),
  ...(quoted ? { quoted: '1' } : {}),
})
export function readSpot(p: SpotParams): Spot | undefined {
  const [start, end, page, row] = [p.start, p.end, p.page, p.row].map((x) =>
    /^\d{1,9}$/.test(x ?? '') ? Number(x) : -1,
  )
  if (start! < 0 || end! <= start!) return undefined
  return { start: start!, end: end!, ...(page! > 0 ? { page: page! } : {}), ...(row! > 0 ? { row: row! } : {}) }
}

/** The file name for downloading to the phone. Replaces characters not allowed in file names and shortens it. */
export function downloadName({ title, original = '' }: Pick<KnowledgeSource, 'title' | 'original'>): string {
  const ext = original.slice(original.lastIndexOf('.'))
  const base = title.toLowerCase().endsWith(ext) ? title.slice(0, title.length - ext.length) : title
  const safe = [...base.replace(/[\\/:*?"<>|%#\p{Cc}]+/gu, '_')].slice(0, 60).join('').trim()
  return `${safe || 'source'}${ext}`
}

const FILES = ['.pdf', '.csv', '.txt', '.md', '.markdown']
export type AddFile = { uri: string; name: string; size?: number }

/** Reasons it cannot be added that are known before uploading. */
export function refusedFile(f: AddFile): TextKey | undefined {
  if (!FILES.some((ext) => f.name.toLowerCase().endsWith(ext))) return 'knowledge.add.badType'
  if ((f.size ?? 0) > KNOWLEDGE_FILE_MAX) return 'knowledge.reason.too_big'
  return f.size === 0 ? 'knowledge.add.emptyFile' : undefined
}

export type Adding = {
  /** The position of the file being uploaded. */
  now?: { topicId: string; at: number; total: number }
  /** Files that were not added, and why. */
  notes: { topicId: string; name: string; why: string }[]
}

/** Adds the chosen files one by one. It lives outside the screen, so it continues even after the screen that chose them closes. */
export class FileAdder {
  state: Adding = { notes: [] }
  private readonly heard = new Set<() => void>()

  readonly subscribe = (hear: () => void) => {
    this.heard.add(hear)
    return () => void this.heard.delete(hear)
  }

  /** one adds a single file and returns the reason if it was not added. */
  async add(topicId: string, files: AddFile[], one: (f: AddFile) => Promise<string | undefined>): Promise<void> {
    if (this.state.now || !files.length) return
    this.set({ notes: [] })
    for (const [i, file] of files.entries()) {
      this.set({ ...this.state, now: { topicId, at: i + 1, total: files.length } })
      const why = await one(file)
      if (why) this.set({ ...this.state, notes: [...this.state.notes, { topicId, name: file.name, why }] })
    }
    this.set({ notes: this.state.notes })
  }
  clear(): void {
    const { now } = this.state
    this.set({ notes: [], ...(now ? { now } : {}) })
  }
  private set(next: Adding): void {
    this.state = next
    for (const hear of this.heard) hear()
  }
}
