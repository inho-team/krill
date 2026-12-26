import type { KnowledgeSource, KnowledgeText } from './knowledge.js'

// Calculations for reading source text in parts and finding cited spots. Shared by the source screens on the web and the phone.

/** Length read and shown at once (characters). Drawing a long document whole freezes the screen. */
export const KNOWLEDGE_WINDOW = 40_000
/** Length shown before a cited spot. */
export const KNOWLEDGE_BEFORE = 8_000

export type KnowledgeRange = { start: number; end: number }
/** One piece of the source text. start is its position in the whole text. */
export type KnowledgePiece = { start: number; text: string }
export type KnowledgeSection = KnowledgePiece & { n?: number }

/** Whether page or row numbers are marked inside the text. PDFs fetched from the web have pages too. */
export function knowledgeMarkedBy(s: KnowledgeSource): 'page' | 'row' | undefined {
  if (s.original === 'original.pdf') return 'page'
  return s.kind === 'csv' ? 'row' : undefined
}

/** The part to read first. */
export function knowledgeFirstWindow(spot: KnowledgeRange | undefined): KnowledgeRange {
  const start = Math.max(0, (spot?.start ?? 0) - KNOWLEDGE_BEFORE)
  return { start, end: Math.max(start + KNOWLEDGE_WINDOW, (spot?.end ?? 0) + KNOWLEDGE_BEFORE) }
}

/** Trims the start and end that were cut in the middle of a word or paragraph. Text inside keep is not cut. */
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

/** Splits at the page or row marks. The marks are removed so that they do not show on screen. A part continuing from the previous piece keeps its number. */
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

/** Replaces the marks with blanks of the same length. Positions stay the same. */
const blank = (text: string) => text.replace(/<!-- (?:쪽|행) \d+ -->/g, (m) => ' '.repeat(m.length))

/** The first place in a found chunk where the query appears. The whole chunk if there is none. */
export function knowledgeWordIn(text: string, query: string): KnowledgeRange {
  const low = blank(text).toLowerCase()
  // If a character changes length when lowercased, the positions would be off.
  if (low.length === text.length)
    for (const word of [query, ...query.split(/\s+/)].map((w) => w.normalize('NFC').trim().toLowerCase())) {
      const at = word ? low.indexOf(word) : -1
      if (at >= 0) return { start: at, end: at + word.length }
    }
  return { start: 0, end: text.length }
}

/** One line to show in search results. Keeps only what surrounds the match. */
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

/** For each drawn character, its position in the source text. */
export function alignKnowledgeText(value: string, src: string, from: number, to: number): number[] {
  const whole = src.indexOf(value, from)
  if (whole >= 0 && whole + value.length <= to) return Array.from({ length: value.length }, (_, i) => whole + i)
  const at: number[] = []
  let p = from
  for (let i = 0; i < value.length; i++) {
    const found = src.indexOf(value[i]!, p)
    // A character written differently in the source (`&amp;`) is taken to be at the current position.
    if (found >= 0 && found < to && found - p <= 8) p = found
    at.push(p)
    if (found === p) p++
  }
  return at
}
