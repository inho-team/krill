// Measures how many more missed questions are found with search terms Claude makes anew, when there are many unrelated articles.
// Run `questions.mts <corpus.json>` first to make /tmp/pitter-k1-eval/big.
// Run: npx tsx spikes/knowledge-k1/retry.mts [--claude]  (without --claude it only shows the missed questions. Up to 10 Claude runs)
// The terms received are kept in /tmp/pitter-k1-eval/words.json. If it exists, Claude is not called again.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { chat } from '../../packages/server/src/channels/channel-chat.js'
import { KnowledgeFolder } from '../../packages/server/src/knowledge/folder.js'
import { KnowledgeIndex } from '../../packages/server/src/knowledge/index-client.js'
import { readWords, wordsPrompt } from '../../packages/server/src/knowledge/prompt.js'

const RUNS = 10
const LIMIT = 12
const root = '/tmp/pitter-k1-eval'
const { questions } = JSON.parse(readFileSync(new URL('questions.json', import.meta.url), 'utf8')) as {
  questions: { ask: string; in: string; answer: string[] }[]
}
const folder = new KnowledgeFolder(`${root}/big`)
await folder.load()
const topicId = folder.topics()[0]!.id
const index = new KnowledgeIndex({
  folder,
  worker: fileURLToPath(new URL('../../packages/server/src/knowledge/index-worker.ts', import.meta.url)),
  file: `${root}/big.db`,
  log: console.log,
  execArgv: ['--import', 'tsx'],
})
await index.sync()
const flat = (text: string) => text.normalize('NFC').replace(/\s/g, '')
const place = async (words: string, answer: string[], limit = LIMIT) =>
  (await index.forAi(words, topicId, limit)).findIndex((h) => answer.some((a) => flat(h.text).includes(flat(a)))) + 1

// The same 50 titles as ask.ts.
const titles = folder
  .current(topicId)
  .filter((s) => s.status === 'ready' && folder.sendable(s))
  .map((s) => s.title)
console.log(`${titles.length} sources. First 20 of the titles sent:`, titles.slice(0, 20))

const missed: typeof questions = []
for (const q of questions) if (!(await place(q.ask, q.answer))) missed.push(q)
console.log(`found at first ${questions.length - missed.length}/${questions.length}`)

const file = `${root}/words.json`
const saved = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Record<string, string[]>) : {}
let runs = 0
let found = 0
for (const q of missed) {
  // Rank in the first search. Looks up to the 1,000th.
  const before = await place(q.ask, q.answer, 1000)
  if (!saved[q.ask] && process.argv.includes('--claude') && runs < RUNS) {
    runs++
    const prompt = wordsPrompt(q.ask, [], titles.slice(0, 50))
    saved[q.ask] = readWords(await chat({ engine: 'claude' }, '', prompt, AbortSignal.timeout(175_000)))
    writeFileSync(file, JSON.stringify(saved, null, 2))
  }
  const words = saved[q.ask]
  const after = words && (await place(words.join(' '), q.answer))
  if (after) found++
  const deep = words && !after ? await place(words.join(' '), q.answer, 1000) : undefined
  console.log(`\n[${q.in}] ${q.ask}\n  with the question ${before || 'beyond 1000'}, ${words ? "with search terms" : "no search terms"} ${after || `not found (${deep || 'beyond 1000'})`}`)
  if (words) console.log('  ', words.join(' · '))
}
console.log(`\nClaude runs: ${runs}. Also found ${found}/${missed.length}, in total ${questions.length - missed.length + found}/${questions.length}`)
await index.close()
