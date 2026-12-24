import type { AgentAnswer, AgentItem, AgentQuestion } from './agent.js'

/** 질문 하나에 쓰던 답. */
export type AnswerDraft = { picked: string[]; typed: string }

/**
 * 질문에 답한 결과. sent: 기기가 받았다. unknown: 받았는지 모른다(같은 답을 다시 보내도 된다).
 * gone: 이미 끝나거나 바뀐 질문이다. unsupported: 기기가 이런 답을 모른다. failed: 보내지 못했다.
 */
export type AnswerOutcome = 'sent' | 'unknown' | 'gone' | 'unsupported' | 'failed'

export const emptyDraft = (q: AgentQuestion): AnswerDraft => ({ picked: [], typed: q.free?.initial ?? '' })

/** 이 질문의 답. 아직 답하지 않았으면 undefined. */
export function answerOf(q: AgentQuestion, d: AnswerDraft): AgentAnswer | undefined {
  const base = { questionId: q.id, optionIds: d.picked }
  if (q.free && d.typed.trim()) return { ...base, other: d.typed }
  if (d.picked.length) return base
  // 빈 글도 답인 질문이다. 건너뛸 수 있으면 빈 칸은 건너뛴 것으로 본다.
  return q.free?.allowEmpty && !q.skippable ? { ...base, other: d.typed } : undefined
}

/** 하나만 고르는 질문은 선택지와 직접 쓴 글 가운데 하나만 답이다. */
export function pickOption(q: AgentQuestion, d: AnswerDraft, id: string): AnswerDraft {
  if (!q.multi) return { picked: [id], typed: '' }
  return { ...d, picked: d.picked.includes(id) ? d.picked.filter((x) => x !== id) : [...d.picked, id] }
}

export const typeAnswer = (q: AgentQuestion, d: AnswerDraft, typed: string): AnswerDraft => ({
  typed,
  picked: q.multi || !typed ? d.picked : [],
})

/** 하나라도 답했고 건너뛸 수 없는 질문에 모두 답했다. */
export function answersReady(questions: AgentQuestion[], drafts: Record<string, AnswerDraft>): boolean {
  const answered = questions.filter((q) => answerOf(q, drafts[q.id]!))
  return answered.length > 0 && questions.every((q) => q.skippable || answered.includes(q))
}

/** 보낼 답. 건너뛴 질문은 빈 답이다. */
export const toAnswers = (questions: AgentQuestion[], drafts: Record<string, AnswerDraft>): AgentAnswer[] =>
  questions.map((q) => answerOf(q, drafts[q.id]!) ?? { questionId: q.id, optionIds: [] })

/** 선택지를 누르면 바로 답이 되는 질문. */
export function isInstant(questions: AgentQuestion[]): boolean {
  const only = questions.length === 1 ? questions[0]! : undefined
  return !!only && !only.multi && !only.free && only.options.length > 0
}

/** 보낸 답을 사람이 읽을 글로. 건너뛰었으면 빈 글이다. */
export function answerText(q: AgentQuestion, answers: AgentAnswer[] | undefined): string {
  const a = answers?.find((x) => x.questionId === q.id)
  const labels = a?.optionIds.map((id) => q.options.find((o) => o.id === id)?.label ?? id) ?? []
  return [...labels, ...(a?.other?.trim() ? [a.other] : [])].join(', ')
}

/** 사람의 답을 기다리는 항목인지. */
export const isPendingAsk = (i: AgentItem): boolean =>
  (i.kind === 'approval' && i.approval?.state === 'pending') || (i.kind === 'question' && i.ask?.state === 'pending')
