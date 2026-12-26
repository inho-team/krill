import { alignKnowledgeText } from '@pitter/protocol'
import type { Range } from './source-text.js'

type Place = { start: { offset?: number | undefined }; end: { offset?: number | undefined } }
type Node = {
  type: string
  value?: string
  tagName?: string
  properties?: Record<string, unknown>
  children?: Node[]
  position?: Place | undefined
}

export const MARK = 'kn-mark'

/**
 * A rehype plugin that highlights the characters of range in a source rendered from Markdown. range is a position in the Markdown text.
 * Matches rendered characters to the source text in order from the start. Characters only in the source, as in `\_`, are skipped.
 */
export function markRange(range: Range) {
  return () => (tree: Node, file: { toString(): string }) => {
    const src = file.toString()
    let cursor = 0
    const text = (node: Node, inherited: Range): Node[] => {
      const value = node.value ?? ''
      const own = node.position?.start.offset
      const at = alignKnowledgeText(
        value,
        src,
        own ?? Math.max(cursor, inherited.start),
        node.position?.end.offset ?? inherited.end,
      )
      cursor = (at.at(-1) ?? cursor) + 1
      const inside = (i: number) => at[i]! >= range.start && at[i]! < range.end
      let from = 0
      while (from < value.length && !inside(from)) from++
      let to = from
      while (to < value.length && inside(to)) to++
      if (!value.slice(from, to).trim()) return [node]
      const part = (a: number, b: number): Node[] => (a < b ? [{ type: 'text', value: value.slice(a, b) }] : [])
      const mark: Node = {
        type: 'element',
        tagName: 'mark',
        properties: { className: [MARK] },
        children: part(from, to),
      }
      return [...part(0, from), mark, ...part(to, value.length)]
    }
    const walk = (node: Node, inherited: Range): Node[] => {
      if (node.type === 'text') return text(node, inherited)
      const at = {
        start: node.position?.start.offset ?? inherited.start,
        end: node.position?.end.offset ?? inherited.end,
      }
      // Code blocks are drawn by a component that takes only text. Highlights the whole block without splitting it.
      if (node.tagName === 'pre') {
        cursor = Math.max(cursor, at.end)
        if (at.start >= range.end || at.end <= range.start) return [node]
        return [{ type: 'element', tagName: 'div', properties: { className: [MARK] }, children: [node] }]
      }
      if (node.children) node.children = node.children.flatMap((c) => walk(c, at))
      return [node]
    }
    walk(tree, { start: 0, end: src.length })
  }
}
