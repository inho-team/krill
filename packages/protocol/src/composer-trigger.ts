import type { AgentCommand } from './agent.js'

// Rules for / and @ in the input. Shared by the web and the phone.

const fold = (s: string) => s.normalize('NFC').toLowerCase()
const variable = /^(?:PATH|HOME|USER|SHELL|PWD|TMPDIR|TEMP|TMP|LANG|TERM|XDG_CONFIG_HOME)\b/

export function commandTrigger(text: string, caret: number, codex: boolean) {
  const match = /(?:^|\s)([/$])([^\s/]*)$/u.exec(text.slice(0, caret))
  if (!match) return
  const query = match[2]!
  const dollar = match[1] === '$'
  if (dollar && (!codex || variable.test(query) || (query && !/^[\p{L}_:]/u.test(query)))) return
  const start = caret - query.length - 1
  return { start, caret, query, skillsOnly: dollar || start !== 0 }
}
type Trigger = NonNullable<ReturnType<typeof commandTrigger>>

export function matchingCommands(commands: AgentCommand[], trigger: Trigger) {
  const q = fold(trigger.query)
  const matches = commands.flatMap((item) => {
    if (trigger.skillsOnly && (item.kind !== 'skill' || item.mcp)) return []
    const name = fold(item.name)
    const rank =
      name === q
        ? 0
        : name.startsWith(q)
          ? 1
          : name.includes(q)
            ? 2
            : [item.displayName, item.description].some((s) => s && fold(s).includes(q))
              ? 3
              : 4
    return rank < 4 ? [{ item, rank }] : []
  })
  return matches
    .sort((a, b) => a.rank - b.rank || Number(a.item.kind === 'skill') - Number(b.item.kind === 'skill'))
    .map((m) => m.item)
}

export function commandToken(item: AgentCommand, codex: boolean) {
  return (codex && item.kind === 'skill' ? '$' : '/') + item.name
}

export function completeCommand(text: string, trigger: Trigger, item: AgentCommand, codex: boolean) {
  const { start, caret, query } = trigger
  const suffix = text.slice(caret).match(/^[\p{L}\p{N}\p{M}_.:-]+/u)?.[0] ?? ''
  const consume =
    query && [item.name, item.displayName].some((name) => name && fold(name).includes(fold(query + suffix)))
  const end = caret + (consume ? suffix.length : 0)
  const head = text.slice(0, start) + commandToken(item, codex) + ' '
  return { text: head + text.slice(end + (text[end] === ' ' ? 1 : 0)), caret: head.length }
}

export function mentionTrigger(text: string, caret: number) {
  const m =
    /(?:^|[\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}ー，。！？、：；（）【】《》「」『』“”‘’…—])@(\S*)$/u.exec(
      text.slice(0, caret),
    )
  if (!m) return
  const query = m[1]!
  return { query, caret, start: caret - query.length - 1 }
}

/** Inserts the name to call with @. Spaces in the name are kept. */
export function completeCall(text: string, { start, caret }: { start: number; caret: number }, name: string) {
  const lead = start && !/\s/.test(text[start - 1]!) ? ' ' : ''
  const head = text.slice(0, start) + lead + '@' + name + ' '
  return { text: head + text.slice(caret).replace(/^ /, ''), caret: head.length }
}
