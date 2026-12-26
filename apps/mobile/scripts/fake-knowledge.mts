// The test server's knowledge. Reading, indexing and search are the real server's; the folder is temporary and the AI is fake.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { KnowledgeSource, KnowledgeTopic } from '@pitter/protocol'
import { nodeReader } from '../../../packages/server/test/node-reader.js'

const server = (path: string) => fileURLToPath(new URL(`../../../packages/server/${path}`, import.meta.url))

/** How long an answer takes. Meanwhile, the app can be left and reopened, or stop can be pressed. A question containing 'slowly' takes 30 seconds. */
const ANSWER_MS = 4000
const SLOW_MS = 30_000

/**
 * Quotes as is the two lines from the received chunks that contain the most words of the question. The last sentence quotes a phrase
 * that is not in the original, so the unconfirmed-source mark shows. To a question containing 'missing', it answers that nothing was found.
 */
async function fakeAi(prompt: string, signal: AbortSignal): Promise<string> {
  // The server's prompt is moving from Korean to English. Read both forms.
  const question = [...prompt.matchAll(/^(?:Question|질문): (.*)$/gm)].at(-1)?.[1] ?? ''
  await new Promise<void>((done, fail) => {
    const timer = setTimeout(done, question.includes('slowly') ? SLOW_MS : ANSWER_MS)
    signal.addEventListener('abort', () => (clearTimeout(timer), fail(new Error('stopped'))))
  })
  if (/\{"words":\["(?:word|낱말)"\]\}/.test(prompt)) return '{"words":[]}'
  if (question.includes('missing')) return '{"sentences":[],"missing":""}'
  const words = question.split(/\s+/).map((w) => w.slice(0, 2))
  const lines = [
    ...prompt.matchAll(
      /\[\[(?:Excerpt|조각) (\d+)\]\]\n(?:Title|제목): .*\n\n([\s\S]*?)\n\[\[(?:Excerpt|조각) \1 (?:end|끝)\]\]/g,
    ),
  ].flatMap((m) =>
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
      ...best.map(({ n, text }) => ({ text: `The source says **this**: ${text}`, quotes: [{ n, text }] })),
      {
        text: 'The original has no basis for this sentence.',
        quotes: [{ n: 1, text: 'This phrase was made up by the test server.' }],
      },
    ],
    missing: 'This is a test server, so the rest is not answered.',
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

const GUIDE = `# Village Library Guide

This guide was made up for testing. Check the [library website](https://example.com/library) for changes.

## Borrowing

1. You can borrow up to **five books** at a time.
2. The loan period is 14 days, and it can be extended once by 7 days if nobody is waiting.
3. If you return a book late, you cannot borrow again for as many days as it was late.

## Opening hours

| Day | Opening hours | Notes |
| --- | --- | --- |
| Weekdays | 09:00–20:00 | Children's room until 18:00 |
| Saturday | 10:00–15:00 | |
| Sunday | Closed | |

\`\`\`sh
library renew --days 7
\`\`\`
`
/** Text long enough to try showing more of the beginning and long lists. */
const LONG = `# Garden Journal\n\n${Array.from(
  { length: 400 },
  (_, i) =>
    `Day ${i + 1}. ${i === 249 ? 'Prune hydrangea branches right after the flowers fade. Pruning late means fewer flowers the next year.' : `Measured the soil moisture and noted the color of the leaves. ${'Watered in the morning and made shade during the day. '.repeat((i % 4) + 1)}`}`,
).join('\n\n')}\n`
const TERMS = `Term,Meaning,Notes\nLoan,Borrowing a book,"Members only, five books at a time"\nExtension,Lengthening the loan period,Only once\nOverdue,Past the due date,\n`

type Call = <T>(method: string, path: string, body?: unknown) => Promise<T>
type Upload = (name: string, bytes: Uint8Array) => Promise<string>

const PDFS = ['korean.pdf', 'scan.pdf']

/** Fills two topics with made-up sources. The PDFs are files made by hand for the server tests. */
export async function seedKnowledge(call: Call, upload: Upload): Promise<void> {
  const make = async (name: string, kind: KnowledgeTopic['kind']) =>
    (await call<{ topic: KnowledgeTopic }>('POST', '/knowledge/topics', { name, kind })).topic.id
  const add = async (topic: string, name: string, bytes: Uint8Array) => {
    const file = await upload(name, bytes)
    await call<{ source: KnowledgeSource }>('POST', `/knowledge/topics/${topic}/sources`, { kind: 'file', file })
  }
  const text = (s: string) => new TextEncoder().encode(s)
  const study = await make('Library and garden', 'study')
  await add(study, 'Library guide.md', text(GUIDE))
  await add(study, 'Garden journal.txt', text(LONG))
  await add(study, 'Terms.csv', text(TERMS))
  for (const name of PDFS) await add(study, name, readFileSync(server(`test/knowledge-pdf/${name}`)))
  await add(
    await make('Payments', 'work'),
    'Refund policy.txt',
    text('Request a refund within 7 days of the payment date. This policy was made up for testing.'),
  )
}
