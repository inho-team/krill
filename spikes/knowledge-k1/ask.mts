// Asks real Claude with public sources. Uses the product code as is. Run questions.mts first to download the sources.
// Run: npx tsx spikes/knowledge-k1/ask.mts (stops at 5 Claude runs in total)
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chat } from '../../packages/server/src/channels/channel-chat.js'
import { KnowledgeAsker } from '../../packages/server/src/knowledge/ask.js'
import { KnowledgeFolder } from '../../packages/server/src/knowledge/folder.js'
import { KnowledgeIndex } from '../../packages/server/src/knowledge/index-client.js'
import { openStore } from '../../packages/server/src/storage/store.js'

const RUNS = 5
const QUESTIONS = [
  '쿠버네티스 디플로이먼트를 쓰면 한 달 요금이 얼마야?', // not in the sources
  '커넥션 풀 크기는 기본이 몇 개야?', // a question that two-letter search missed
  '옛날 버전은 몇 개까지 남겨 둬?',
]
const root = '/tmp/pitter-k1-eval'
const folder = new KnowledgeFolder(`${root}/small`)
await folder.load()
const topicId = folder.topics()[0]!.id
const index = new KnowledgeIndex({
  folder,
  worker: fileURLToPath(new URL('../../packages/server/src/knowledge/index-worker.ts', import.meta.url)),
  file: `${root}/small.db`,
  log: console.log,
  execArgv: ['--import', 'tsx'],
})
await index.sync()
const store = openStore(mkdtempSync(join(tmpdir(), 'pitter-k1-ask-')))
let runs = 0
const asker = new KnowledgeAsker({
  folder,
  index,
  store,
  run: async (prompt, signal) => {
    if (runs >= RUNS) throw new Error('all runs are used up')
    runs++
    const began = Date.now()
    const out = await chat({ engine: 'claude' }, '', prompt, signal)
    console.log(`  run ${runs}: sent ${prompt.length} characters, ${((Date.now() - began) / 1000).toFixed(1)} s`)
    if (out.includes('"words"')) console.log('  search terms:', out)
    return out
  },
  onChange: () => {},
  log: console.log,
})
for (const question of QUESTIONS) {
  if (runs >= RUNS) break
  console.log(`\nQuestion: ${question}`)
  const { id } = asker.ask({ topicId, question })
  await asker.idle()
  const a = asker.get(id)
  console.log(`  ${a.status} ${a.error ?? ''} notFound=${a.notFound} sources sent: ${a.sent.length}`)
  for (const s of a.sentences) {
    console.log(`  [${s.checked ? 'verified' : 'not verified'}] ${s.text}`)
    for (const q of s.quotes) console.log(`      ${q.spot ? folder.source(q.spot.sourceId).title : 'none'}: ${q.text}`)
  }
  if (a.missing) console.log('  not in the sources:', a.missing)
}
await index.close()
store.close()
