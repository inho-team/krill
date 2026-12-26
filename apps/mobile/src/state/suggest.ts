import {
  commandToken,
  commandTrigger,
  completeCall,
  completeCommand,
  matchingCommands,
  matchingTargets,
  mentionTrigger,
  type AgentCommand,
  type CallTarget,
} from '@pitter/protocol'

export type Suggestion = {
  key: string
  kind: 'team' | 'member' | 'skill' | 'command'
  label: string
  help: string
  /** Why it cannot be chosen. ambiguous means there is another one with the same name. */
  blocked?: 'ambiguous' | 'unavailable'
  /** The text and cursor after choosing. */
  next: { text: string; caret: number }
}
/** Too many are hard to choose from on a phone. Typing more narrows them down. */
const MAX = 30

/** Decides what is being searched from the text before the cursor. */
export function asking(text: string, caret: number, codex: boolean): 'command' | 'call' | undefined {
  if (caret < 0 || caret > text.length) return undefined
  if (commandTrigger(text, caret, codex)) return 'command'
  return mentionTrigger(text, caret) ? 'call' : undefined
}

/** Candidates that match the / or @ being typed. Empty when not searching. */
export function suggestions(
  text: string,
  caret: number,
  from: { people: CallTarget[]; commands: AgentCommand[]; codex: boolean },
): Suggestion[] {
  const what = asking(text, caret, from.codex)
  if (what === 'command') {
    const trigger = commandTrigger(text, caret, from.codex)!
    return matchingCommands(from.commands, trigger)
      .slice(0, MAX)
      .map((c, i) => ({
        key: `${c.kind}/${c.name}/${i}`,
        kind: c.kind,
        label: c.displayName ?? commandToken(c, from.codex),
        help: c.unavailableReason ?? c.description ?? '',
        ...(c.unavailableReason ? { blocked: 'unavailable' as const } : {}),
        next: completeCommand(text, trigger, c, from.codex),
      }))
  }
  if (what !== 'call') return []
  const trigger = mentionTrigger(text, caret)!
  return matchingTargets(from.people, trigger.query)
    .slice(0, MAX)
    .map((p) => ({
      key: `${p.kind}/${p.id}`,
      kind: p.kind,
      label: `@${p.name}`,
      help: p.detail,
      ...(p.ambiguous ? { blocked: 'ambiguous' as const } : {}),
      next: completeCall(text, trigger, p.name),
    }))
}
