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
  /** 고를 수 없는 까닭. ambiguous는 같은 이름이 또 있다는 뜻이다. */
  blocked?: 'ambiguous' | 'unavailable'
  /** 골랐을 때의 글과 커서. */
  next: { text: string; caret: number }
}
/** 많으면 폰에서 고르기 어렵다. 더 쓰면 좁혀진다. */
const MAX = 30

/** 커서 앞의 글로 무엇을 찾는지 정한다. */
export function asking(text: string, caret: number, codex: boolean): 'command' | 'call' | undefined {
  if (caret < 0 || caret > text.length) return undefined
  if (commandTrigger(text, caret, codex)) return 'command'
  return mentionTrigger(text, caret) ? 'call' : undefined
}

/** 쓰던 /나 @에 맞는 후보. 찾는 중이 아니면 비었다. */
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
