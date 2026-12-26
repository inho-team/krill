import { sections, type MarkKind } from './marks.js'

/** One excerpt. start and end are positions in `text.md`. */
export type Chunk = { start: number; end: number; page?: number; row?: number }

const SIZE = 800
/** Only CSV rows longer than this are split. */
const ROW_MAX = 4000

/** Splits into excerpts for searching and sending to AI. Never crosses a page, and never splits a CSV row. */
export function chunksOf(text: string, marks: MarkKind | undefined): Chunk[] {
  const found = sections(text, marks)
  if (marks === 'row') return rowChunks(text, found)
  return found.flatMap(({ start, end, n }) =>
    split(text, start, end, SIZE).map((c) => ({ ...c, ...(n === undefined ? {} : { page: n }) })),
  )
}

/** Groups consecutive rows up to SIZE. */
function rowChunks(text: string, rows: ReturnType<typeof sections>): Chunk[] {
  const chunks: Chunk[] = []
  for (const { start, end, n } of rows) {
    const last = chunks.at(-1)
    if (last && end - last.start <= SIZE) last.end = trimEnd(text, start, end)
    else chunks.push(...split(text, start, end, ROW_MAX).map((c) => ({ ...c, row: n! })))
  }
  return chunks
}

/** Looks for a split point in the order paragraph, line, sentence, word. */
function split(text: string, from: number, to: number, size: number): Chunk[] {
  const chunks: Chunk[] = []
  let start = skipSpace(text, from, to)
  while (start < to) {
    const cut = to - start <= size ? to : start + cutAt(text.slice(start, start + size))
    const end = trimEnd(text, start, cut)
    if (end > start) chunks.push({ start, end })
    start = skipSpace(text, cut, to)
  }
  return chunks
}

function cutAt(part: string): number {
  // Look only in the second half, so no excerpt is too short.
  const half = part.length >> 1
  for (const mark of ['\n\n', '\n', '. ', ' ']) {
    const at = part.lastIndexOf(mark)
    if (at >= half) return at + mark.length
  }
  // Do not split in the middle of a character such as an emoji.
  return /[\uD800-\uDBFF]$/.test(part) ? part.length - 1 : part.length
}

function skipSpace(text: string, at: number, to: number): number {
  while (at < to && /\s/.test(text[at]!)) at++
  return at
}

function trimEnd(text: string, from: number, at: number): number {
  while (at > from && /\s/.test(text[at - 1]!)) at--
  return at
}
