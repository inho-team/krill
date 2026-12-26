// Asking and answering. Creates and returns a `running` record right away, and announces when it is done.
import { randomBytes } from 'node:crypto'
import type { KnowledgeAnswer, KnowledgeAnswerError, KnowledgeAsk, KnowledgeSentence } from '@pitter/protocol'
import type { Store } from '../storage/store.js'
import { checkQuotes } from './check-quotes.js'
import { KnowledgeError } from './errors.js'
import type { KnowledgeFolder } from './folder.js'
import type { KnowledgeIndex } from './index-client.js'
import type { Hit } from './index-db.js'
import { answerPrompt, readAnswer, readWords, wordsPrompt, type Turn } from './prompt.js'

/** Runs an AI that only exchanges text, without tools. Every call is a new session. */
export type AiRun = (prompt: string, signal: AbortSignal) => Promise<string>

export type AskOptions = {
  folder: KnowledgeFolder
  index: Pick<KnowledgeIndex, 'forAi'>
  store: Pick<Store, 'knowledgeAnswers'>
  run: AiRun
  /** The state of an answer changed. */
  onChange: (answer: KnowledgeAnswer) => void
  log: (line: string) => void
  /** Time limit for one run (ms). */
  ms?: number
  now?: () => number
  newId?: () => string
}

const HITS = 12
/** Room kept for excerpts found with the previous question when asking a follow-up. */
const HITS_BEFORE = 4
const TURNS = 6
const AT_ONCE = 2
const TITLES = 50
/** The run itself is limited to 180 seconds. Cut it first, to know that it was a timeout. */
const RUN_MS = 175_000

/** Why no answer could be made. */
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
    answer: a.sentences.map((s) => s.text).join(' ') || 'Not found in the sources.',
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
      // When the app quits, the run ends too.
      if (a.status === 'running') this.save({ ...a, status: 'failed', error: 'restarted', endedAt: this.now() })
    }
  }

  /** Records in the order asked. */
  list(topicId: string): KnowledgeAnswer[] {
    return [...this.answers.values()]
      .filter((a) => a.topicId === topicId)
      .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
  }

  get(id: string): KnowledgeAnswer {
    const answer = this.answers.get(id)
    if (!answer) throw new KnowledgeError('not_found', 'No such question.')
    return answer
  }

  ask({ topicId, question, threadId }: KnowledgeAsk): KnowledgeAnswer {
    this.opts.folder.topic(topicId)
    if (threadId !== undefined) {
      const thread = this.list(topicId).filter((a) => a.threadId === threadId)
      if (!thread.length) throw new KnowledgeError('not_found', 'There is no conversation to follow up on.')
      if (thread.some((a) => a.status === 'running'))
        throw new KnowledgeError(
          'conflict',
          'The previous question is still being answered. Ask the follow-up after it finishes.',
        )
    }
    if (this.running.size >= AT_ONCE)
      throw new KnowledgeError(
        'conflict',
        `Up to ${AT_ONCE} questions can be asked at the same time. Wait for the earlier answers.`,
      )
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
    // Start after returning. Even if it ends right away, the caller sees `running` first.
    const done = Promise.resolve().then(() => this.answer(answer, stop.signal))
    this.running.set(id, { stop, done })
    return answer
  }

  /** If it has already ended, leaves it alone. */
  cancel(id: string): KnowledgeAnswer {
    const answer = this.get(id)
    const run = this.running.get(id)
    if (!run) return answer
    const canceled = this.save({ ...answer, status: 'canceled', endedAt: this.now() })
    this.running.delete(id)
    run.stop.abort()
    return canceled
  }

  /** When a topic is deleted, deletes its records too. */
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

  /** When the server shuts down. Answers in progress are closed as failed at the next start. */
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
      // It was canceled or deleted, or the app is quitting. That side handles the record.
      if (signal.aborted) return
      const error = e instanceof AskFailed ? e.reason : 'internal'
      // Text of the question and sources may be mixed in, so the error text is not kept.
      this.opts.log(`knowledge: could not answer (${error}, ${(e as Error).name})`)
      end = { status: 'failed', error }
    }
    if (signal.aborted || this.closed) return
    this.running.delete(id)
    this.save({ ...this.get(id), ...end, endedAt: this.now() })
  }

  /** Up to three runs (answer, search words, answer again). */
  private async find(id: string, signal: AbortSignal): Promise<Outcome> {
    const { topicId, question } = this.get(id)
    if (!this.titles(topicId).length) return NOT_FOUND
    const first = await this.search(id)
    const answered = first.length ? await this.read(id, first, signal) : NOT_FOUND
    if (!answered.notFound) return answered

    // Choose again here so that not even the titles of sources turned off during the previous run are sent.
    const titles = this.titles(topicId)
    if (!titles.length) return answered
    const turns = this.turns(id)
    this.sending(id, turns, [])
    const words = readWords(await this.run(wordsPrompt(question, asTurns(turns), titles.slice(0, TITLES)), signal))
    const more = words.length ? await this.opts.index.forAi(words.join(' '), topicId, HITS) : []
    const key = (h: Hit) => `${h.sourceId}:${h.start}`
    const seen = new Set(first.map(key))
    // If no new excerpts were found, asking again gives the same answer.
    if (more.every((h) => seen.has(key(h)))) return answered
    return this.read(id, more, signal)
  }

  /** Titles of sources that may be sent to AI now. */
  private titles(topicId: string): string[] {
    const { folder } = this.opts
    const ready = folder.current(topicId).filter((s) => s.status === 'ready' && folder.sendable(s))
    return ready.map((s) => s.title)
  }

  /** A short follow-up question ("When is that due?") is also searched with the previous question. */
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
    // Leave out sources turned off or deleted during the search. Nothing waits from here until sending.
    const allowed = new Set(folder.sources().flatMap((s) => (folder.sendable(s) ? [s.id] : [])))
    const hits = found.filter((h) => allowed.has(h.sourceId))
    if (!hits.length) return NOT_FOUND
    const turns = this.turns(id)
    this.sending(id, turns, hits)
    const prompt = answerPrompt(this.get(id).question, asTurns(turns), hits, (source) => folder.source(source).title)
    const out = await this.run(prompt, signal)
    const answer = readAnswer(out)
    // If the shape is wrong, show the received text as is. Nothing in it was checked.
    if (!answer) return { sentences: [{ text: out.trim(), quotes: [], checked: false }], notFound: false }
    return {
      sentences: checkQuotes(answer.claims, hits),
      ...(answer.missing ? { missing: answer.missing } : {}),
      notFound: !answer.claims.length,
    }
  }

  /**
   * Written before sending. What was sent is recorded even if no answer comes back.
   * An earlier answer contains content of the sources it used, so those sources count as sent too. That way, turning them off later removes this answer as well.
   */
  private sending(id: string, turns: KnowledgeAnswer[], hits: Hit[]): void {
    const now = this.get(id)
    const sent = new Set([...now.sent, ...turns.flatMap((t) => t.sent), ...hits.map((h) => h.sourceId)])
    if (sent.size > now.sent.length) this.save({ ...now, sent: [...sent] })
  }

  /** Earlier answers in the same thread. Left out if a source sent for them was turned off or deleted since. */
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
