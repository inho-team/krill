// 관계없는 글이 많을 때, 놓친 질문을 Claude가 다시 만든 찾을 말로 얼마나 더 찾는지 잰다.
// 먼저 `questions.mts <corpus.json>`을 돌려 /tmp/pitter-k1-eval/big을 만들어 둔다.
// 실행: npx tsx spikes/knowledge-k1/retry.mts [--claude]  (--claude가 없으면 놓친 질문만 보인다. Claude는 10번까지)
// 받은 말은 /tmp/pitter-k1-eval/words.json에 남긴다. 있으면 다시 부르지 않는다.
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

// ask.ts와 같은 제목 50개.
const titles = folder
  .current(topicId)
  .filter((s) => s.status === 'ready' && folder.sendable(s))
  .map((s) => s.title)
console.log(`자료 ${titles.length}개. 보내는 제목의 앞 20개:`, titles.slice(0, 20))

const missed: typeof questions = []
for (const q of questions) if (!(await place(q.ask, q.answer))) missed.push(q)
console.log(`처음에 찾음 ${questions.length - missed.length}/${questions.length}`)

const file = `${root}/words.json`
const saved = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Record<string, string[]>) : {}
let runs = 0
let found = 0
for (const q of missed) {
  // 처음 찾은 순위. 1,000번째까지 본다.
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
  console.log(`\n[${q.in}] ${q.ask}\n  질문으로 ${before || '1000위 밖'}, ${words ? "찾을 말로" : "찾을 말 없음"} ${after || `못 찾음(${deep || '1000위 밖'})`}`)
  if (words) console.log('  ', words.join(' · '))
}
console.log(`\nClaude ${runs}번. 더 찾음 ${found}/${missed.length}, 합쳐서 ${questions.length - missed.length + found}/${questions.length}`)
await index.close()
