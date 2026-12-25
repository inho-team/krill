// 묻고 답하기. 바로 `running` 기록을 만들어 돌려주고, 끝나면 알린다.
import { randomBytes } from 'node:crypto'
import type { KnowledgeAnswer, KnowledgeAnswerError, KnowledgeAsk, KnowledgeSentence } from '@pitter/protocol'
import type { Store } from '../storage/store.js'
import { checkQuotes } from './check-quotes.js'
import { KnowledgeError } from './errors.js'
import type { KnowledgeFolder } from './folder.js'
import type { KnowledgeIndex } from './index-client.js'
import type { Hit } from './index-db.js'
import { answerPrompt, readAnswer, readWords, wordsPrompt, type Turn } from './prompt.js'

/** 도구 없이 글만 주고받는 AI 실행. 부를 때마다 새 세션이다. */
export type AiRun = (prompt: string, signal: AbortSignal) => Promise<string>

export type AskOptions = {
  folder: KnowledgeFolder
  index: Pick<KnowledgeIndex, 'forAi'>
  store: Pick<Store, 'knowledgeAnswers'>
  run: AiRun
  /** 답의 상태가 바뀌었다. */
  onChange: (answer: KnowledgeAnswer) => void
  log: (line: string) => void
  /** 실행 한 번의 제한 시간(ms). */
  ms?: number
  now?: () => number
  newId?: () => string
}

const HITS = 12
/** 이어서 물을 때 앞의 질문으로 찾은 조각에 남겨 둘 자리. */
const HITS_BEFORE = 4
const TURNS = 6
const AT_ONCE = 2
const TITLES = 50
/** 실행 자체의 제한은 180초다. 먼저 끊어야 시간이 지난 것인지 안다. */
const RUN_MS = 175_000

/** 답을 만들지 못한 까닭. */
class AskFailed extends Error {
  constructor(readonly reason: KnowledgeAnswerError) {
    super(reason)
  }
}
type Outcome = { sentences: KnowledgeSentence[]; missing?: string; notFound: boolean }
const NOT_FOUND: Outcome = { sentences: [], notFound: true }

const asTurns = (answers: KnowledgeAnswer[]): Turn[] =>
  answers.map((a) => ({
    question: a.question,
    answer: a.sentences.map((s) => s.text).join(' ') || '자료에서 찾지 못했다.',
  }))

export class KnowledgeAsker {
  private readonly answers = new Map<string, KnowledgeAnswer>()
  private readonly running = new Map<string, { stop: AbortController; done: Promise<void> }>()
  private closed = false
  private readonly now: () => number
  private readonly newId: () => string

  constructor(private readonly opts: AskOptions) {
    this.now = opts.now ?? Date.now
    this.newId = opts.newId ?? (() => randomBytes(8).toString('hex'))
    for (const a of opts.store.knowledgeAnswers.list()) {
      this.answers.set(a.id, a)
      // 앱이 꺼지면 실행도 끝난다.
      if (a.status === 'running') this.save({ ...a, status: 'failed', error: 'restarted', endedAt: this.now() })
    }
  }

  /** 물은 순서의 기록. */
  list(topicId: string): KnowledgeAnswer[] {
    return [...this.answers.values()]
      .filter((a) => a.topicId === topicId)
      .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
  }

  get(id: string): KnowledgeAnswer {
    const answer = this.answers.get(id)
    if (!answer) throw new KnowledgeError('not_found', '없는 질문이다.')
    return answer
  }

  ask({ topicId, question, threadId }: KnowledgeAsk): KnowledgeAnswer {
    this.opts.folder.topic(topicId)
    if (threadId !== undefined) {
      const thread = this.list(topicId).filter((a) => a.threadId === threadId)
      if (!thread.length) throw new KnowledgeError('not_found', '이어서 물을 대화가 없다.')
      if (thread.some((a) => a.status === 'running'))
        throw new KnowledgeError('conflict', '앞의 질문에 답하는 중이다. 끝난 뒤에 이어서 묻는다.')
    }
    if (this.running.size >= AT_ONCE)
      throw new KnowledgeError('conflict', `한꺼번에 ${AT_ONCE}개까지 물을 수 있다. 앞의 답을 기다린다.`)
    const id = this.newId()
    const answer: KnowledgeAnswer = {
      id,
      topicId,
      threadId: threadId ?? id,
      question,
      status: 'running',
      sentences: [],
      notFound: false,
      sent: [],
      createdAt: this.now(),
    }
    this.save(answer)
    const stop = new AbortController()
    // 돌려준 뒤에 시작한다. 바로 끝나도 부른 쪽이 `running`을 먼저 본다.
    const done = Promise.resolve().then(() => this.answer(answer, stop.signal))
    this.running.set(id, { stop, done })
    return answer
  }

  /** 이미 끝났으면 그대로 둔다. */
  cancel(id: string): KnowledgeAnswer {
    const answer = this.get(id)
    const run = this.running.get(id)
    if (!run) return answer
    const canceled = this.save({ ...answer, status: 'canceled', endedAt: this.now() })
    this.running.delete(id)
    run.stop.abort()
    return canceled
  }

  /** 주제를 지울 때 그 기록도 지운다. */
  forget(topicId: string): void {
    for (const { id } of this.list(topicId)) {
      this.running.get(id)?.stop.abort()
      this.running.delete(id)
      this.answers.delete(id)
      this.opts.store.knowledgeAnswers.delete(id)
    }
  }

  async idle(): Promise<void> {
    while (this.running.size) await Promise.all([...this.running.values()].map((r) => r.done))
  }

  /** 서버를 끌 때. 답하던 것은 다음에 켤 때 실패로 닫힌다. */
  close(): void {
    this.closed = true
    for (const { stop } of this.running.values()) stop.abort()
    this.running.clear()
  }

  private save(answer: KnowledgeAnswer): KnowledgeAnswer {
    this.answers.set(answer.id, answer)
    this.opts.store.knowledgeAnswers.save(answer.id, answer, answer.createdAt)
    this.opts.onChange(answer)
    return answer
  }

  private async answer({ id }: KnowledgeAnswer, signal: AbortSignal): Promise<void> {
    let end: Partial<KnowledgeAnswer>
    try {
      end = { status: 'done', ...(await this.find(id, signal)) }
    } catch (e) {
      // 취소하거나 지웠거나 앱을 끄는 중이다. 기록은 그쪽이 맡는다.
      if (signal.aborted) return
      const error = e instanceof AskFailed ? e.reason : 'internal'
      // 질문과 자료의 글이 섞일 수 있어 오류의 글은 남기지 않는다.
      this.opts.log(`knowledge: 답하지 못했다(${error}, ${(e as Error).name})`)
      end = { status: 'failed', error }
    }
    if (signal.aborted || this.closed) return
    this.running.delete(id)
    this.save({ ...this.get(id), ...end, endedAt: this.now() })
  }

  /** 실행은 세 번(답, 찾을 말, 다시 답)까지다. */
  private async find(id: string, signal: AbortSignal): Promise<Outcome> {
    const { topicId, question } = this.get(id)
    if (!this.titles(topicId).length) return NOT_FOUND
    const first = await this.search(id)
    const answered = first.length ? await this.read(id, first, signal) : NOT_FOUND
    if (!answered.notFound) return answered

    // 앞의 실행 동안 꺼 둔 자료는 제목도 보내지 않게 여기서 다시 고른다.
    const titles = this.titles(topicId)
    if (!titles.length) return answered
    const turns = this.turns(id)
    this.sending(id, turns, [])
    const words = readWords(await this.run(wordsPrompt(question, asTurns(turns), titles.slice(0, TITLES)), signal))
    const more = words.length ? await this.opts.index.forAi(words.join(' '), topicId, HITS) : []
    const key = (h: Hit) => `${h.sourceId}:${h.start}`
    const seen = new Set(first.map(key))
    // 새로 찾은 조각이 없으면 다시 물어도 같은 답이다.
    if (more.every((h) => seen.has(key(h)))) return answered
    return this.read(id, more, signal)
  }

  /** 지금 AI에 보내도 되는 자료의 제목. */
  private titles(topicId: string): string[] {
    const { folder } = this.opts
    const ready = folder.current(topicId).filter((s) => s.status === 'ready' && folder.sendable(s))
    return ready.map((s) => s.title)
  }

  /** 이어서 물은 짧은 질문("그건 언제까지야?")은 앞의 질문으로도 찾는다. */
  private async search(id: string): Promise<Hit[]> {
    const { topicId, question } = this.get(id)
    const { index } = this.opts
    const hits = await index.forAi(question, topicId, HITS)
    const before = this.turns(id).at(-1)?.question
    if (before === undefined) return hits
    const kept = hits.slice(0, HITS - HITS_BEFORE)
    const rest = [...(await index.forAi(before, topicId, HITS)), ...hits.slice(kept.length)]
    for (const h of rest)
      if (kept.length < HITS && !kept.some((k) => k.sourceId === h.sourceId && k.start === h.start)) kept.push(h)
    return kept
  }

  private async read(id: string, found: Hit[], signal: AbortSignal): Promise<Outcome> {
    signal.throwIfAborted()
    const { folder } = this.opts
    // 찾는 동안 꺼 두거나 지운 자료를 뺀다. 여기서 보낼 때까지 기다리는 곳이 없다.
    const allowed = new Set(folder.sources().flatMap((s) => (folder.sendable(s) ? [s.id] : [])))
    const hits = found.filter((h) => allowed.has(h.sourceId))
    if (!hits.length) return NOT_FOUND
    const turns = this.turns(id)
    this.sending(id, turns, hits)
    const prompt = answerPrompt(this.get(id).question, asTurns(turns), hits, (source) => folder.source(source).title)
    const out = await this.run(prompt, signal)
    const answer = readAnswer(out)
    // 모양이 어긋나면 받은 글을 그대로 보인다. 확인한 것이 없다.
    if (!answer) return { sentences: [{ text: out.trim(), quotes: [], checked: false }], notFound: false }
    return {
      sentences: checkQuotes(answer.claims, hits),
      ...(answer.missing ? { missing: answer.missing } : {}),
      notFound: !answer.claims.length,
    }
  }

  /**
   * 보내기 전에 적는다. 답을 받지 못해도 보낸 것은 남긴다.
   * 앞의 답에는 그 답이 쓴 자료의 내용이 들어 있으므로 그 자료도 보낸 것이다. 그래야 나중에 꺼 두면 이 답까지 빠진다.
   */
  private sending(id: string, turns: KnowledgeAnswer[], hits: Hit[]): void {
    const now = this.get(id)
    const sent = new Set([...now.sent, ...turns.flatMap((t) => t.sent), ...hits.map((h) => h.sourceId)])
    if (sent.size > now.sent.length) this.save({ ...now, sent: [...sent] })
  }

  /** 같은 묶음의 앞 답. 그 답에 보낸 자료를 그 뒤에 꺼 두거나 지웠으면 뺀다. */
  private turns(id: string): KnowledgeAnswer[] {
    const { folder } = this.opts
    const { topicId, threadId, createdAt } = this.get(id)
    const allowed = new Set(folder.sources(topicId).flatMap((s) => (folder.sendable(s) ? [s.id] : [])))
    return this.list(topicId)
      .filter((a) => a.threadId === threadId && a.id !== id && a.createdAt <= createdAt && a.status === 'done')
      .filter((a) => a.sent.every((source) => allowed.has(source)))
      .slice(-TURNS)
  }

  private async run(prompt: string, signal: AbortSignal): Promise<string> {
    const timeout = AbortSignal.timeout(this.opts.ms ?? RUN_MS)
    const either = AbortSignal.any([signal, timeout])
    const aborted = new Promise<never>((_, reject) => {
      either.addEventListener('abort', () => reject(new AskFailed(timeout.aborted ? 'timeout' : 'ai')), { once: true })
    })
    try {
      signal.throwIfAborted()
      return await Promise.race([this.opts.run(prompt, either), aborted])
    } catch (e) {
      throw e instanceof AskFailed ? e : new AskFailed(timeout.aborted ? 'timeout' : 'ai')
    }
  }
}
