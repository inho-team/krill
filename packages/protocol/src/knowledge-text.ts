import type { KnowledgeSource, KnowledgeText } from './knowledge.js'

// 원문을 나누어 읽고 인용한 자리를 찾는 계산. 웹과 폰의 원문 화면이 함께 쓴다.

/** 한 번에 읽어 보이는 길이(글자). 긴 자료를 통째로 그리면 화면이 멈춘다. */
export const KNOWLEDGE_WINDOW = 40_000
/** 인용한 자리 앞에 함께 보일 길이. */
export const KNOWLEDGE_BEFORE = 8_000

export type KnowledgeRange = { start: number; end: number }
/** 원문의 한 토막. start는 원문 전체에서의 자리다. */
export type KnowledgePiece = { start: number; text: string }
export type KnowledgeSection = KnowledgePiece & { n?: number }

/** 쪽이나 행의 번호가 글에 표시로 들어 있는 자료인가. 웹에서 받은 PDF에도 쪽이 있다. */
export function knowledgeMarkedBy(s: KnowledgeSource): 'page' | 'row' | undefined {
  if (s.original === 'original.pdf') return 'page'
  return s.kind === 'csv' ? 'row' : undefined
}

/** 처음 읽을 자리. */
export function knowledgeFirstWindow(spot: KnowledgeRange | undefined): KnowledgeRange {
  const start = Math.max(0, (spot?.start ?? 0) - KNOWLEDGE_BEFORE)
  return { start, end: Math.max(start + KNOWLEDGE_WINDOW, (spot?.end ?? 0) + KNOWLEDGE_BEFORE) }
}

/** 낱말이나 문단 가운데에서 끊긴 앞뒤를 다듬는다. keep 안의 글은 자르지 않는다. */
export function trimKnowledgePiece(
  read: KnowledgeText,
  keep: KnowledgeRange,
  sides: { head: boolean; tail: boolean },
): KnowledgePiece {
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
export function knowledgeSections(pieces: KnowledgePiece[], marked: boolean): KnowledgeSection[] {
  if (!marked) return pieces
  let n: number | undefined
  const out: KnowledgeSection[] = []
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
export function knowledgeWordIn(text: string, query: string): KnowledgeRange {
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
export function knowledgeSnippet(text: string, hit: KnowledgeRange): { before: string; word: string; after: string } {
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

/** 그린 글자마다 원문에서의 자리. */
export function alignKnowledgeText(value: string, src: string, from: number, to: number): number[] {
  const whole = src.indexOf(value, from)
  if (whole >= 0 && whole + value.length <= to) return Array.from({ length: value.length }, (_, i) => whole + i)
  const at: number[] = []
  let p = from
  for (let i = 0; i < value.length; i++) {
    const found = src.indexOf(value[i]!, p)
    // 원문에 다른 모양으로 적힌 글자(`&amp;`)는 지금 자리로 본다.
    if (found >= 0 && found < to && found - p <= 8) p = found
    at.push(p)
    if (found === p) p++
  }
  return at
}
