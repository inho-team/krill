// 공개 자료로 실제 Claude에 묻는다. 제품 코드를 그대로 쓴다. 먼저 questions.mts를 돌려 자료를 받아 둔다.
// 실행: npx tsx spikes/knowledge-k1/ask.mts (Claude 실행은 모두 합쳐 5번에서 멈춘다)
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
  '쿠버네티스 디플로이먼트를 쓰면 한 달 요금이 얼마야?', // 자료에 없는 것
  '커넥션 풀 크기는 기본이 몇 개야?', // 두 글자 검색이 놓친 질문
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
    if (runs >= RUNS) throw new Error('실행 횟수를 다 썼다')
    runs++
    const began = Date.now()
    const out = await chat({ engine: 'claude', model: null }, '', prompt, signal)
    console.log(`  실행 ${runs}: 보낸 글 ${prompt.length}자, ${((Date.now() - began) / 1000).toFixed(1)}초`)
    if (out.includes('"words"')) console.log('  찾을 말:', out)
    return out
  },
  onChange: () => {},
  log: console.log,
})
for (const question of QUESTIONS) {
  if (runs >= RUNS) break
  console.log(`\n질문: ${question}`)
  const { id } = asker.ask({ topicId, question })
  await asker.idle()
  const a = asker.get(id)
  console.log(`  ${a.status} ${a.error ?? ''} 찾지 못함=${a.notFound} 보낸 자료 ${a.sent.length}개`)
  for (const s of a.sentences) {
    console.log(`  [${s.checked ? '확인' : '근거 확인 안 됨'}] ${s.text}`)
    for (const q of s.quotes) console.log(`      ${q.spot ? folder.source(q.spot.sourceId).title : '없음'}: ${q.text}`)
  }
  if (a.missing) console.log('  자료에 없는 것:', a.missing)
}
await index.close()
store.close()
