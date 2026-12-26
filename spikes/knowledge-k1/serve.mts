// Starts the server with a temporary folder and a temporary DB, and checks real Claude's answers and quotations through the API the screen uses.
// Run: npx tsx spikes/knowledge-k1/serve.mts (run questions.mts first. Up to 5 Claude runs in total)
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
const dir = join(base, 'Knowledge')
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
    console.log(`\nQuestion: ${question}\n  ${answer.status} ${answer.error ?? ''} ${seconds} s, sources sent: ${answer.sent.length}`)
    for (const s of answer.sentences) {
      console.log(`  [${s.checked ? 'verified' : 'not verified'}] ${s.text}`)
      for (const q of s.quotes) {
        if (!q.spot) console.log(`      not in the original: ${q.text}`)
        else {
          const { sourceId, start, end, page } = q.spot
          const at = `/topics/${topicId}/sources/${sourceId}`
          const { text } = await api<KnowledgeText>('GET', `${at}/text?start=${start}&end=${end}`)
          const same = text.replace(/\s/g, '') === q.text.normalize('NFC').replace(/\s/g, '')
          console.log(`      ${same ? 'same as the original' : 'differs from the original'}${page ? ` page ${page}` : ''}: ${text.replace(/\s+/g, ' ')}`)
        }
      }
    }
    if (answer.missing) console.log('  not in the sources:', answer.missing)
    return answer
  }
  return { ask, close: () => server.close() }
}

// The first question uses the run set by the server (index.ts) as is. It is three at most.
const wired = await open()
const first = await wired.ask('파드 템플릿을 고치면 돌고 있는 파드도 바뀌어?')
await wired.close()

// The rest stop at two. The earlier conversation continues even after the server restarts.
let runs = 0
const counted = await open(async (prompt, signal) => {
  if (++runs > 2) throw new Error('all runs are used up')
  return chat({ engine: 'claude' }, '', prompt, signal)
})
await counted.ask('그럼 새 템플릿은 어떻게 적용돼?', first.threadId)
await counted.ask('정책 전문사서가 되려면 경력이 얼마나 필요해?')
console.log(`\nruns counted: ${runs} (without the first question)`)
await counted.close()
