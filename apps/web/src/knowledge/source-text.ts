import type { KnowledgeSource, KnowledgeText } from '@pitter/protocol'

/** 한 번에 읽어 보이는 길이(글자). 긴 자료를 통째로 그리면 화면이 멈춘다. */
export const WINDOW = 40_000
/** 인용한 자리 앞에 함께 보일 길이. */
export const BEFORE = 8_000

export type Range = { start: number; end: number }
/** 원문의 한 토막. start는 원문 전체에서의 자리다. */
export type Piece = { start: number; text: string }
export type Section = Piece & { n?: number }

/** 쪽이나 행의 번호가 글에 표시로 들어 있는 자료인가. 웹에서 받은 PDF에도 쪽이 있다. */
export function markedBy(s: KnowledgeSource): 'page' | 'row' | undefined {
  if (s.original === 'original.pdf') return 'page'
  return s.kind === 'csv' ? 'row' : undefined
}

/** 처음 읽을 자리. */
export function firstWindow(spot: Range | undefined): Range {
  const start = Math.max(0, (spot?.start ?? 0) - BEFORE)
  return { start, end: Math.max(start + WINDOW, (spot?.end ?? 0) + BEFORE) }
}

/** 낱말이나 문단 가운데에서 끊긴 앞뒤를 다듬는다. keep 안의 글은 자르지 않는다. */
export function trimPiece(read: KnowledgeText, keep: Range, sides: { head: boolean; tail: boolean }): Piece {
  const { text } = read
  const from = Math.max(0, keep.start - read.start)
  const to = Math.min(text.length, keep.end - read.start)
  let head = 0
  let tail = text.length
  if (sides.head && read.start > 0) {
    const before = text.slice(0, from)
    head = cut(before.indexOf('<!-- '), 0) ?? cut(before.indexOf('\n\n'), 2) ?? cut(before.indexOf('\n'), 1) ?? 0
  }
  if (sides.tail && read.end < read.total) {
    const after = text.slice(to)
    tail = to + (cut(after.lastIndexOf('\n\n'), 2) ?? cut(after.lastIndexOf('\n'), 1) ?? after.length)
  }
  return { start: read.start + head, text: text.slice(head, tail) }
}
const cut = (at: number, more: number) => (at < 0 ? undefined : at + more)

/** 쪽이나 행의 표시로 나눈다. 표시는 화면에 보이지 않게 뺀다. 앞 토막에서 이어지는 부분은 그 번호를 잇는다. */
export function sectionsOf(pieces: Piece[], marked: boolean): Section[] {
  if (!marked) return pieces
  let n: number | undefined
  const out: Section[] = []
  const put = (start: number, text: string) => {
    if (text.trim()) out.push({ start, text, ...(n === undefined ? {} : { n }) })
  }
  for (const piece of pieces) {
    let at = 0
    for (const m of piece.text.matchAll(/<!-- (?:쪽|행) (\d+) -->\n?/g)) {
      put(piece.start + at, piece.text.slice(at, m.index))
      n = Number(m[1])
      at = m.index + m[0].length
    }
    put(piece.start + at, piece.text.slice(at))
  }
  return out
}

/** 표시를 같은 길이의 빈칸으로 바꾼다. 자리가 그대로 남는다. */
const blank = (text: string) => text.replace(/<!-- (?:쪽|행) \d+ -->/g, (m) => ' '.repeat(m.length))

/** 찾은 조각에서 찾은 말이 처음 나오는 자리. 없으면 조각 전체다. */
export function wordIn(text: string, query: string): Range {
  const low = blank(text).toLowerCase()
  // 소문자로 바꾸며 길이가 달라지는 글자가 있으면 자리가 어긋난다.
  if (low.length === text.length)
    for (const word of [query, ...query.split(/\s+/)].map((w) => w.normalize('NFC').trim().toLowerCase())) {
      const at = word ? low.indexOf(word) : -1
      if (at >= 0) return { start: at, end: at + word.length }
    }
  return { start: 0, end: text.length }
}

/** 검색 결과에 보일 한 줄. 찾은 말의 앞뒤만 남긴다. */
export function snippet(text: string, hit: Range): { before: string; word: string; after: string } {
  const plain = blank(text)
  const flat = (from: number, to: number) => plain.slice(from, to).replace(/\s+/g, ' ')
  if (hit.start === 0 && hit.end === text.length) return { before: '', word: '', after: flat(0, 200).trim() }
  const from = Math.max(0, hit.start - 30)
  return {
    before: (from > 0 ? '…' : '') + flat(from, hit.start),
    word: flat(hit.start, hit.end),
    after: flat(hit.end, hit.end + 90),
  }
}
