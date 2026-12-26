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

const DEPLOY = `# Deployment steps

Read the [operations guide](https://example.com/ops) first. <script>window.__kn = 1</script>

![Diagram](https://example.com/diagram.png)

## Order

1. Deploy to staging and watch it for 30 minutes.
2. If nothing is wrong, deploy to production.
3. To roll back, redeploy **the previous version** with \`deploy rollback\`.

## Hours

| Day | Hours | Owner |
| --- | --- | --- |
| Mon–Thu | 10:00–16:00 | On call |
| Fri | No deployments | – |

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
        : `How to handle database connections ${i + 1}. Opening a connection takes time.\nSo connections opened in advance are shared.`
    }\n${'Holding one connection for a long time makes other requests wait. '.repeat(12)}\n\n`,
).join('')
const CSV =
  '<!-- 행 2 -->\nTerm: SLA\nMeaning: service level agreement\n\n<!-- 행 3 -->\nTerm: RTO\nMeaning: recovery time objective\n'

/** A fake knowledge feature. Answers appear after a short delay. */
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
  let dir = '/Volumes/Data/Pitter Knowledge'
  let topics: KnowledgeTopic[] = [
    { id: id('dev'), name: 'Server operations', kind: 'dev', ai: true, createdAt: now - 9 * MINUTE },
    { id: id('work'), name: '결제 업무', kind: 'work', ai: false, createdAt: now - 8 * MINUTE },
    { id: id('study'), name: 'Statistics study', kind: 'study', ai: true, createdAt: now - 7 * MINUTE },
  ]
  const base = { topicId: id('dev'), ai: true, status: 'ready' as const }
  let sources: KnowledgeSource[] = [
    {
      ...base,
      id: id('deploy'),
      kind: 'text',
      title: 'Deployment steps.md',
      addedAt: now - 6 * MINUTE,
      original: 'original.md',
    },
    {
      ...base,
      id: id('pool'),
      kind: 'pdf',
      title: 'Connection pool guide.pdf',
      addedAt: now - 5 * MINUTE,
      original: 'original.pdf',
    },
    {
      ...base,
      id: id('terms'),
      kind: 'csv',
      title: 'Terms.csv',
      addedAt: now - 5 * MINUTE,
      original: 'original.csv',
      ai: false,
    },
    {
      ...base,
      id: id('scan'),
      kind: 'pdf',
      title: 'Scanned minutes.pdf',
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
      title: 'Refund policy',
      addedAt: now - 3 * MINUTE,
      original: 'original.txt',
    },
  ]
  const texts = new Map([
    [id('deploy'), DEPLOY],
    [id('pool'), PDF],
    [id('terms'), CSV],
    [id('refund'), 'Request a refund within 7 days of receipt. The person in charge replies within two days.'],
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
    question: 'Can I deploy on Friday too? How do I roll back if something goes wrong?',
    status: 'done',
    sentences: [
      {
        text: 'Do not deploy on Fridays unless there is an urgent outage.',
        quotes: [quote(id('deploy'), '금요일에는 급한 장애가 아니면 배포하지 않는다.')],
        checked: true,
      },
      {
        text: 'To roll back, redeploy the previous version with `deploy rollback`. <img src=x onerror=alert(1)>',
        quotes: [
          quote(id('deploy'), 'redeploy **the previous version** with `deploy rollback`.'),
          quote(id('pool'), '연결 풀의 크기는 기본 10이다.', 4),
        ],
        checked: true,
      },
      {
        text: 'Rolling back usually takes 5 minutes.',
        quotes: [{ text: 'A rollback finishes within 5 minutes.' }],
        checked: false,
      },
    ],
    missing: 'The sources do not say whom to notify after a rollback.',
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
    if (!topic) throw fail('not_found', 'No such topic.')
    return topic
  }
  const sourceOf = (topic: string, at: string) => {
    const source = sources.find((s) => s.id === at && s.topicId === topic)
    if (!source) throw fail('not_found', 'No such source.')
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
      if (topics.some((t) => t.name === q.name)) throw fail('conflict', 'A topic with the same name exists.')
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
      const text =
        q.kind === 'paste' ? q.text : 'Text extracted from the file. You can ask about it once reading finishes.'
      const same = sources.find((s) => s.topicId === topic && q.kind === 'paste' && texts.get(s.id) === text)
      if (same) return { source: same, duplicate: true }
      const name = q.kind === 'file' ? (fileName(q.file) ?? 'file.txt') : ''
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
      if (answers.some((a) => a.status === 'running')) throw fail('conflict', 'Still answering the previous question.')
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
      if (!answer) throw fail('not_found', 'No such question.')
      return answer.status === 'running' ? putAnswer({ ...answer, status: 'canceled', endedAt: Date.now() }) : answer
    },
    reindex: async () => changed(),
    moveFolder: async (next) => {
      if (!next.startsWith('/')) throw fail('bad_request', 'Not the full path of an existing folder.')
      dir = next
      changed()
    },
  }
}
