// 서버를 임시 폴더와 임시 DB로 띄우고, 화면이 쓰는 API로 실제 Claude의 답과 인용을 확인한다.
// 실행: npx tsx spikes/knowledge-k1/serve.mts (questions.mts를 먼저 돌린다. Claude는 모두 합쳐 5번까지)
import { cpSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { KnowledgeAnswer, KnowledgeSnapshot, KnowledgeText } from '../../packages/protocol/src/index.js'
import { chat } from '../../packages/server/src/channels/channel-chat.js'
import { startPitterServer } from '../../packages/server/src/index.js'
import type { AiRun } from '../../packages/server/src/knowledge/ask.js'
import { fakeOrca } from '../../packages/server/test/fake-orca.js'

const base = mkdtempSync(join(tmpdir(), 'pitter-k1-serve-'))
const dir = join(base, '지식')
cpSync('/tmp/pitter-k1-eval/small', dir, { recursive: true })
const src = (path: string) => fileURLToPath(new URL(`../../packages/server/src/knowledge/${path}`, import.meta.url))
const dataDir = join(base, 'data')

async function open(ai?: AiRun) {
  const server = await startPitterServer({
    dataDir,
    sessionToken: 'spike',
    port: 0,
    externalPort: 0,
    cloudflarePort: 0,
    cliPort: 0,
    tailscale: null,
    orca: fakeOrca().deps,
    log: (line) => line.includes('knowledge') && console.log(line),
    knowledge: {
      dir,
      reader: src('reader/main.ts'),
      indexWorker: src('index-worker.ts'),
      execArgv: ['--import', 'tsx'],
      ...(ai ? { ai } : {}),
    },
  })
  const api = async <T,>(method: string, path: string, body?: object): Promise<T> => {
    const r = await fetch(`${server.url}/api/v1/knowledge${path}`, {
      method,
      headers: { authorization: 'Bearer spike', 'content-type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text()}`)
    return (await r.json()) as T
  }
  await api('POST', '/reindex')
  const topicId = (await api<KnowledgeSnapshot>('GET', '')).topics[0]!.id
  const ask = async (question: string, threadId?: string) => {
    let { answer } = await api<{ answer: KnowledgeAnswer }>('POST', '/ask', { topicId, question, threadId })
    while (answer.status === 'running') {
      await new Promise((r) => setTimeout(r, 200))
      ;({ answer } = await api<{ answer: KnowledgeAnswer }>('GET', `/answers/${answer.id}`))
    }
    const seconds = ((answer.endedAt! - answer.createdAt) / 1000).toFixed(1)
    console.log(`\n질문: ${question}\n  ${answer.status} ${answer.error ?? ''} ${seconds}초, 보낸 자료 ${answer.sent.length}개`)
    for (const s of answer.sentences) {
      console.log(`  [${s.checked ? '확인' : '근거 확인 안 됨'}] ${s.text}`)
      for (const q of s.quotes) {
        if (!q.spot) console.log(`      원문에 없음: ${q.text}`)
        else {
          const { sourceId, start, end, page } = q.spot
          const at = `/topics/${topicId}/sources/${sourceId}`
          const { text } = await api<KnowledgeText>('GET', `${at}/text?start=${start}&end=${end}`)
          const same = text.replace(/\s/g, '') === q.text.normalize('NFC').replace(/\s/g, '')
          console.log(`      ${same ? '원문과 같음' : '원문과 다름'}${page ? ` ${page}쪽` : ''}: ${text.replace(/\s+/g, ' ')}`)
        }
      }
    }
    if (answer.missing) console.log('  자료에 없는 것:', answer.missing)
    return answer
  }
  return { ask, close: () => server.close() }
}

// 첫 질문은 서버가 정한 실행(index.ts)을 그대로 쓴다. 많아야 세 번이다.
const wired = await open()
const first = await wired.ask('파드 템플릿을 고치면 돌고 있는 파드도 바뀌어?')
await wired.close()

// 나머지는 두 번에서 멈춘다. 서버를 다시 켠 뒤에도 앞의 대화를 잇는다.
let runs = 0
const counted = await open(async (prompt, signal) => {
  if (++runs > 2) throw new Error('실행 횟수를 다 썼다')
  return chat({ engine: 'claude' }, '', prompt, signal)
})
await counted.ask('그럼 새 템플릿은 어떻게 적용돼?', first.threadId)
await counted.ask('정책 전문사서가 되려면 경력이 얼마나 필요해?')
console.log(`\n센 실행 ${runs}번(첫 질문은 빼고)`)
await counted.close()
