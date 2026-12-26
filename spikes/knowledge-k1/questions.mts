// Measures with 30 test questions whether the answer passage is in the first 12. Uses the product code as is.
// Run: npx tsx spikes/knowledge-k1/questions.mts [corpus.json with wiki articles to add]
// Downloaded sources are kept in /tmp/pitter-k1-eval and used again.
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
const topic = folder.topics()[0] ?? (await folder.createTopic({ name: 'Test', kind: 'study' }))
const execArgv = ['--import', 'tsx']
const intake = new KnowledgeIntake({
  folder,
  reader: new SourceReader({ file: server('reader/main.ts'), execArgv }),
  onRead: ({ source }) => source.reason && console.log('could not read', source.url ?? source.title, source.reason),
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
console.log(`${folder.current().length} sources, index ${Math.round(performance.now() - began)}ms`)

// First see that the answers are really in the sources. If a web article changed, the questions must be rewritten.
const flat = (text: string) => text.normalize('NFC').replace(/\s/g, '')
const all = flat((await Promise.all(folder.current().map((s) => folder.text(s.id)))).join('\n'))
for (const q of questions) for (const a of q.answer) if (!all.includes(flat(a))) throw new Error(`answer not in the sources: ${a}`)

let found = 0
let own = 0
const times: number[] = []
for (const q of questions) {
  const start = performance.now()
  const hits = await index.forAi(q.ask, topic.id, LIMIT)
  times.push(performance.now() - start)
  // If an answer lies on a passage boundary, containing only the first half does not count either.
  const at = hits.findIndex((h) => q.answer.some((a) => flat(h.text).includes(flat(a))))
  if (at >= 0) found++
  if (at >= 0 && q.own) own++
  console.log(at >= 0 ? `found at ${String(at + 1).padStart(2)}` : 'not found  ', `[${q.in}]`, q.ask)
}
times.sort((a, b) => a - b)
console.log(`found ${found}/${questions.length}, reworded questions ${own}/${questions.filter((q) => q.own).length}`)
console.log(`median ${times[times.length >> 1]!.toFixed(1)}ms, max ${times.at(-1)!.toFixed(1)}ms`)
await index.close()
