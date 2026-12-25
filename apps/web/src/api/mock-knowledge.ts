import type {
  KnowledgeAnswer,
  KnowledgeHit,
  KnowledgeSource,
  KnowledgeSpot,
  KnowledgeTopic,
  ServerMessage,
} from '@pitter/protocol'
import { knowledgeStartsWithAi } from '@pitter/protocol'
import { ApiFailure } from './client.js'
import type { KnowledgeClient } from './knowledge.js'

const MINUTE = 60_000
const fail = (code: 'not_found' | 'conflict' | 'bad_request', message: string) => new ApiFailure({ code, message })

const DEPLOY = `# 배포 절차

[운영 안내](https://example.com/ops)를 먼저 읽는다. <script>window.__kn = 1</script>

![구성도](https://example.com/diagram.png)

## 순서

1. 스테이징에 올리고 30분 동안 지켜본다.
2. 문제가 없으면 운영에 올린다.
3. 되돌릴 때는 \`deploy rollback\`으로 **바로 앞 판**을 다시 올린다.

## 시각

| 요일 | 시각 | 담당 |
| --- | --- | --- |
| 월–목 | 10:00–16:00 | 당번 |
| 금 | 배포하지 않음 | – |

\`\`\`sh
deploy push --env staging
\`\`\`

금요일에는 급한 장애가 아니면 배포하지 않는다.
`
const PDF = Array.from(
  { length: 6 },
  (_, i) =>
    `<!-- 쪽 ${i + 1} -->\n${
      i === 3
        ? '연결 풀의 크기는 기본 10이다. 요청이 몰리면 풀을 키우기 전에\n느린 질의를 먼저 찾는다.'
        : `데이터베이스 연결을 다루는 방법 ${i + 1}. 연결을 여는 데에는 시간이 든다.\n그래서 미리 열어 둔 연결을 나누어 쓴다.`
    }\n${'연결 하나를 오래 붙잡으면 다른 요청이 기다린다. '.repeat(12)}\n\n`,
).join('')
const CSV = '<!-- 행 2 -->\n용어: SLA\n뜻: 서비스 수준 약속\n\n<!-- 행 3 -->\n용어: RTO\n뜻: 목표 복구 시간\n'

/** 가짜 지식 기능. 답은 잠시 뒤에 나온다. */
export function createMockKnowledge(
  emit: (m: ServerMessage) => void,
  fileName: (id: string) => string | undefined = () => undefined,
  admin: <T>(run: () => T) => Promise<T> = async (run) => run(),
  now = Date.now(),
): KnowledgeClient {
  let seq = 0
  let revision = 0
  const id = (name: string) => `mock${name}`.padEnd(16, '0').slice(0, 16)
  const newId = () => id(`new${++seq}`)
  let dir = '/Volumes/자료/Pitter Knowledge'
  let topics: KnowledgeTopic[] = [
    { id: id('dev'), name: '서버 운영', kind: 'dev', ai: true, createdAt: now - 9 * MINUTE },
    { id: id('work'), name: '결제 업무', kind: 'work', ai: false, createdAt: now - 8 * MINUTE },
    { id: id('study'), name: '통계 공부', kind: 'study', ai: true, createdAt: now - 7 * MINUTE },
  ]
  const base = { topicId: id('dev'), ai: true, status: 'ready' as const }
  let sources: KnowledgeSource[] = [
    {
      ...base,
      id: id('deploy'),
      kind: 'text',
      title: '배포 절차.md',
      addedAt: now - 6 * MINUTE,
      original: 'original.md',
    },
    {
      ...base,
      id: id('pool'),
      kind: 'pdf',
      title: '연결 풀 안내.pdf',
      addedAt: now - 5 * MINUTE,
      original: 'original.pdf',
    },
    {
      ...base,
      id: id('terms'),
      kind: 'csv',
      title: '용어.csv',
      addedAt: now - 5 * MINUTE,
      original: 'original.csv',
      ai: false,
    },
    {
      ...base,
      id: id('scan'),
      kind: 'pdf',
      title: '스캔한 회의록.pdf',
      addedAt: now - 4 * MINUTE,
      original: 'original.pdf',
      status: 'unreadable',
      reason: 'no_text',
    },
    {
      ...base,
      id: id('web'),
      kind: 'web',
      title: 'https://example.com/articles/how-we-run-a-very-long-address-without-any-break',
      url: 'https://example.com/articles/how-we-run-a-very-long-address-without-any-break',
      addedAt: now - MINUTE,
      status: 'reading',
    },
    {
      ...base,
      topicId: id('work'),
      id: id('refund'),
      kind: 'text',
      title: '환불 규정',
      addedAt: now - 3 * MINUTE,
      original: 'original.txt',
    },
  ]
  const texts = new Map([
    [id('deploy'), DEPLOY],
    [id('pool'), PDF],
    [id('terms'), CSV],
    [id('refund'), '환불은 받은 날부터 7일 안에 신청한다. 담당자가 이틀 안에 답한다.'],
  ])
  const spot = (source: string, quote: string, page?: number): KnowledgeSpot => {
    const start = texts.get(source)!.indexOf(quote)
    return { sourceId: source, start, end: start + quote.length, ...(page ? { page } : {}) }
  }
  const quote = (source: string, text: string, page?: number) => ({ text, spot: spot(source, text, page) })
  const first: KnowledgeAnswer = {
    id: id('answer'),
    topicId: id('dev'),
    threadId: id('answer'),
    question: '금요일에도 배포해도 돼? 문제가 생기면 어떻게 되돌려?',
    status: 'done',
    sentences: [
      {
        text: '급한 장애가 아니면 금요일에는 배포하지 않아요.',
        quotes: [quote(id('deploy'), '금요일에는 급한 장애가 아니면 배포하지 않는다.')],
        checked: true,
      },
      {
        text: '되돌릴 때는 `deploy rollback`으로 바로 앞 판을 다시 올려요. <img src=x onerror=alert(1)>',
        quotes: [
          quote(id('deploy'), '`deploy rollback`으로 **바로 앞 판**을 다시 올린다.'),
          quote(id('pool'), '연결 풀의 크기는 기본 10이다.', 4),
        ],
        checked: true,
      },
      {
        text: '되돌리는 데에는 보통 5분이 걸려요.',
        quotes: [{ text: '되돌리기는 5분 안에 끝난다.' }],
        checked: false,
      },
    ],
    missing: '되돌린 뒤 누구에게 알리는지는 자료에 없어요.',
    notFound: false,
    sent: [id('deploy'), id('pool')],
    createdAt: now - 2 * MINUTE,
    endedAt: now - 2 * MINUTE + 4000,
  }
  let answers: KnowledgeAnswer[] = [first]

  const changed = () => {
    revision++
    emit({ v: 1, type: 'knowledge.changed', revision, topics: topics.map((t) => ({ id: t.id, ...counts(t.id) })) })
  }
  const inTopic = (topic: string) => sources.filter((s) => s.topicId === topic)
  const counts = (topic: string) => ({
    sources: inTopic(topic).length,
    reading: inTopic(topic).filter((s) => s.status === 'reading').length,
    running: answers.filter((a) => a.topicId === topic && a.status === 'running').length,
  })
  const topicOf = (at: string) => {
    const topic = topics.find((t) => t.id === at)
    if (!topic) throw fail('not_found', '없는 주제다.')
    return topic
  }
  const sourceOf = (topic: string, at: string) => {
    const source = sources.find((s) => s.id === at && s.topicId === topic)
    if (!source) throw fail('not_found', '없는 자료다.')
    return source
  }
  const putAnswer = (a: KnowledgeAnswer) => {
    answers = answers.some((x) => x.id === a.id) ? answers.map((x) => (x.id === a.id ? a : x)) : [...answers, a]
    changed()
    return a
  }
  const finish = (a: KnowledgeAnswer): KnowledgeAnswer => {
    const end = { ...a, endedAt: Date.now() }
    if (a.question.includes('실패')) return { ...end, status: 'failed', error: 'ai' }
    const found = inTopic(a.topicId).filter((s) => s.ai && s.status === 'ready')
    if (a.question.includes('없는') || !found.length)
      return { ...end, status: 'done', notFound: true, sent: found.map((s) => s.id) }
    const source = found[0]!
    const line = texts.get(source.id)!.trim().split('\n').at(-1)!
    return {
      ...end,
      status: 'done',
      sentences: [{ text: `자료에는 이렇게 적혀 있어요: ${line}`, quotes: [quote(source.id, line)], checked: true }],
      sent: [source.id],
    }
  }

  return {
    snapshot: async () => ({
      available: true,
      revision,
      topics: topics.map((t) => ({ ...t, ...counts(t.id) })),
      broken: 0,
      dir,
    }),
    createTopic: async (q) => {
      if (topics.some((t) => t.name === q.name)) throw fail('conflict', '같은 이름의 주제가 있다.')
      const topic = { ...q, id: newId(), ai: knowledgeStartsWithAi(q.kind), createdAt: Date.now() }
      topics = [...topics, topic]
      changed()
      return topic
    },
    updateTopic: (at, patch) =>
      admin(() => {
        const next = { ...topicOf(at) }
        if (patch.name !== undefined) next.name = patch.name
        if (patch.ai !== undefined) next.ai = patch.ai
        topics = topics.map((t) => (t.id === at ? next : t))
        changed()
        return next
      }),
    removeTopic: (at) =>
      admin(() => {
        topics = topics.filter((t) => t.id !== topicOf(at).id)
        sources = sources.filter((s) => s.topicId !== at)
        changed()
      }),
    sources: async (topic) => inTopic(topicOf(topic).id),
    source: async (topic, at) => sourceOf(topic, at),
    add: async (topic, q) => {
      topicOf(topic)
      const text = q.kind === 'paste' ? q.text : '파일에서 꺼낸 글이다. 읽기가 끝나면 물어볼 수 있다.'
      const same = sources.find((s) => s.topicId === topic && q.kind === 'paste' && texts.get(s.id) === text)
      if (same) return { source: same, duplicate: true }
      const name = q.kind === 'file' ? (fileName(q.file) ?? '파일.txt') : ''
      const ext = /\.(pdf|csv)$/i.exec(name)?.[1]?.toLowerCase()
      const source: KnowledgeSource = {
        id: newId(),
        topicId: topic,
        kind: q.kind === 'web' ? 'web' : ext === 'pdf' ? 'pdf' : ext === 'csv' ? 'csv' : 'text',
        title: q.kind === 'web' ? q.url : q.kind === 'file' ? name : (q.title ?? text.trim().split('\n', 1)[0]!),
        ...(q.kind === 'web' ? { url: q.url } : { original: `original.${ext ?? 'txt'}` }),
        addedAt: Date.now(),
        ai: true,
        status: 'reading',
      }
      sources = [...sources, source]
      changed()
      setTimeout(() => {
        const blocked = q.kind === 'web' && /\/\/(localhost|127\.|10\.|192\.168\.)/.test(q.url)
        texts.set(source.id, text)
        sources = sources.map((s) =>
          s.id !== source.id
            ? s
            : blocked
              ? { ...s, status: 'unreadable', reason: 'blocked' }
              : { ...s, status: 'ready' },
        )
        changed()
      }, 600)
      return { source, duplicate: false }
    },
    setAi: (topic, at, ai) =>
      admin(() => {
        const next = { ...sourceOf(topic, at), ai }
        sources = sources.map((s) => (s.id === at ? next : s))
        changed()
        return next
      }),
    remove: (topic, at) =>
      admin(() => {
        sources = sources.filter((s) => s.id !== sourceOf(topic, at).id)
        changed()
      }),
    text: async (topic, at, start, end) => {
      const all = texts.get(sourceOf(topic, at).id) ?? ''
      const from = Math.min(start, all.length)
      const to = Math.min(end, all.length)
      return { text: all.slice(from, to), start: from, end: to, total: all.length }
    },
    link: async (topic, at) => ({
      url: `/knowledge-file/mock-${sourceOf(topic, at).id}`,
      expiresAt: Date.now() + 5 * MINUTE,
    }),
    search: async ({ text, topicId }) =>
      sources.flatMap((s): KnowledgeHit[] => {
        const all = texts.get(s.id) ?? ''
        const found = all.toLowerCase().indexOf(text.toLowerCase())
        if (found < 0 || (topicId !== undefined && s.topicId !== topicId)) return []
        const start = all.lastIndexOf('\n\n', found) < 0 ? 0 : all.lastIndexOf('\n\n', found) + 2
        const end = Math.min(all.length, found + 200)
        const page = [...all.slice(0, found).matchAll(/<!-- 쪽 (\d+) -->/g)].at(-1)?.[1]
        return [
          {
            topicId: s.topicId,
            sourceId: s.id,
            start,
            end,
            text: all.slice(start, end),
            ...(page ? { page: Number(page) } : {}),
          },
        ]
      }),
    ask: async (q) => {
      topicOf(q.topicId)
      if (answers.some((a) => a.status === 'running')) throw fail('conflict', '앞의 질문에 답하는 중이다.')
      const at = newId()
      const answer = putAnswer({
        id: at,
        topicId: q.topicId,
        threadId: q.threadId ?? at,
        question: q.question,
        status: 'running',
        sentences: [],
        notFound: false,
        sent: [],
        createdAt: Date.now(),
      })
      setTimeout(() => {
        const cur = answers.find((a) => a.id === at)
        if (cur?.status === 'running') putAnswer(finish(cur))
      }, 1200)
      return answer
    },
    answers: async (topic) => answers.filter((a) => a.topicId === topicOf(topic).id),
    cancel: async (at) => {
      const answer = answers.find((a) => a.id === at)
      if (!answer) throw fail('not_found', '없는 질문이다.')
      return answer.status === 'running' ? putAnswer({ ...answer, status: 'canceled', endedAt: Date.now() }) : answer
    },
    reindex: async () => changed(),
    moveFolder: async (next) => {
      if (!next.startsWith('/')) throw fail('bad_request', '있는 폴더의 전체 경로가 아니다.')
      dir = next
      changed()
    },
  }
}
