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

/** 요청이 실패한 까닭. conflict는 하는 일마다 뜻이 달라 부르는 쪽이 문구를 정한다. */
export function knowledgeProblem(t: Translate, e: unknown, conflict?: TextKey): string {
  if (!(e instanceof RequestFailed)) throw e
  if (e.reason !== 'refused')
    // 지식을 모르는 옛 서버는 이 주소에 다른 답을 준다.
    return t(e.status === 404 || e.status === 200 ? 'knowledge.error.unsupported' : 'knowledge.error.offline')
  const key = e.code === 'conflict' ? conflict : BY_CODE[e.code ?? 'internal']
  return key ? t(key) : (e.detail ?? t('knowledge.error.internal'))
}

/** 원문 자리의 쪽이나 행. 없는 자료도 있다. */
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

/** 지금 물을 수 없는 까닭. 물을 수 있으면 undefined다. */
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

/** 보고 있는 대화. 고르지 않았으면 마지막 대화이고, 'new'면 새로 묻는다. */
export function threadOf(answers: KnowledgeAnswer[], picked: string | undefined) {
  const id = picked ?? answers.at(-1)?.threadId ?? 'new'
  return {
    id,
    shown: answers.filter((a) => a.threadId === id),
    /** 대화마다 첫 질문. 새것이 앞이다. */
    heads: answers.filter((a) => a.id === a.threadId).reverse(),
  }
}

/** 문장마다 붙일 번호. 같은 자리를 다시 인용하면 같은 번호이고, 한 문장에는 한 번만 붙인다. */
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

/** current: 지금 쓰는 판, old: 새 판이 나온 앞 판, gone: 지운 자료. */
export type FoundSource =
  { state: 'current' | 'old'; source: KnowledgeSource } | { state: 'gone' | 'loading' | 'failed'; source?: undefined }

/** 목록에는 새 판만 있어 앞 판과 지운 자료는 따로 묻는다. 닿지 못하면 던진다. */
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
/** 원문 화면의 주소에 싣는 값. quoted가 아니면 찾기에서 온 자리다. */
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

/** 폰에 내려받을 파일 이름. 파일 이름에 쓸 수 없는 글자를 바꾸고 길이를 줄인다. */
export function downloadName({ title, original = '' }: Pick<KnowledgeSource, 'title' | 'original'>): string {
  const ext = original.slice(original.lastIndexOf('.'))
  const base = title.toLowerCase().endsWith(ext) ? title.slice(0, title.length - ext.length) : title
  const safe = [...base.replace(/[\\/:*?"<>|%#\p{Cc}]+/gu, '_')].slice(0, 60).join('').trim()
  return `${safe || 'source'}${ext}`
}

const FILES = ['.pdf', '.csv', '.txt', '.md', '.markdown']
export type AddFile = { uri: string; name: string; size?: number }

/** 올리기 전에 알 수 있는, 넣을 수 없는 까닭. */
export function refusedFile(f: AddFile): TextKey | undefined {
  if (!FILES.some((ext) => f.name.toLowerCase().endsWith(ext))) return 'knowledge.add.badType'
  if ((f.size ?? 0) > KNOWLEDGE_FILE_MAX) return 'knowledge.reason.too_big'
  return f.size === 0 ? 'knowledge.add.emptyFile' : undefined
}

export type Adding = {
  /** 올리는 중인 파일의 차례. */
  now?: { topicId: string; at: number; total: number }
  /** 넣지 않은 파일과 그 까닭. */
  notes: { topicId: string; name: string; why: string }[]
}

/** 고른 파일을 하나씩 넣는다. 고른 화면을 닫아도 이어지므로 화면 밖에 둔다. */
export class FileAdder {
  state: Adding = { notes: [] }
  private readonly heard = new Set<() => void>()

  readonly subscribe = (hear: () => void) => {
    this.heard.add(hear)
    return () => void this.heard.delete(hear)
  }

  /** one은 파일 하나를 넣고, 넣지 않았으면 까닭을 준다. */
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
