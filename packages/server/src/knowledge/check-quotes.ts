import type { KnowledgeSentence, KnowledgeSpot } from '@pitter/protocol'
import type { Hit } from './index-db.js'
import { lastMark } from './marks.js'

/** A sentence given by the AI. n is the number of the excerpt sent (from 1). */
export type Claim = { text: string; quotes: { n: number; text: string }[] }

/** A shorter quote could be anywhere, so it does not count as evidence. */
const QUOTE_MIN = 8

/** Checks whether the quote is really in the excerpt with that number. It cannot check whether the sentence interprets the quote correctly. */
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

/** Line breaks and spaces in a PDF cannot be trusted, so all are removed before comparing. at is the original position of the remaining characters. */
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
  // One excerpt holds several rows. The mark right before the quote is its row.
  const row = hit.row === undefined ? undefined : (lastMark(hit.text.slice(0, start), 'row') ?? hit.row)
  return {
    sourceId: hit.sourceId,
    start: hit.start + start,
    end: hit.start + end,
    ...(hit.page === undefined ? {} : { page: hit.page }),
    ...(row === undefined ? {} : { row }),
  }
}
