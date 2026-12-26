import { alignKnowledgeText, knowledgeSections, type KnowledgePiece, type KnowledgeRange } from '@pitter/protocol'
import type { List, Node, Parent, RootContent, Table, Text } from 'mdast'
import { parseMarkdown } from './markdown'

/** One paragraph of the original. Positions are within the whole original. The list draws in this unit. */
export type Paragraph = {
  start: number
  end: number
  /** Present only on the first paragraph where the page or row changes. */
  n?: number
  /** The target spot is in this paragraph. */
  marked: boolean
  /** plain is text to show exactly as written, and mark is a position within it. */
  body: { kind: 'plain'; text: string; mark?: KnowledgeRange } | { kind: 'rich'; node: RootContent }
}

/** The part of the text to highlight. Read by the component that draws Markdown. */
export const isMarked = (n: Node): boolean => (n.data as { marked?: boolean } | undefined)?.marked === true
const MARKED = { marked: true } as object

/** Text longer than this is split even before the paragraph ends. */
const LONG = 1500
/** Long tables are split at this many rows, repeating the header. */
const TABLE_ROWS = 12

/**
 * Splits the pieces read into paragraphs. With marks, the text was extracted from a PDF or CSV and shows as written;
 * without them, it is read as Markdown. spot is the position to highlight.
 */
export function paragraphsOf(pieces: KnowledgePiece[], marks: boolean, spot?: KnowledgeRange): Paragraph[] {
  if (!marks) return pieces.flatMap((p) => rich(p, spot))
  let last: number | undefined
  return knowledgeSections(pieces, true).flatMap(({ start, text, n }) => {
    const found = plain(start, text, spot)
    if (n !== undefined && n !== last && found[0]) found[0].n = n
    last = n
    return found
  })
}

function plain(start: number, text: string, spot: KnowledgeRange | undefined): Paragraph[] {
  const out: Paragraph[] = []
  for (let at = 0; at < text.length;) {
    const blank = text.indexOf('\n\n', at)
    let end = blank < 0 ? text.length : blank + 2
    if (end - at > LONG) {
      const line = text.lastIndexOf('\n', at + LONG)
      end = line > at ? line + 1 : at + LONG
      // Do not split in the middle of characters such as emoji.
      if (/[\uD800-\uDBFF]/.test(text[end - 1]!)) end++
    }
    const shown = text.slice(at, end).trimEnd()
    const from = at + (shown.length - shown.trimStart().length)
    const body = text.slice(from, at + shown.length)
    if (body) {
      const clip = (n: number) => Math.min(Math.max(n - start - from, 0), body.length)
      const mark = spot && { start: clip(spot.start), end: clip(spot.end) }
      const marked = !!mark && !!body.slice(mark.start, mark.end).trim()
      out.push({
        start: start + from,
        end: start + from + body.length,
        marked,
        body: { kind: 'plain', text: body, ...(marked ? { mark } : {}) },
      })
    }
    at = end
  }
  return out
}

function rich(piece: KnowledgePiece, spot: KnowledgeRange | undefined): Paragraph[] {
  const root = parseMarkdown(piece.text)
  const mark = spot && { start: spot.start - piece.start, end: spot.end - piece.start }
  if (mark && mark.end > 0 && mark.start < piece.text.length) markNodes(root, piece.text, mark)
  return root.children.flatMap(split).map((node) => ({
    start: piece.start + (node.position?.start.offset ?? 0),
    end: piece.start + (node.position?.end.offset ?? piece.text.length),
    marked: hasMark(node),
    body: { kind: 'rich', node },
  }))
}

/** Splits lists and tables that can grow long, so the target spot is not buried off screen. */
function split(node: RootContent): RootContent[] {
  if (node.type === 'list')
    return node.children.map((item, i): List => ({
      ...node,
      start: (node.start ?? 1) + i,
      children: [item],
      position: item.position,
    }))
  if (node.type !== 'table') return [node]
  const [head, ...rows] = node.children
  if (!head || rows.length <= TABLE_ROWS) return [node]
  return Array.from({ length: Math.ceil(rows.length / TABLE_ROWS) }, (_, i): Table => {
    const part = rows.slice(i * TABLE_ROWS, (i + 1) * TABLE_ROWS)
    const from = (i ? part[0] : head)?.position?.start
    const to = part.at(-1)?.position?.end
    // Do not highlight a repeated header.
    const top = i && hasMark(head) ? (unmarked(head) as typeof head) : head
    return { ...node, children: [top, ...part], position: from && to ? { start: from, end: to } : undefined }
  })
}

const childrenOf = (n: Node): Node[] => ('children' in n ? (n as Parent).children : [])
const hasMark = (n: Node): boolean => isMarked(n) || childrenOf(n).some(hasMark)
function unmarked(n: Node): Node {
  const { data: _data, ...rest } = n
  return 'children' in n ? ({ ...rest, children: childrenOf(n).map(unmarked) } as Node) : rest
}

/** Splits text nodes so the characters in range are highlighted. Code and HTML are not split but highlighted whole. */
function markNodes(root: Parent, src: string, range: KnowledgeRange): void {
  let cursor = 0
  const text = (node: Text, inherited: KnowledgeRange): Text[] => {
    const { value } = node
    const at = alignKnowledgeText(
      value,
      src,
      node.position?.start.offset ?? Math.max(cursor, inherited.start),
      node.position?.end.offset ?? inherited.end,
    )
    cursor = (at.at(-1) ?? cursor) + 1
    const inside = (i: number) => at[i]! >= range.start && at[i]! < range.end
    let from = 0
    while (from < value.length && !inside(from)) from++
    let to = from
    while (to < value.length && inside(to)) to++
    if (!value.slice(from, to).trim()) return [node]
    const part = (a: number, b: number, data?: object): Text[] =>
      a < b ? [{ type: 'text', value: value.slice(a, b), ...(data ? { data } : {}) }] : []
    return [...part(0, from), ...part(from, to, MARKED), ...part(to, value.length)]
  }
  const walk = (parent: Parent, inherited: KnowledgeRange): void => {
    parent.children = parent.children.flatMap((node): RootContent[] => {
      if (node.type === 'text') return text(node, inherited)
      const at = {
        start: node.position?.start.offset ?? inherited.start,
        end: node.position?.end.offset ?? inherited.end,
      }
      if ('children' in node) walk(node, at)
      else {
        cursor = Math.max(cursor, at.end)
        if (at.start < range.end && at.end > range.start) return [{ ...node, data: MARKED }]
      }
      return [node]
    })
  }
  walk(root, { start: 0, end: src.length })
}

/** The paragraph to show first. If none is highlighted, the one closest to the spot. */
export function firstShown(paragraphs: Paragraph[], spot: KnowledgeRange | undefined): number {
  if (!spot) return 0
  const marked = paragraphs.findIndex((p) => p.marked)
  if (marked >= 0) return marked
  return Math.max(
    paragraphs.findIndex((p) => p.end > spot.start),
    0,
  )
}
