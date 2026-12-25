import type { KnowledgeSentence, KnowledgeSpot } from '@pitter/protocol'
import type { Hit } from './index-db.js'
import { lastMark } from './marks.js'

/** AI가 낸 문장. n은 보낸 조각의 번호(1부터)다. */
export type Claim = { text: string; quotes: { n: number; text: string }[] }

/** 이보다 짧은 구절은 어디에나 있을 수 있어 근거로 보지 않는다. */
const QUOTE_MIN = 8

/** 구절이 그 번호의 조각에 정말 있는지 본다. 문장이 구절을 옳게 해석했는지는 확인하지 못한다. */
export function checkQuotes(claims: Claim[], hits: Hit[]): KnowledgeSentence[] {
  const flat = hits.map((hit) => squeeze(hit.text))
  return claims.map(({ text, quotes }) => {
    const found = quotes.map((quote) => {
      const spot = find(quote.text, hits[quote.n - 1], flat[quote.n - 1])
      return { text: quote.text, ...(spot ? { spot } : {}) }
    })
    return { text, quotes: found, checked: found.length > 0 && found.every((q) => 'spot' in q) }
  })
}

/** PDF의 줄바꿈과 빈칸은 믿을 수 없어 모두 빼고 견준다. at은 남은 글자의 원래 자리다. */
function squeeze(text: string): { text: string; at: number[] } {
  const at: number[] = []
  let out = ''
  for (let i = 0; i < text.length; i++)
    if (!/\s/.test(text[i]!)) {
      out += text[i]
      at.push(i)
    }
  return { text: out, at }
}

function find(quote: string, hit?: Hit, flat?: ReturnType<typeof squeeze>): KnowledgeSpot | undefined {
  const wanted = squeeze(quote.normalize('NFC')).text
  if (!hit || !flat || wanted.length < QUOTE_MIN) return undefined
  const from = flat.text.indexOf(wanted)
  if (from < 0) return undefined
  const start = flat.at[from]!
  const end = flat.at[from + wanted.length - 1]! + 1
  // 조각 하나에 여러 행이 들어 있다. 구절 바로 앞의 표시가 그 행이다.
  const row = hit.row === undefined ? undefined : (lastMark(hit.text.slice(0, start), 'row') ?? hit.row)
  return {
    sourceId: hit.sourceId,
    start: hit.start + start,
    end: hit.start + end,
    ...(hit.page === undefined ? {} : { page: hit.page }),
    ...(row === undefined ? {} : { row }),
  }
}
