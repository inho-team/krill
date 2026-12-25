// 시험 질문 30개로 정답 조각이 앞의 12개에 드는지 잰다. 제품 코드를 그대로 쓴다.
// 실행: npx tsx spikes/knowledge-k1/questions.mts [위키 글을 더할 corpus.json]
// 받은 자료는 /tmp/pitter-k1-eval에 두고 다시 쓴다.
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { KnowledgeFolder } from '../../packages/server/src/knowledge/folder.js'
import { KnowledgeIndex } from '../../packages/server/src/knowledge/index-client.js'
import { KnowledgeIntake } from '../../packages/server/src/knowledge/intake.js'
import { SourceReader } from '../../packages/server/src/knowledge/reader-process.js'

const LIMIT = 12
const root = '/tmp/pitter-k1-eval'
const server = (path: string) => fileURLToPath(new URL(`../../packages/server/src/knowledge/${path}`, import.meta.url))
const { documents, questions } = JSON.parse(readFileSync(new URL('questions.json', import.meta.url), 'utf8')) as {
  documents: Record<string, string>
  questions: { ask: string; in: string; own: boolean; answer: string[] }[]
}

const folder = new KnowledgeFolder(`${root}/${process.argv[2] ? 'big' : 'small'}`)
await folder.load()
const topic = folder.topics()[0] ?? (await folder.createTopic({ name: '시험', kind: 'study' }))
const execArgv = ['--import', 'tsx']
const intake = new KnowledgeIntake({
  folder,
  reader: new SourceReader({ file: server('reader/main.ts'), execArgv }),
  onRead: ({ source }) => source.reason && console.log('읽지 못함', source.url ?? source.title, source.reason),
  log: console.log,
})
const has = (test: (s: { url?: string; title: string }) => boolean) =>
  folder.current(topic.id).some((s) => s.status === 'ready' && test(s))
for (const url of Object.values(documents))
  if (!has((s) => s.url === url)) await intake.add({ topicId: topic.id, kind: 'web', title: url, url })
await intake.idle()
const extra = process.argv[2]
if (extra && existsSync(extra))
  for (const { title, text } of JSON.parse(readFileSync(extra, 'utf8')) as { title: string; text: string }[])
    if (!has((s) => s.title === title)) {
      const bytes = Buffer.from(text)
      const { source, duplicate } = await folder.add({
        topicId: topic.id,
        kind: 'text',
        title,
        original: { bytes, ext: 'txt' },
      })
      if (!duplicate) await folder.finish(source.id, { text })
    }

const index = new KnowledgeIndex({
  folder,
  worker: server('index-worker.ts'),
  file: `${root}/${extra ? 'big' : 'small'}.db`,
  log: console.log,
  execArgv,
})
const began = performance.now()
await index.rebuild()
console.log(`자료 ${folder.current().length}개, 색인 ${Math.round(performance.now() - began)}ms`)

// 정답이 자료에 정말 있는지 먼저 본다. 웹 글이 바뀌었으면 질문을 다시 써야 한다.
const flat = (text: string) => text.normalize('NFC').replace(/\s/g, '')
const all = flat((await Promise.all(folder.current().map((s) => folder.text(s.id)))).join('\n'))
for (const q of questions) for (const a of q.answer) if (!all.includes(flat(a))) throw new Error(`자료에 없는 정답: ${a}`)

let found = 0
let own = 0
const times: number[] = []
for (const q of questions) {
  const start = performance.now()
  const hits = await index.forAi(q.ask, topic.id, LIMIT)
  times.push(performance.now() - start)
  // 정답이 조각의 경계에 걸리면 앞 절반이 든 것도 인정하지 않는다.
  const at = hits.findIndex((h) => q.answer.some((a) => flat(h.text).includes(flat(a))))
  if (at >= 0) found++
  if (at >= 0 && q.own) own++
  console.log(at >= 0 ? `찾음 ${String(at + 1).padStart(2)}번째` : '못 찾음    ', `[${q.in}]`, q.ask)
}
times.sort((a, b) => a - b)
console.log(`찾음 ${found}/${questions.length}, 말을 바꾼 질문 ${own}/${questions.filter((q) => q.own).length}`)
console.log(`가운데값 ${times[times.length >> 1]!.toFixed(1)}ms, 최대 ${times.at(-1)!.toFixed(1)}ms`)
await index.close()
