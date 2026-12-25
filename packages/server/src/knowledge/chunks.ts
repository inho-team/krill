import { sections, type MarkKind } from './marks.js'

/** 조각 하나. start와 end는 `text.md`에서의 자리다. */
export type Chunk = { start: number; end: number; page?: number; row?: number }

const SIZE = 800
/** 이보다 긴 CSV 행만 가른다. */
const ROW_MAX = 4000

/** 찾고 AI에 보낼 조각으로 나눈다. 쪽을 넘지 않고, CSV는 행을 가르지 않는다. */
export function chunksOf(text: string, marks: MarkKind | undefined): Chunk[] {
  const found = sections(text, marks)
  if (marks === 'row') return rowChunks(text, found)
  return found.flatMap(({ start, end, n }) =>
    split(text, start, end, SIZE).map((c) => ({ ...c, ...(n === undefined ? {} : { page: n }) })),
  )
}

/** 이어진 행을 SIZE까지 묶는다. */
function rowChunks(text: string, rows: ReturnType<typeof sections>): Chunk[] {
  const chunks: Chunk[] = []
  for (const { start, end, n } of rows) {
    const last = chunks.at(-1)
    if (last && end - last.start <= SIZE) last.end = trimEnd(text, start, end)
    else chunks.push(...split(text, start, end, ROW_MAX).map((c) => ({ ...c, row: n! })))
  }
  return chunks
}

/** 문단, 줄, 문장, 낱말 순서로 나눌 곳을 찾는다. */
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
  // 너무 짧은 조각이 생기지 않게 뒤의 절반에서만 찾는다.
  const half = part.length >> 1
  for (const mark of ['\n\n', '\n', '. ', ' ']) {
    const at = part.lastIndexOf(mark)
    if (at >= half) return at + mark.length
  }
  // 이모지 같은 글자의 가운데를 가르지 않는다.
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
