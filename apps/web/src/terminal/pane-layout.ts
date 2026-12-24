import type { TerminalTab } from '../api/store.js'

export type Direction = 'right' | 'down'
export type Layout = string | { direction: Direction; ratio: number; first: Layout; second: Layout }
type Branch = Exclude<Layout, string>
export type Box = { x: number; y: number; w: number; h: number }
export type Divider = { node: Branch; box: Box; key: string; minFirst: number; minSecond: number }
export const MIN_PANE = 240
const MIN_HEIGHT = 110

/** 이전 가로 분할의 각 칸 비율을 보존한다. */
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

/** 사라진 칸을 접고, 잘못 저장된 구조나 겹친 식별자는 이전 가로 배치로 복구한다. */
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

/** 분할 구조를 평면 좌표로 바꿔 부모가 달라져도 기존 xterm 인스턴스를 유지한다. */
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

// 같은 축의 칸을 한 줄로 센다. 축이 달라지는 묶음은 바깥쪽에서 한 칸을 차지한다.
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

export type DropZone = 'top' | 'bottom' | 'left' | 'right'

/** 칸 안에서 가장 가까운 변. 그쪽 절반에 놓는다. */
export function dropZone(x: number, y: number, box: { left: number; top: number; width: number; height: number }) {
  const dx = (x - box.left) / box.width
  const dy = (y - box.top) / box.height
  const near: [DropZone, number][] = [
    ['top', dy],
    ['bottom', 1 - dy],
    ['left', dx],
    ['right', 1 - dx],
  ]
  return near.reduce((a, b) => (b[1] < a[1] ? b : a))[0]
}

const shape = (n: Layout): string =>
  typeof n === 'string' ? JSON.stringify(n) : `[${n.direction},${shape(n.first)},${shape(n.second)}]`

/** 칸을 떼어 다른 칸 옆에 붙인다. 옮겨도 그대로인 자리면 undefined. */
export function moveLeaf(tree: Layout, source: string, target: string, zone: DropZone): Layout | undefined {
  if (source === target) return undefined
  const ids = [...locate(tree).panes.keys()]
  if (!ids.includes(source) || !ids.includes(target)) return undefined
  const rest = restoreLayout(
    tree,
    ids.filter((id) => id !== source),
  )
  if (!rest) return undefined
  const before = zone === 'left' || zone === 'top'
  const next = replaceNode(rest, target, {
    direction: zone === 'left' || zone === 'right' ? 'right' : 'down',
    ratio: 0.5,
    first: before ? source : target,
    second: before ? target : source,
  })
  return shape(next) === shape(tree) ? undefined : next
}
