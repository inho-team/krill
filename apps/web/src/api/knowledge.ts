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

/** 지식 API. 바뀌었다는 알림(knowledge.changed)에는 내용이 없어 화면이 다시 읽는다. */
export type KnowledgeClient = {
  snapshot(): Promise<KnowledgeSnapshot>
  createTopic(q: KnowledgeTopicCreate): Promise<KnowledgeTopic>
  updateTopic(topic: string, patch: KnowledgeTopicPatch): Promise<KnowledgeTopic>
  removeTopic(topic: string): Promise<void>
  /** 새 판만 준다. 답이 가리키는 앞 판은 `source`로 읽는다. */
  sources(topic: string): Promise<KnowledgeSource[]>
  source(topic: string, id: string): Promise<KnowledgeSource>
  add(topic: string, q: KnowledgeSourceAdd): Promise<KnowledgeSourceAdded>
  setAi(topic: string, id: string, ai: boolean): Promise<KnowledgeSource>
  remove(topic: string, id: string): Promise<void>
  text(topic: string, id: string, start: number, end: number): Promise<KnowledgeText>
  /** 원본 파일을 받을 주소. 잠시 뒤 만료된다. */
  link(topic: string, id: string): Promise<KnowledgeLink>
  search(q: KnowledgeSearch): Promise<KnowledgeHit[]>
  ask(q: KnowledgeAsk): Promise<KnowledgeAnswer>
  answers(topic: string): Promise<KnowledgeAnswer[]>
  cancel(answer: string): Promise<KnowledgeAnswer>
  reindex(): Promise<void>
  /** 맥 창에서만 된다. */
  moveFolder(dir: string): Promise<void>
}

type Call = <T>(path: string, init?: RequestInit) => Promise<T>

/** admin은 폰에서 잠겨 있으면 풀고 다시 보내는 요청이다. */
export function createKnowledgeClient(call: Call, admin: Call, base: string): KnowledgeClient {
  const at = '/api/v1/knowledge'
  const topicAt = (topic: string) => `${at}/topics/${encodeURIComponent(topic)}`
  const sourceAt = (topic: string, id: string) => `${topicAt(topic)}/sources/${encodeURIComponent(id)}`
  const send = (method: string, body?: object): RequestInit => ({
    method,
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  return {
    snapshot: () => call(at),
    createTopic: async (q) => (await call<{ topic: KnowledgeTopic }>(`${at}/topics`, send('POST', q))).topic,
    updateTopic: async (topic, patch) =>
      (await admin<{ topic: KnowledgeTopic }>(topicAt(topic), send('PATCH', patch))).topic,
    removeTopic: async (topic) => void (await admin(topicAt(topic), send('DELETE'))),
    sources: async (topic) => (await call<{ sources: KnowledgeSource[] }>(`${topicAt(topic)}/sources`)).sources,
    source: async (topic, id) => (await call<{ source: KnowledgeSource }>(sourceAt(topic, id))).source,
    add: (topic, q) => call(`${topicAt(topic)}/sources`, send('POST', q)),
    setAi: async (topic, id, ai) =>
      (await admin<{ source: KnowledgeSource }>(sourceAt(topic, id), send('PATCH', { ai }))).source,
    remove: async (topic, id) => void (await admin(sourceAt(topic, id), send('DELETE'))),
    text: (topic, id, start, end) => call(`${sourceAt(topic, id)}/text?start=${start}&end=${end}`),
    link: async (topic, id) => {
      const link = await call<KnowledgeLink>(`${sourceAt(topic, id)}/link`, send('POST'))
      // 서버는 경로만 준다. 다른 주소의 서버에 붙은 창에서도 열리게 한다.
      return { ...link, url: `${base}${link.url}` }
    },
    search: async (q) => (await call<{ hits: KnowledgeHit[] }>(`${at}/search`, send('POST', q))).hits,
    ask: async (q) => (await call<{ answer: KnowledgeAnswer }>(`${at}/ask`, send('POST', q))).answer,
    answers: async (topic) => (await call<{ answers: KnowledgeAnswer[] }>(`${topicAt(topic)}/answers`)).answers,
    cancel: async (id) =>
      (await call<{ answer: KnowledgeAnswer }>(`${at}/answers/${encodeURIComponent(id)}/cancel`, send('POST'))).answer,
    reindex: async () => void (await call(`${at}/reindex`, send('POST'))),
    moveFolder: async (dir) => void (await call(`${at}/folder`, send('PUT', { dir }))),
  }
}
