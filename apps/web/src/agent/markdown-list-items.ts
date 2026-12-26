// Ported from Orca's composer editing rules. The source and license are in apps/web/NOTICE.md.
import {
  columns,
  fencedLines,
  fencedLineStarts,
  leadingSpace,
  lineAt,
  parseListItem,
  type Line,
  type ListItem,
  type MarkdownTextChange,
} from './markdown-lines.js'

function nextMarker(item: ListItem): string {
  const { ordered } = item
  const marker = ordered
    ? `${String(ordered.number + 1).padStart(ordered.digits, '0')}${ordered.delimiter}`
    : item.bullet
  return `${item.indent}${marker} ${item.task ? '[ ] ' : ''}`
}

// Numbers inside code samples are not counted as list items.
function* itemsAbove(text: string, line: Line): Generator<ListItem> {
  const code = fencedLineStarts(text.slice(0, line.start))
  for (let start = line.start; start > 0;) {
    const above = lineAt(text, start - 1)
    start = above.start

    const item = code.has(above.start) ? null : parseListItem(above.text)
    if (item) {
      yield item
    } else if (above.text.trim() !== '' && !/^[ \t]/.test(above.text) && !code.has(above.start)) {
      return
    }
  }
}

function parentItem(text: string, line: Line, width: number): ListItem | null {
  if (width === 0) {
    return null
  }
  for (const above of itemsAbove(text, line)) {
    if (above.width < width) {
      return above
    }
  }
  return null
}

function* linesUnder(text: string, line: Line, width: number): Generator<[Line, number]> {
  for (const { line: below, block } of fencedLines(text, line.start)) {
    if (below.start === line.start) {
      continue
    }
    if (block && block.open.start !== below.start) {
      yield [below, Infinity]
      continue
    }
    if (below.text.trim() === '') {
      continue
    }
    const indent = columns(leadingSpace(below.text))
    if (indent <= width) {
      return
    }
    yield [below, indent]
  }
}

// When the number gains a digit, as from 9 to 10, child items move along too.
function renumberFollowing(
  text: string,
  line: Line,
  item: ListItem | null,
  next = (item?.ordered?.number ?? 0) + 2,
  indentDelta = 0,
): MarkdownTextChange[] {
  const delimiter = item?.ordered?.delimiter
  if (!item || !delimiter) {
    return []
  }
  const changes: MarkdownTextChange[] = []
  for (const [below, indent] of linesUnder(text, line, item.width - 1)) {
    if (indent > item.width) {
      continue
    }
    const sibling = parseListItem(below.text)
    if (sibling?.ordered?.delimiter !== delimiter) {
      break
    }
    const number = String(next++).padStart(sibling.ordered.digits, '0')
    const shifted = indentDelta === 0 ? sibling.indent : shiftIndent(below, indentDelta).text
    const { change, contentColumn } = rewriteMarker(below, sibling, shifted, number)
    if (change.text !== text.slice(change.from, change.to)) {
      changes.push(change)
    }

    changes.push(...shiftChildren(text, below, sibling.width, contentColumn - sibling.contentColumn))
  }
  return changes
}

function shiftChildren(text: string, line: Line, width: number, delta: number): MarkdownTextChange[] {
  if (delta === 0) {
    return []
  }

  const moved = [...linesUnder(text, line, width)].filter(([below]) => below.text !== '')
  return moved.map(([below]) => shiftIndent(below, delta))
}

type Rewrite = { change: MarkdownTextChange; contentColumn: number }

function rewriteMarker(line: Line, item: ListItem, indent: string, number: string): Rewrite {
  const replaced = line.text.slice(0, item.indent.length + (number ? (item.ordered?.digits ?? 0) : 0))
  const head = indent + number
  const rewritten = parseListItem(head + line.text.slice(replaced.length))
  return {
    change: { from: line.start, to: line.start + replaced.length, text: head },

    contentColumn: rewritten?.contentColumn ?? item.contentColumn + columns(head) - columns(replaced),
  }
}

function shiftIndent(line: Line, delta: number): MarkdownTextChange {
  const space = leadingSpace(line.text)

  const kept = Math.max(columns(space) + delta, 0)
  return { from: line.start, to: line.start + space.length, text: ' '.repeat(kept) }
}

// An empty item ends the current level; otherwise the next item is created.
export function listLineBreak(text: string, caret: number): MarkdownTextChange[] | null {
  const line = lineAt(text, caret)
  const item = parseListItem(line.text)

  if (!item || caret < line.start + item.contentStart) {
    return null
  }
  if (line.text.slice(item.contentStart).trim() !== '') {
    return [{ from: caret, to: caret, text: `\n${nextMarker(item)}` }, ...renumberFollowing(text, line, item)]
  }

  const parent = parentItem(text, line, item.width)
  return [
    { from: line.start, to: line.end, text: parent ? nextMarker(parent) : '' },
    ...renumberFollowing(text, line, parent),
  ]
}

type Move = { rewrite: Rewrite; renumbered: MarkdownTextChange[] }

export function indentListItem(text: string, caret: number, outdent: boolean): MarkdownTextChange[] | null {
  const line = lineAt(text, caret)
  const item = parseListItem(line.text)
  const move = item && (outdent ? outdentItem(text, line, item) : indentItem(text, line, item))
  if (!item || !move) {
    return null
  }
  const { change, contentColumn } = move.rewrite
  return [change, ...shiftChildren(text, line, item.width, contentColumn - item.contentColumn), ...move.renumbered]
}

function indentItem(text: string, line: Line, item: ListItem): Move | null {
  let child: ListItem | undefined
  for (const above of itemsAbove(text, line)) {
    if (above.width < item.width) {
      break
    }
    if (above.width > item.width) {
      child = child && child.width <= above.width ? child : above
      continue
    }

    const continues = child?.ordered && child.ordered.delimiter === item.ordered?.delimiter
    return {
      rewrite: rewriteMarker(
        line,
        item,
        child?.indent ?? above.indent + ' '.repeat(above.contentColumn - above.width),
        item.ordered ? String(continues ? child!.ordered!.number + 1 : 1) : '',
      ),
      renumbered: renumberFollowing(text, line, item, item.ordered?.number),
    }
  }

  return null
}

function outdentItem(text: string, line: Line, item: ListItem): Move | null {
  if (item.indent === '') {
    return null
  }
  const parent = parentItem(text, line, item.width)
  const continues = parent?.ordered && parent.ordered.delimiter === item.ordered?.delimiter
  const indent = parent?.indent ?? item.indent.replace(/^(?:\t| {1,2})/, '')
  const number = continues ? String(parent!.ordered!.number + 1) : ''
  const rewrite = rewriteMarker(line, item, indent, number)
  return {
    rewrite,
    renumbered: [
      ...renumberFollowing(text, line, continues ? parent : null),

      ...renumberFollowing(text, line, item, 1, rewrite.contentColumn - item.width),
    ],
  }
}
