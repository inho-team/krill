import { ANSWER_MAX_BYTES, type AgentAnswer, type AgentItem, type AgentQuestion } from '@pitter/protocol'
import { useId, useRef, useState, type KeyboardEvent } from 'react'
import type { AnswerOutcome } from '../api/store.js'
import { useI18n } from '../i18n/index.js'

type Draft = { picked: string[]; typed: string }

/** 이 질문의 답. 아직 답하지 않았으면 undefined. */
function answerOf(q: AgentQuestion, d: Draft): AgentAnswer | undefined {
  const base = { questionId: q.id, optionIds: d.picked }
  if (q.free && d.typed.trim()) return { ...base, other: d.typed }
  if (d.picked.length) return base
  // 빈 글도 답인 질문이다. 건너뛸 수 있으면 빈 칸은 건너뛴 것으로 본다.
  return q.free?.allowEmpty && !q.skippable ? { ...base, other: d.typed } : undefined
}

/** 에이전트의 질문. 기기가 답을 받은 것은 구독으로 온 상태(resolved)로만 보인다. revision이 바뀌면 새로 그린다. */
export function QuestionCard({
  item,
  ask,
  mobile,
  disabled,
  onAnswer,
}: {
  item: AgentItem
  ask: NonNullable<AgentItem['ask']>
  mobile: boolean
  /** 기기나 서버와 끊겨 답할 수 없다. */
  disabled: boolean
  onAnswer(itemId: string, revision: number, answers: AgentAnswer[]): Promise<AnswerOutcome>
}) {
  const { t } = useI18n()
  const group = useId()
  const [drafts, setDrafts] = useState<Record<string, Draft>>(() =>
    Object.fromEntries(ask.questions.map((q) => [q.id, { picked: [], typed: q.free?.initial ?? '' }])),
  )
  const [outcome, setOutcome] = useState<AnswerOutcome | 'sending' | 'tooLong'>()
  const busy = useRef(false)
  const pending = ask.state === 'pending'
  const locked = disabled || outcome === 'sending' || outcome === 'sent'

  const submit = async (from: Record<string, Draft>) => {
    const answers = ask.questions.map((q) => answerOf(q, from[q.id]!) ?? { questionId: q.id, optionIds: [] })
    if (answers.some((a) => new TextEncoder().encode(a.other).length > ANSWER_MAX_BYTES)) return setOutcome('tooLong')
    // 상태가 다시 그려지기 전의 두 번째 누름도 막는다.
    if (busy.current) return
    busy.current = true
    setOutcome('sending')
    const got = await onAnswer(item.id, item.revision, answers)
    busy.current = got === 'sent'
    setOutcome(got)
  }
  const answered = ask.questions.filter((q) => answerOf(q, drafts[q.id]!))
  const ready = !locked && answered.length > 0 && ask.questions.every((q) => q.skippable || answered.includes(q))
  const only = ask.questions.length === 1 ? ask.questions[0]! : undefined
  const instant = !!only && !only.multi && !only.free && only.options.length > 0

  const pick = (q: AgentQuestion, id: string) => {
    const d = drafts[q.id]!
    const picked = !q.multi ? [id] : d.picked.includes(id) ? d.picked.filter((x) => x !== id) : [...d.picked, id]
    // 하나만 고르는 질문은 선택지와 직접 쓴 글 가운데 하나만 답이다.
    const next = { ...drafts, [q.id]: { picked, typed: q.multi ? d.typed : '' } }
    setDrafts(next)
    if (instant) void submit(next)
  }
  const type = (q: AgentQuestion, typed: string) =>
    setDrafts({ ...drafts, [q.id]: { typed, picked: q.multi || !typed ? drafts[q.id]!.picked : [] } })
  const onEnter = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.keyCode === 229) return
    e.preventDefault()
    if (ready) void submit(drafts)
  }

  const note =
    outcome === 'unknown' || outcome === 'unsupported' || outcome === 'gone' || outcome === 'tooLong'
      ? t(`question.${outcome}`)
      : undefined
  return (
    <div
      data-item="question"
      style={{
        border: `1px solid ${pending ? 'var(--amberline)' : 'var(--line2)'}`,
        borderRadius: mobile ? 12 : 8,
        padding: mobile ? 12 : '12px 14px',
        background: pending ? 'var(--amberrow)' : 'var(--surface)',
        display: 'flex',
        flexDirection: 'column',
        gap: 14,
      }}
    >
      {ask.questions.map((q) => (
        <div
          key={q.id}
          role="group"
          aria-labelledby={`${group}-${q.id}`}
          style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}
        >
          <div>
            <div style={{ fontSize: 11.5, color: 'var(--muted)' }}>{q.header ?? t('agent.question')}</div>
            <div
              id={`${group}-${q.id}`}
              style={{ fontWeight: 600, color: 'var(--text)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
            >
              {q.text}
            </div>
            {pending && q.multi && <div style={{ fontSize: 12, color: 'var(--muted)' }}>{t('question.multi')}</div>}
          </div>
          {pending ? (
            <>
              {q.options.map((o) => (
                <label
                  key={o.id}
                  className="question-option"
                  style={{ minHeight: mobile ? 44 : 32, padding: mobile ? '10px 12px' : '6px 10px' }}
                >
                  <input
                    type={q.multi ? 'checkbox' : 'radio'}
                    name={`${group}-${q.id}`}
                    checked={drafts[q.id]!.picked.includes(o.id)}
                    disabled={locked}
                    onChange={() => pick(q, o.id)}
                  />
                  <span style={{ minWidth: 0, flex: 1 }}>
                    <span style={{ color: 'var(--text)' }}>{o.label}</span>
                    {o.description && (
                      <span style={{ display: 'block', fontSize: 12.5, color: 'var(--muted)' }}>{o.description}</span>
                    )}
                    {o.preview && (
                      <pre className="mono" tabIndex={0}>
                        {o.preview}
                      </pre>
                    )}
                  </span>
                </label>
              ))}
              {q.free && (
                <FreeText
                  label={t('question.other')}
                  free={q.free}
                  value={drafts[q.id]!.typed}
                  disabled={locked}
                  mobile={mobile}
                  onChange={(v) => type(q, v)}
                  onEnter={onEnter}
                />
              )}
            </>
          ) : (
            ask.state === 'resolved' && (
              <div style={{ fontSize: 12.5, color: 'var(--muted)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                {t('agent.answered', { option: answerText(q, ask.answers) || t('question.skipped') })}
              </div>
            )
          )}
        </div>
      ))}
      {ask.state === 'cancelled' && (
        <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>{t('question.cancelled')}</div>
      )}
      {pending && note && (
        <div role="alert" style={{ fontSize: 12.5, color: 'var(--redtext)' }}>
          {note}
        </div>
      )}
      {pending && !instant && (
        <button
          disabled={!ready}
          onClick={() => void submit(drafts)}
          style={{
            alignSelf: mobile ? 'stretch' : 'flex-start',
            height: mobile ? 44 : 28,
            padding: '0 12px',
            borderRadius: mobile ? 10 : 6,
            fontSize: mobile ? 14 : 12.5,
            fontWeight: 500,
            background: 'var(--accent)',
            color: '#1b1c1f',
            opacity: ready ? 1 : 0.45,
          }}
        >
          {t(outcome === 'sending' || outcome === 'sent' ? 'question.sending' : 'question.send')}
        </button>
      )}
    </div>
  )
}

function answerText(q: AgentQuestion, answers: AgentAnswer[] | undefined): string {
  const a = answers?.find((x) => x.questionId === q.id)
  const labels = a?.optionIds.map((id) => q.options.find((o) => o.id === id)?.label ?? id) ?? []
  return [...labels, ...(a?.other?.trim() ? [a.other] : [])].join(', ')
}

function FreeText(p: {
  label: string
  free: NonNullable<AgentQuestion['free']>
  value: string
  disabled: boolean
  mobile: boolean
  onChange(value: string): void
  onEnter(e: KeyboardEvent): void
}) {
  const shared = {
    'aria-label': p.label,
    placeholder: p.free.placeholder ?? p.label,
    value: p.value,
    disabled: p.disabled,
    className: 'question-text',
    // iOS는 16px보다 작은 칸을 누르면 화면을 키운다.
    style: { fontSize: p.mobile ? 16 : 13, minHeight: p.mobile ? 44 : 32 },
  }
  return p.free.multiline ? (
    <textarea rows={3} {...shared} onChange={(e) => p.onChange(e.target.value)} />
  ) : (
    <input type="text" {...shared} onChange={(e) => p.onChange(e.target.value)} onKeyDown={p.onEnter} />
  )
}
