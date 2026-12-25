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
 * 마크다운으로 그린 원문에서 range의 글자를 칠하는 rehype 플러그인. range는 마크다운 글에서의 자리다.
 * 그린 글자가 원문의 어디에서 왔는지를 앞에서부터 차례로 맞춘다. `\_`처럼 원문에만 있는 글자는 건너뛴다.
 */
export function markRange(range: Range) {
  return () => (tree: Node, file: { toString(): string }) => {
    const src = file.toString()
    let cursor = 0
    const text = (node: Node, inherited: Range): Node[] => {
      const value = node.value ?? ''
      const own = node.position?.start.offset
      const at = align(value, src, own ?? Math.max(cursor, inherited.start), node.position?.end.offset ?? inherited.end)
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
      // 코드 블록은 글자만 받는 부품으로 그린다. 안을 나누지 않고 블록째 칠한다.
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

/** 그린 글자마다 원문에서의 자리. */
function align(value: string, src: string, from: number, to: number): number[] {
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
