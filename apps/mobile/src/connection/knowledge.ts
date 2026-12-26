import type {
  KnowledgeAnswer,
  KnowledgeAsk,
  KnowledgeHit,
  KnowledgeLink,
  KnowledgeSearch,
  KnowledgeSnapshot,
  KnowledgeSource,
  KnowledgeSourceAdd,
  KnowledgeSourceAdded,
  KnowledgeText,
  KnowledgeTopic,
  KnowledgeTopicCreate,
  KnowledgeTopicPatch,
} from '@pitter/protocol'
import { UNLOCK_HEADER } from '@pitter/protocol'
import { call, RequestFailed, type Credentials, type Fetch } from './api'

/** For uploading long text or searching a large index. */
const SLOW_MS = 60_000

/**
 * Knowledge. The change notice (knowledge.changed) has no content, so screens read again.
 * Requests that take a token need the token from opening the admin lock. If locked, they throw RequestFailed with code locked.
 */
export function knowledge(doFetch: Fetch, c: Credentials) {
  const send = async <T>(path: string, key: string, init: Parameters<typeof call>[3] = {}): Promise<T> => {
    const v = await call(doFetch, c.origin, `/api/v1/knowledge${path}`, { token: c.token, ...init })
    if (typeof v !== 'object' || v === null || !(key in v)) throw new RequestFailed('refused')
    return v as T
  }
  const topicAt = (topic: string) => `/topics/${encodeURIComponent(topic)}`
  const sourceAt = (topic: string, id: string) => `${topicAt(topic)}/sources/${encodeURIComponent(id)}`
  const unlocked = (token: string) => ({ headers: { [UNLOCK_HEADER]: token } })
  return {
    snapshot: () => send<KnowledgeSnapshot>('', 'topics'),
    createTopic: async (body: KnowledgeTopicCreate) =>
      (await send<{ topic: KnowledgeTopic }>('/topics', 'topic', { method: 'POST', body })).topic,
    updateTopic: async (token: string, topic: string, body: KnowledgeTopicPatch) =>
      (await send<{ topic: KnowledgeTopic }>(topicAt(topic), 'topic', { method: 'PATCH', body, ...unlocked(token) }))
        .topic,
    removeTopic: async (token: string, topic: string) =>
      void (await send(topicAt(topic), 'ok', { method: 'DELETE', ...unlocked(token) })),
    /** Returns only the newest version. Earlier versions an answer points to are read with source. */
    sources: async (topic: string) =>
      (await send<{ sources: KnowledgeSource[] }>(`${topicAt(topic)}/sources`, 'sources')).sources,
    source: async (topic: string, id: string) =>
      (await send<{ source: KnowledgeSource }>(sourceAt(topic, id), 'source')).source,
    add: (topic: string, body: KnowledgeSourceAdd) =>
      send<KnowledgeSourceAdded>(`${topicAt(topic)}/sources`, 'source', { method: 'POST', body, timeoutMs: SLOW_MS }),
    setAi: async (token: string, topic: string, id: string, ai: boolean) =>
      void (await send(sourceAt(topic, id), 'source', { method: 'PATCH', body: { ai }, ...unlocked(token) })),
    remove: async (token: string, topic: string, id: string) =>
      void (await send(sourceAt(topic, id), 'ok', { method: 'DELETE', ...unlocked(token) })),
    text: (topic: string, id: string, start: number, end: number) =>
      send<KnowledgeText>(`${sourceAt(topic, id)}/text?start=${start}&end=${end}`, 'text', { timeoutMs: SLOW_MS }),
    /** An address for downloading the original file. It expires after a short while. */
    link: async (topic: string, id: string) =>
      `${c.origin}${(await send<KnowledgeLink>(`${sourceAt(topic, id)}/link`, 'url', { method: 'POST' })).url}`,
    search: async (body: KnowledgeSearch) =>
      (await send<{ hits: KnowledgeHit[] }>('/search', 'hits', { method: 'POST', body, timeoutMs: SLOW_MS })).hits,
    ask: async (body: KnowledgeAsk) =>
      (await send<{ answer: KnowledgeAnswer }>('/ask', 'answer', { method: 'POST', body })).answer,
    answers: async (topic: string) =>
      (await send<{ answers: KnowledgeAnswer[] }>(`${topicAt(topic)}/answers`, 'answers')).answers,
    cancel: async (id: string) =>
      void (await send(`/answers/${encodeURIComponent(id)}/cancel`, 'answer', { method: 'POST' })),
    reindex: async () => void (await send('/reindex', 'ok', { method: 'POST', timeoutMs: SLOW_MS })),
  }
}
export type Knowledge = ReturnType<typeof knowledge>
