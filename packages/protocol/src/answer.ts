import type { AgentAnswer, AgentItem, AgentQuestion } from './agent.js'

/** The answer being written for one question. */
export type AnswerDraft = { picked: string[]; typed: string }

/**
 * Result of answering a question. sent: the device received it. unknown: we do not know if it was received (the same answer may be sent again).
 * gone: the question already ended or changed. unsupported: the device does not know this kind of answer. failed: it could not be sent.
 */
export type AnswerOutcome = 'sent' | 'unknown' | 'gone' | 'unsupported' | 'failed'

export const emptyDraft = (q: AgentQuestion): AnswerDraft => ({ picked: [], typed: q.free?.initial ?? '' })

/** The answer to this question. undefined if not answered yet. */
export function answerOf(q: AgentQuestion, d: AnswerDraft): AgentAnswer | undefined {
  const base = { questionId: q.id, optionIds: d.picked }
  if (q.free && d.typed.trim()) return { ...base, other: d.typed }
  if (d.picked.length) return base
  // For this question, empty text is also an answer. If it can be skipped, an empty field counts as skipped.
  return q.free?.allowEmpty && !q.skippable ? { ...base, other: d.typed } : undefined
}

/** For a single-choice question, only one of the options and the typed text is the answer. */
export function pickOption(q: AgentQuestion, d: AnswerDraft, id: string): AnswerDraft {
  if (!q.multi) return { picked: [id], typed: '' }
  return { ...d, picked: d.picked.includes(id) ? d.picked.filter((x) => x !== id) : [...d.picked, id] }
}

export const typeAnswer = (q: AgentQuestion, d: AnswerDraft, typed: string): AnswerDraft => ({
  typed,
  picked: q.multi || !typed ? d.picked : [],
})

/** At least one is answered, and so is every question that cannot be skipped. */
export function answersReady(questions: AgentQuestion[], drafts: Record<string, AnswerDraft>): boolean {
  const answered = questions.filter((q) => answerOf(q, drafts[q.id]!))
  return answered.length > 0 && questions.every((q) => q.skippable || answered.includes(q))
}

/** The answers to send. A skipped question gets an empty answer. */
export const toAnswers = (questions: AgentQuestion[], drafts: Record<string, AnswerDraft>): AgentAnswer[] =>
  questions.map((q) => answerOf(q, drafts[q.id]!) ?? { questionId: q.id, optionIds: [] })

/** A question whose option is the answer as soon as it is pressed. */
export function isInstant(questions: AgentQuestion[]): boolean {
  const only = questions.length === 1 ? questions[0]! : undefined
  return !!only && !only.multi && !only.free && only.options.length > 0
}

/** The sent answer as readable text. Empty if skipped. */
export function answerText(q: AgentQuestion, answers: AgentAnswer[] | undefined): string {
  const a = answers?.find((x) => x.questionId === q.id)
  const labels = a?.optionIds.map((id) => q.options.find((o) => o.id === id)?.label ?? id) ?? []
  return [...labels, ...(a?.other?.trim() ? [a.other] : [])].join(', ')
}

/** Whether the item is waiting for a person's answer. */
export const isPendingAsk = (i: AgentItem): boolean =>
  (i.kind === 'approval' && i.approval?.state === 'pending') || (i.kind === 'question' && i.ask?.state === 'pending')
