import type { TerminalTab } from '../api/store.js'

export const paneKey = (p: { hostId: string; terminalId: string }) => `${p.hostId}\u0000${p.terminalId}`

export type Direction = 'right' | 'down'
export type Layout = string | { direction: Direction; ratio: number; first: Layout; second: Layout }
type Branch = Exclude<Layout, string>
export type Box = { x: number; y: number; w: number; h: number }
export type Divider = { node: Branch; box: Box; key: string; minFirst: number; minSecond: number }
export const MIN_PANE = 240
const MIN_HEIGHT = 110

/** Preserves each pane's ratio from the earlier horizontal split. */
export function layoutOf(tab: TerminalTab): Layout {
  if (tab.layout) return tab.layout
  const last = tab.panes.length - 1
  let tree: Layout = tab.panes[last]?.terminalId ?? ''
  let total = tab.sizes[last] ?? 1
  for (let i = last - 1; i >= 0; i--) {
    const size = tab.sizes[i] ?? 1
    total += size
    tree = { direction: 'right', ratio: size / total, first: tab.panes[i]!.terminalId, second: tree }
  }
  return tree
}

export function replaceNode(tree: Layout, node: Layout, replacement: Layout): Layout {
  if (tree === node) return replacement
  if (typeof tree === 'string') return tree
  const first = replaceNode(tree.first, node, replacement),
    second = replaceNode(tree.second, node, replacement)
  return first === tree.first && second === tree.second ? tree : { ...tree, first, second }
}

/** Folds away panes that are gone, and restores the earlier horizontal layout when the saved structure is wrong or identifiers overlap. */
export function restoreLayout(value: unknown, ids: string[]): Layout | undefined {
  const remaining = new Set(ids)
  const visit = (node: unknown, depth: number): Layout | undefined => {
    if (typeof node === 'string') return remaining.delete(node) ? node : undefined
    if (!node || typeof node !== 'object' || depth > 128) return
    const b = node as Partial<Branch>
    if (
      (b.direction !== 'down' && b.direction !== 'right') ||
      typeof b.ratio !== 'number' ||
      !(b.ratio > 0 && b.ratio < 1)
    )
      return
    const first = visit(b.first, depth + 1),
      second = visit(b.second, depth + 1)
    if (!first || !second) return first ?? second
    return { direction: b.direction, ratio: b.ratio, first, second }
  }
  const result = visit(value, 0)
  return remaining.size ? undefined : result
}

/** Turns the split structure into flat coordinates so existing xterm instances stay even when their parent changes. */
export function locate(tree: Layout) {
  const panes = new Map<string, Box>()
  const dividers: Divider[] = []
  function visit(node: Layout, box: Box, key: string): { w: number; h: number } {
    if (typeof node === 'string') {
      panes.set(node, box)
      return { w: MIN_PANE, h: MIN_HEIGHT }
    }
    const { x, y, w, h } = box
    const side = node.direction === 'right'
    const first = visit(node.first, side ? { x, y, w: w * node.ratio, h } : { x, y, w, h: h * node.ratio }, key + 'a')
    const second = visit(
      node.second,
      side
        ? { x: x + w * node.ratio, y, w: w * (1 - node.ratio), h }
        : { x, y: y + h * node.ratio, w, h: h * (1 - node.ratio) },
      key + 'b',
    )
    const axis = side ? 'w' : 'h'
    dividers.push({ node, box, key, minFirst: first[axis], minSecond: second[axis] })
    return {
      w: side ? first.w + second.w : Math.max(first.w, second.w),
      h: side ? Math.max(first.h, second.h) : first.h + second.h,
    }
  }
  visit(tree, { x: 0, y: 0, w: 1, h: 1 }, 'root')
  return { panes, dividers }
}

// Counts panes on the same axis as one line. A group on the other axis takes one cell on the outside.
export function equalizeLayout(tree: Layout): Layout {
  function visit(node: Layout): { layout: Layout; weight: number } {
    if (typeof node === 'string') return { layout: node, weight: 1 }
    const left = visit(node.first)
    const right = visit(node.second)
    const weightOf = ({ layout, weight }: ReturnType<typeof visit>) =>
      typeof layout !== 'string' && layout.direction === node.direction ? weight : 1
    const first = weightOf(left)
    const weight = first + weightOf(right)
    return {
      layout: { direction: node.direction, first: left.layout, second: right.layout, ratio: first / weight },
      weight,
    }
  }
  return visit(tree).layout
}

export type DropEdge = 'top' | 'bottom' | 'left' | 'right'

// Compares distances divided by the pane's width and height so all four directions are equally easy to pick in long panes.
export function nearestEdge(x: number, y: number): DropEdge {
  const vertical = Math.min(y, 1 - y)
  if (vertical <= Math.min(x, 1 - x)) return y <= 0.5 ? 'top' : 'bottom'
  return x <= 0.5 ? 'left' : 'right'
}

/** Dropping in the original place keeps the ratio the user set. */
export function movePane(tree: Layout, source: string, target: string, edge: DropEdge): Layout {
  if (source === target) return tree
  const direction = edge === 'left' || edge === 'right' ? 'right' : 'down'
  const before = edge === 'left' || edge === 'top'
  const first = before ? source : target
  const second = before ? target : source
  const { panes, dividers } = locate(tree)
  if (!panes.has(source) || !panes.has(target)) return tree
  if (dividers.some(({ node }) => node.direction === direction && node.first === first && node.second === second))
    return tree
  panes.delete(source)
  const rest = restoreLayout(tree, [...panes.keys()])
  return rest ? replaceNode(rest, target, { first, second, direction, ratio: 0.5 }) : tree
}
