import { stripHiddenPromptCharacters } from '../agent/prompt-hidden-characters.js'

// 숨은 문자를 제거한 뒤에 울타리 길이를 정해야 붙어 버린 백틱도 본문에 남는다.
export function terminalQuote(title: string, selection: string) {
  const body = stripHiddenPromptCharacters(selection)
  const label = stripHiddenPromptCharacters(title)
  const removed = (body.removed?.count ?? 0) + (label.removed?.count ?? 0)
  const text = body.text.trimEnd()
  if (!text) return { quote: '', removed }
  let length = 3
  for (const [ticks] of text.matchAll(/`+/g)) length = Math.max(length, ticks.length + 1)
  const fence = '`'.repeat(length)
  const lines = [label.text.trim() || 'Terminal', fence, text, fence].join('\n').split('\n')
  const quote = lines.map((line) => (line.trim() ? '> ' + line : '>')).join('\n') + '\n\n'
  return { quote, removed }
}
