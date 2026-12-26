// 시험용 서버의 지식. 읽기, 색인, 검색은 진짜 서버의 것이고 폴더는 임시 폴더, AI는 가짜다.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { KnowledgeSource, KnowledgeTopic } from '@pitter/protocol'
import { nodeReader } from '../../../packages/server/test/node-reader.js'

const server = (path: string) => fileURLToPath(new URL(`../../../packages/server/${path}`, import.meta.url))

/** 답까지 걸리는 시간. 그 사이 앱을 내렸다 돌아오거나 그만두기를 누를 수 있다. '천천히'가 든 질문은 30초다. */
const ANSWER_MS = 4000
const SLOW_MS = 30_000

/**
 * 받은 조각에서 질문의 낱말이 가장 많이 든 두 줄을 그대로 인용한다. 마지막 문장은 원문에 없는 구절을 인용해
 * '근거 확인 안 됨'이 보이게 한다. '없는'이 든 질문에는 찾지 못했다고 답한다.
 */
async function fakeAi(prompt: string, signal: AbortSignal): Promise<string> {
  const question = /^질문: (.*)$/m.exec(prompt.slice(prompt.lastIndexOf('\n질문: ') + 1))?.[1] ?? ''
  await new Promise<void>((done, fail) => {
    const timer = setTimeout(done, question.includes('천천히') ? SLOW_MS : ANSWER_MS)
    signal.addEventListener('abort', () => (clearTimeout(timer), fail(new Error('그만두었다'))))
  })
  if (prompt.includes('{"words":["낱말"]}')) return '{"words":[]}'
  if (question.includes('없는')) return '{"sentences":[],"missing":""}'
  const words = question.split(/\s+/).map((w) => w.slice(0, 2))
  const lines = [...prompt.matchAll(/\[\[조각 (\d+)\]\]\n제목: .*\n\n([\s\S]*?)\n\[\[조각 \1 끝\]\]/g)].flatMap((m) =>
    m[2]!
      .split('\n')
      .filter((x) => x.length >= 10 && !/^(#|\||<!--)/.test(x))
      .map((text) => ({
        n: Number(m[1]),
        text: text.slice(0, 200),
        hits: words.filter((w) => text.includes(w)).length,
      })),
  )
  const best = lines.sort((a, b) => b.hits - a.hits).slice(0, 2)
  return JSON.stringify({
    sentences: [
      ...best.map(({ n, text }) => ({ text: `자료에는 **이렇게** 적혀 있어요: ${text}`, quotes: [{ n, text }] })),
      { text: '이 문장의 근거는 원문에 없어요.', quotes: [{ n: 1, text: '시험용 서버가 지어낸 구절이에요.' }] },
    ],
    missing: '시험용 서버라 나머지는 답하지 않아요.',
  })
}

export const fakeKnowledge = (home: string) => ({
  dir: join(home, 'Pitter Knowledge'),
  reader: server('src/knowledge/reader/main.ts'),
  indexWorker: server('src/knowledge/index-worker.ts'),
  spawnReader: nodeReader,
  execArgv: ['--import', 'tsx'],
  ai: fakeAi,
})

const GUIDE = `# 마을 도서관 안내

이 글은 시험하려고 지어낸 안내문이다. [도서관 누리집](https://example.com/library)에서 바뀐 내용을 확인한다.

## 빌리기

1. 책은 한 번에 **다섯 권**까지 빌린다.
2. 빌리는 기간은 14일이고, 기다리는 사람이 없으면 7일을 한 번 늘린다.
3. 늦게 돌려주면 늦은 날만큼 새로 빌릴 수 없다.

## 여는 시각

| 요일 | 여는 시각 | 비고 |
| --- | --- | --- |
| 평일 | 09:00–20:00 | 어린이실은 18:00까지 |
| 토요일 | 10:00–15:00 | |
| 일요일 | 쉰다 | |

\`\`\`sh
library renew --days 7
\`\`\`
`
/** 앞부분 더 보기와 긴 목록을 볼 만큼 긴 글. */
const LONG = `# 정원 일지\n\n${Array.from(
  { length: 400 },
  (_, i) =>
    `${i + 1}번째 날. ${i === 249 ? '수국의 가지는 꽃이 진 뒤 바로 자른다. 늦게 자르면 이듬해 꽃이 줄어든다.' : `흙의 습기를 재고 잎의 색을 적었다. ${'물은 아침에 주고 낮에는 그늘을 만들어 주었다. '.repeat((i % 4) + 1)}`}`,
).join('\n\n')}\n`
const TERMS = `용어,뜻,비고\n대출,책을 빌리는 일,"회원만, 한 번에 다섯 권"\n연장,빌리는 기간을 늘리는 일,한 번만\n연체,기한이 지난 일,\n`

type Call = <T>(method: string, path: string, body?: unknown) => Promise<T>
type Upload = (name: string, bytes: Uint8Array) => Promise<string>

const PDFS = ['korean.pdf', 'scan.pdf']

/** 지어낸 자료로 주제 둘을 채운다. PDF는 서버 시험에 쓰는 직접 만든 파일이다. */
export async function seedKnowledge(call: Call, upload: Upload): Promise<void> {
  const make = async (name: string, kind: KnowledgeTopic['kind']) =>
    (await call<{ topic: KnowledgeTopic }>('POST', '/knowledge/topics', { name, kind })).topic.id
  const add = async (topic: string, name: string, bytes: Uint8Array) => {
    const file = await upload(name, bytes)
    await call<{ source: KnowledgeSource }>('POST', `/knowledge/topics/${topic}/sources`, { kind: 'file', file })
  }
  const text = (s: string) => new TextEncoder().encode(s)
  const study = await make('도서관과 정원', 'study')
  await add(study, '도서관 안내.md', text(GUIDE))
  await add(study, '정원 일지.txt', text(LONG))
  await add(study, '용어.csv', text(TERMS))
  for (const name of PDFS) await add(study, name, readFileSync(server(`test/knowledge-pdf/${name}`)))
  await add(
    await make('결제 업무', 'work'),
    '환불 규정.txt',
    text('환불은 결제한 날부터 7일 안에 신청한다. 시험하려고 지어낸 규정이다.'),
  )
}
