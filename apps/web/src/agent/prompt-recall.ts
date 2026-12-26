import type { AgentItem } from '@pitter/protocol'

type Entry = { id: string; text: string }

// Finds the current position by message ID even after the conversation updates. Falls back to the text only when a temporary item was replaced.
export function recallPrompt(items: readonly AgentItem[], recalled: string | undefined, draft: string, back: boolean) {
  if (!recalled && (draft || !back)) return
  const entries: Entry[] = []
  for (const item of items) {
    if (item.kind !== 'user' || item.excludeFromRecall) continue
    const text = item.text?.trim()
    if (!text) continue
    if (entries.at(-1)?.text === text) entries.pop()
    entries.push({ id: item.id, text })
  }
  if (!recalled) return entries.at(-1)
  let index = entries.findIndex((e) => e.id === recalled)
  if (index < 0) index = entries.findLastIndex((e) => e.text === draft)
  if (index < 0) return
  return back ? entries[index - 1] : (entries[index + 1] ?? { id: undefined, text: '' })
}

// A textarea does not give the cursor's screen coordinates. Automatic wrapping is reproduced with the same width and font.
export function onEdge(field: HTMLTextAreaElement, back: boolean) {
  const pos = field.selectionStart
  if (pos !== field.selectionEnd) return false
  const value = field.value
  const edge = back ? 0 : value.length
  if (pos === edge) return true
  if ((back ? value.slice(0, pos) : value.slice(pos)).includes('\n')) return false
  const css = getComputedStyle(field)
  const mirror = document.createElement('div')
  Object.assign(mirror.style, {
    position: 'fixed',
    visibility: 'hidden',
    pointerEvents: 'none',
    top: '0',
    left: '0',
    boxSizing: 'border-box',
    width: field.clientWidth + 'px',
    padding: css.padding,
    font: css.font,
    lineHeight: css.lineHeight,
    letterSpacing: css.letterSpacing,
    whiteSpace: css.whiteSpace,
    overflowWrap: css.overflowWrap,
    wordBreak: css.wordBreak,
    tabSize: css.tabSize,
    textIndent: css.textIndent,
    direction: css.direction,
  })
  const node = document.createTextNode(value + '\u200b')
  mirror.append(node)
  document.body.append(mirror)
  try {
    const range = document.createRange()
    const top = (offset: number) => {
      range.setStart(node, offset)
      range.collapse(true)
      return range.getBoundingClientRect().top
    }
    return Math.abs(top(pos) - top(edge)) < 1
  } finally {
    mirror.remove()
  }
}
