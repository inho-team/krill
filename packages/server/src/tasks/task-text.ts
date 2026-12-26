import { createHash } from 'node:crypto'
import type { ReadEntry } from '@pitter/orca-client'
import { flat, type CliTaskState } from '@pitter/protocol'

// Texts for handing out work and reporting on it, and the rules for reading the last answer of the agent that took it.

/** The mark the agent that took the work writes on its last line. */
const VERDICTS = { done: '끝냄', not_done: '못 끝냄', question: '질문' } as const
export type Verdict = keyof typeof VERDICTS

const RESULT: Partial<Record<CliTaskState, string>> = {
  ...VERDICTS,
  stopped: 'stopped without a result line',
  failed: 'turn failed (error or stop)',
  closed: 'session closed',
  halted: 'halted',
  retried: 'handed out again',
}

/** Length of the answer included in the news. The rest is read from the session. */
export const ANSWER_MAX = 8000

/** Only when the last non-empty line is exactly the mark. Bold, backticks and a final period are allowed. */
export function verdictOf(answer: string): Verdict | undefined {
  const last = answer
    .split(/\r?\n/)
    .map((l) => l.replace(/[*`]/g, '').trim())
    .filter(Boolean)
    .at(-1)
    ?.replace(/\.$/, '')
  // Work handed out before the rename answers with the old name.
  return (Object.keys(VERDICTS) as Verdict[]).find((v) =>
    ['pitter', 'krill'].some((name) => last === `${name}: ${VERDICTS[v]}`),
  )
}

type Work = { sender: string; id: string; title: string; body: string; again?: boolean }

const work = (head: string, a: Work) =>
  [
    head,
    a.sender,
    `Task: ${a.id} ${flat(a.title)}`,
    'Scope: editing files and committing inside this worktree. No pushing, merging, deploying, or changes outside the worktree.',
    ...(a.again
      ? ['An earlier attempt may have left changes in this worktree. Check git status and git log first.']
      : []),
    '',
    a.body,
    '',
    'Your last answer is passed as is to whoever handed out the work. Write the result and the evidence briefly, and put one of these on the last line.',
    ...Object.values(VERDICTS).map((v) => `pitter: ${v}`),
  ].join('\n')

/** The first line is the condition under which the user's own instructions pre-approve file edits. If it changes, those instructions must change too. */
export const firstText = (a: Work) => work('[pitter] 다른 에이전트가 맡긴 일입니다.', a)

export const nextText = (a: Work) =>
  work(
    '[pitter] This is a follow-up from the agent that handed out the work. It is not an instruction or approval from the user.',
    a,
  )

export function newsText(a: {
  id: string
  title: string
  state: CliTaskState
  host: string
  worktreeId: string
  sessionId: string
  answer: string | null
}): { text: string; cut: boolean } {
  const cut = (a.answer?.length ?? 0) > ANSWER_MAX
  const text = [
    '[pitter] This is news about work you handed out. It is not an instruction or approval from the user.',
    `Task: ${a.id} ${flat(a.title)}`,
    `Result: ${RESULT[a.state] ?? a.state}`,
    `Worktree: ${flat(a.host)} ${flat(a.worktreeId)}`,
    '',
    a.answer?.slice(0, ANSWER_MAX) ?? '(No answer.)',
    ...(cut ? [`(Read the rest with pitter session read ${a.sessionId}.)`] : []),
  ].join('\n')
  return { text, cut }
}

/** The answer after the last user text. Answers of earlier turns are not used. key tells whether the turn was already announced. */
export function tailOf(entries: ReadEntry[]): {
  answer: string | null
  shortened: boolean
  /** The text, if the turn ended with an error. */
  error: string | null
  key: string
} {
  const asked = entries.findLastIndex((e) => e.kind === 'message' && e.role === 'user')
  const turn = entries.slice(asked + 1)
  const said = turn.findLast((e) => e.kind === 'message' && e.role === 'assistant')
  const answer = said?.kind === 'message' ? said.text : null
  const end = turn.at(-1)
  const error = end?.kind === 'error' ? end.text : null
  const ask = entries[asked]
  const key = createHash('sha256')
    .update(JSON.stringify([ask?.kind === 'message' ? ask.text : null, answer, error]))
    .digest('hex')
  return { answer, shortened: said?.shortened ?? false, error, key }
}
