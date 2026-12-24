import type { AgentItem } from '@pitter/protocol'

type Entry = { id: string; text: string }

// 대화가 갱신돼도 현재 위치는 메시지 ID로 찾는다. 임시 항목이 교체됐을 때만 본문으로 찾는다.
export function recallPrompt(
  items: readonly AgentItem[],
  recalled: string | undefined,
  draft: string,
  back: boolean,
  commands: readonly AgentItem[] = [],
) {
  if (!recalled && (draft || !back)) return
  const entries: Entry[] = []
  const add = (item: AgentItem) => {
    const text = item.text?.trim()
    if (!text) return
    if (entries.at(-1)?.text === text) entries.pop()
    entries.push({ id: item.id, text })
  }
  let cursor = 0
  for (const item of items) {
    if (item.kind !== 'user' || item.excludeFromRecall) continue
    while (cursor < commands.length && (commands[cursor]!.observedAt ?? 0) < (item.observedAt ?? 0))
      add(commands[cursor++]!)
    add(item)
  }
  for (; cursor < commands.length; cursor++) add(commands[cursor]!)
  if (!recalled) return entries.at(-1)
  let index = entries.findIndex((e) => e.id === recalled)
  if (index < 0) index = entries.findLastIndex((e) => e.text === draft)
  if (index < 0) return
  return back ? entries[index - 1] : (entries[index + 1] ?? { id: undefined, text: '' })
}

// textarea는 커서의 화면 좌표를 주지 않는다. 같은 폭과 글꼴로 자동 줄바꿈을 재현한다.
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
