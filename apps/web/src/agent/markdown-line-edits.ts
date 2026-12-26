// Ported from Orca's composer editing rules. The source and license are in apps/web/NOTICE.md.
import { indentListItem, listLineBreak } from './markdown-list-items.js'
import {
  columns,
  fencedLines,
  type FencedBlock,
  leadingSpace,
  lineAt,
  mapOffset,
  type MarkdownTextChange,
} from './markdown-lines.js'

export type { MarkdownTextChange } from './markdown-lines.js'

export type MarkdownTextEdit = {
  changes: MarkdownTextChange[]

  selection: { start: number; end: number }
}

const INDENT = '  '

function codeBlockAt(text: string, offset: number): FencedBlock | null {
  const target = lineAt(text, offset).start
  for (const { line, block, closes } of fencedLines(text)) {
    if (line.start === target) {
      return closes ? null : block
    }
  }
  return null
}

// Leaving two blank lines at the end of an unclosed code block closes it with the same marker that opened it.
function codeLineBreak(text: string, start: number, end: number, block: FencedBlock) {
  const line = lineAt(text, start)
  const above = line.start > block.open.start ? lineAt(text, line.start - 1) : null

  const fenceIndent = ' '.repeat(block.fence.column)
  if (
    start === end &&
    above &&
    above.start > block.open.start &&
    above.text.trim() === '' &&
    text.slice(line.start).trim() === ''
  ) {
    const close = `\n${fenceIndent}${block.fence.marker}\n`
    return [{ from: above.start - 1, to: text.length, text: close }]
  }
  const indent = line.start === block.open.start ? fenceIndent : leadingSpace(text.slice(line.start, start))
  return [{ from: start, to: end, text: `\n${indent}` }]
}

function containerPrefix(line: string, column: number): number {
  const space = leadingSpace(line)
  let length = 0
  while (length < space.length && columns(space.slice(0, length)) < column) {
    length++
  }
  return length
}

function indentCode(text: string, start: number, end: number, block: FencedBlock, outdent: boolean) {
  // If the selection ends at the very start of the next line, that line is not indented.
  const stop = end > start && lineAt(text, end).start === end ? end - 1 : end
  const first = lineAt(text, start)
  const last = stop === start ? block : codeBlockAt(text, stop)
  if (first.start === block.open.start || last?.open.start !== block.open.start) {
    return null
  }
  if (start === end && !outdent) {
    return [{ from: start, to: start, text: INDENT }]
  }
  const changes: MarkdownTextChange[] = []
  for (let line = first; ; line = lineAt(text, line.end + 1)) {
    const kept = outdent ? containerPrefix(line.text, block.container) : 0
    const cut = outdent ? (/^(?: {1,2}|\t)/.exec(line.text.slice(kept))?.[0].length ?? 0) : 0
    if (cut > 0 || (!outdent && line.text !== '')) {
      const from = line.start + kept
      changes.push({ from, to: from + cut, text: outdent ? '' : INDENT })
    }
    if (line.end >= stop) {
      return changes
    }
  }
}

export type MarkdownKey = 'Enter' | 'Tab' | 'ArrowDown' | 'ArrowRight'

function exitTrailingCodeBlock(
  text: string,
  start: number,
  end: number,
  key: 'ArrowDown' | 'ArrowRight',
  shift: boolean,
): MarkdownTextEdit | null {
  if (shift || start !== end) {
    return null
  }
  const line = lineAt(text, start)
  if (line.end !== text.length || (key === 'ArrowRight' && start !== line.end)) {
    return null
  }
  for (const entry of fencedLines(text)) {
    if (entry.line.start === line.start) {
      return entry.closes
        ? {
            changes: [{ from: text.length, to: text.length, text: '\n' }],
            selection: { start: text.length + 1, end: text.length + 1 },
          }
        : null
    }
  }
  return null
}

export function markdownKeyEdit(
  text: string,
  start: number,
  end: number,
  key: MarkdownKey,
  shift: boolean,
): MarkdownTextEdit | null {
  if (key === 'ArrowDown' || key === 'ArrowRight') {
    return exitTrailingCodeBlock(text, start, end, key, shift)
  }
  const block = codeBlockAt(text, start)
  let changes: MarkdownTextChange[] | null = null
  if (block) {
    changes = key === 'Tab' ? indentCode(text, start, end, block, shift) : codeLineBreak(text, start, end, block)
  } else if (start === end && (key === 'Tab' || shift)) {
    changes = key === 'Tab' ? indentListItem(text, start, shift) : listLineBreak(text, start)
  }
  if (!changes?.length) {
    return null
  }
  changes.sort((a, b) => a.from - b.from)
  return { changes, selection: { start: mapOffset(changes, start), end: mapOffset(changes, end) } }
}

export function applyMarkdownTextEdit(text: string, { changes }: MarkdownTextEdit): string {
  let result = ''
  let copied = 0
  for (const change of changes) {
    result += text.slice(copied, change.from) + change.text
    copied = change.to
  }
  return result + text.slice(copied)
}

export function markdownReturnEdit(before: string, after: string, caret: number): MarkdownTextEdit | null {
  if (after.length !== before.length + 1) {
    return null
  }
  const at = [caret, caret - 1].find(
    (offset) => after[offset] === '\n' && after === `${before.slice(0, offset)}\n${before.slice(offset)}`,
  )
  const edit = at === undefined ? null : markdownKeyEdit(before, at, at, 'Enter', true)
  if (!edit) {
    return null
  }
  const text = applyMarkdownTextEdit(before, edit)
  return text === after ? null : edit
}
