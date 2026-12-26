import { stripHiddenPromptCharacters } from '../agent/prompt-hidden-characters.js'

// The fence length must be decided after removing hidden characters, so joined backticks also stay in the body.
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
