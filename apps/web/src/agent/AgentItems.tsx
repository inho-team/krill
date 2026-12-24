import { TurnClock, NewMessages } from './ChatProgress.js'
import type { AgentAnswer, AgentItem } from '@pitter/protocol'
import { createContext, memo, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { AnswerOutcome } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { CopyIcon } from '../theme/icons.js'
import { TranscriptContext, VirtualRows, type Row } from './VirtualRows.js'
import { Markdown } from './Markdown.js'
import { QuestionCard } from './QuestionCard.js'
import { badTurn, groupTools, Reasoning, ToolLine, ToolRun } from './ToolLines.js'
import { FileChip, SentImage } from './SentImage.js'
import { Visual, type VisualSource } from './Visual.js'

export type { VisualSource }

type Props = {
  newAt?: string | undefined
  startedAt?: number | undefined
  paged?: boolean
  items: AgentItem[]
  /** 에이전트가 일하는 중인지. 마지막 답이 쓰이는 중일 수 있다. */
  working: boolean
  onApprove(itemId: string, revision: number, optionId: string): void
  onAnswer(itemId: string, revision: number, answers: AgentAnswer[]): Promise<AnswerOutcome>
  /** 끊겼거나 끝난 세션이라 질문에 답할 수 없다. */
  offline?: boolean
  /** 답 안의 그림을 읽는 방법(바뀌지 않는 값이어야 한다). */
  visuals?: VisualSource | undefined
  /** 모바일 변형(5.3절): 말풍선 82%, 승인 버튼 h44. */
  mobile?: boolean
}

const Mobile = createContext(false)
const Visuals = createContext<VisualSource | undefined>(undefined)

/** 대화 항목 목록(01-design-mockup 4.2절). 모르는 항목도 줄 하나로 보인다. */
export function AgentItems({
  newAt,
  startedAt,
  paged,
  items,
  working,
  visuals,
  onApprove,
  onAnswer,
  offline = false,
  mobile = false,
}: Props) {
  const viewport = useContext(TranscriptContext)
  const grouped = useMemo(() => groupTools(items), [items])
  const rows = useMemo(
    () => grouped.filter((row) => Array.isArray(row) || row.kind !== 'turn' || badTurn(row)),
    [grouped],
  )
  const prompt = working && startedAt ? items.findLast((i) => i.kind === 'user' && !i.historical) : undefined
  const render = (row: Row) => {
    const last = working && row === grouped.at(-1)
    const content = Array.isArray(row) ? (
      <ToolRun key={row[0]!.id} items={row} live={last} />
    ) : (
      <Item
        key={row.id}
        item={row}
        writing={last}
        onApprove={onApprove}
        onAnswer={onAnswer}
        offline={offline || !!row.historical}
      />
    )
    const marked = newAt && (Array.isArray(row) ? row.some((i) => i.id === newAt) : row.id === newAt)
    const timed = startedAt && prompt === row
    if (!marked && !timed) return content
    return (
      <div key={Array.isArray(row) ? row[0]!.id : row.id}>
        {marked && <NewMessages />}
        {content}
        {timed && <TurnClock key={startedAt} start={startedAt} />}
      </div>
    )
  }
  return (
    <Mobile.Provider value={mobile}>
      <Visuals.Provider value={visuals}>
        {viewport && (paged || rows.length > 120) && typeof ResizeObserver === 'function' ? (
          <VirtualRows rows={rows} viewport={viewport} mobile={mobile} render={render} />
        ) : (
          rows.map(render)
        )}
      </Visuals.Provider>
    </Mobile.Provider>
  )
}

/** 항목 하나. 답이 쓰이는 동안 바뀐 항목만 다시 그린다. */
const Item = memo(function Item({
  item,
  writing,
  onApprove,
  onAnswer,
  offline,
}: {
  item: AgentItem
  writing: boolean
  onApprove: Props['onApprove']
  onAnswer: Props['onAnswer']
  offline: boolean
}) {
  const { t } = useI18n()
  const mobile = useContext(Mobile)
  const source = useContext(Visuals)
  switch (item.kind) {
    case 'user':
      return (
        <div
          data-item="user"
          data-prompt-id={item.id}
          style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}
        >
          <div
            style={{
              maxWidth: mobile ? '82%' : '80%',
              padding: '10px 14px',
              borderRadius: 14,
              border: '1px solid var(--chat-bubble-line)',
              background: 'var(--chat-bubble)',
              color: 'var(--chat-strong)',
              whiteSpace: 'pre-wrap',
              wordBreak: 'keep-all',
              overflowWrap: 'anywhere',
            }}
          >
            {!!item.files?.length && (
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'flex-start',
                  gap: 6,
                  marginBottom: item.text ? 6 : 0,
                }}
              >
                {item.files.map((f, i) =>
                  i < (item.images ?? 0) && source?.image ? (
                    <SentImage key={i} source={source} itemId={item.id} index={i} name={f} mobile={mobile} />
                  ) : (
                    <FileChip key={i} name={f} />
                  ),
                )}
              </div>
            )}
            {item.text}
          </div>
          {!mobile && item.text && <CopyMessage text={item.text} />}
        </div>
      )
    case 'assistant':
      return (
        <Answer>
          <Parts item={item} writing={writing} />
          {!mobile && !writing && item.text && <CopyMessage text={item.text} />}
        </Answer>
      )
    case 'reasoning':
      return <Reasoning text={item.text} live={writing} />
    case 'tool':
      return item.tool ? <ToolLine tool={item.tool} item={item} /> : <Muted>{t('agent.tool')}</Muted>
    case 'approval':
      return item.approval ? (
        <Answer>
          <ApprovalCard item={item} approval={item.approval} disabled={offline} onApprove={onApprove} />
        </Answer>
      ) : (
        <Muted>{t('agent.unknown', { kind: 'approval' })}</Muted>
      )
    case 'question':
      return item.ask ? (
        <Answer>
          <QuestionCard
            key={item.revision}
            item={item}
            ask={item.ask}
            mobile={mobile}
            disabled={offline}
            onAnswer={onAnswer}
          />
        </Answer>
      ) : (
        <Muted>{t('agent.unknown', { kind: 'question' })}</Muted>
      )
    case 'diff':
      return <Muted mono>{t('agent.diff', { path: item.label ?? '' })}</Muted>
    case 'status':
      return <Muted>{item.text ?? item.label}</Muted>
    case 'turn':
      // 턴 경계는 평소에는 보이지 않는다. 실패·취소처럼 사람이 알아야 할 끝만 한 줄로 낸다.
      return badTurn(item) ? <Muted>{t('agent.turn', { state: item.label ?? '' })}</Muted> : null
    default:
      return <Muted>{t('agent.unknown', { kind: item.label ?? item.kind })}</Muted>
  }
})

function CopyMessage({ text }: { text: string }) {
  const { t } = useI18n()
  const [result, setResult] = useState<'copied' | 'copyFailed' | null>(null)
  useEffect(() => {
    if (!result) return
    const timer = setTimeout(() => setResult(null), 1800)
    return () => clearTimeout(timer)
  }, [result])
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setResult('copied')
    } catch {
      setResult('copyFailed')
    }
  }
  const label = result ? t(`agent.code.${result}`) : t('agent.copyMessage')
  return (
    <span className="message-actions">
      <button
        type="button"
        aria-label={label}
        title={label}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => void copy()}
      >
        {result === 'copied' ? (
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden="true"
          >
            <path d="m5 12 4 4L19 6" />
          </svg>
        ) : (
          <CopyIcon size={14} />
        )}
      </button>
      {result === 'copyFailed' && <small role="alert">{label}</small>}
    </span>
  )
}

/** 답의 글과 그림을 순서대로 보인다. */
function Parts({ item, writing }: { item: AgentItem; writing: boolean }) {
  const mobile = useContext(Mobile)
  const source = useContext(Visuals)
  if (!item.parts) return <Markdown text={item.text ?? ''} />
  return item.parts.map((p, i) => {
    // 쓰이는 중인 그림 줄의 기호는 깜박이지 않게 감춘다.
    if (p.kind === 'text') return p.pending && writing ? null : <Markdown key={i} text={p.text} />
    return <Visual key={i} source={source} file={p.file} title={p.title} over={p.over} mobile={mobile} />
  })
}

/** 답: 아바타 없이 본문 폭을 다 쓴다. */
function Answer({ children }: { children: ReactNode }) {
  return (
    <div data-item="answer" style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
      {children}
    </div>
  )
}

function ApprovalCard({
  item,
  approval,
  disabled,
  onApprove,
}: {
  item: AgentItem
  approval: NonNullable<AgentItem['approval']>
  /** 연결이 끊겨 답을 보낼 수 없다. */
  disabled: boolean
  onApprove: Props['onApprove']
}) {
  const { t } = useI18n()
  const mobile = useContext(Mobile)
  const pending = approval.state === 'pending'
  const selected = approval.options.find((o) => o.id === approval.selected)?.label ?? approval.selected
  return (
    <div
      data-item="approval"
      style={{
        border: `1px solid ${pending ? 'var(--amberline)' : 'var(--line2)'}`,
        borderRadius: mobile ? 12 : 8,
        padding: mobile ? 12 : '12px 14px',
        background: pending ? 'var(--amberrow)' : 'var(--surface)',
        display: 'flex',
        flexDirection: 'column',
        gap: mobile ? 10 : 8,
      }}
    >
      <div style={{ fontWeight: 600, color: 'var(--text)' }}>{approval.title}</div>
      {approval.detail && (
        <pre
          className="mono"
          style={{ margin: 0, fontSize: 12, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', color: 'var(--text4)' }}
        >
          {approval.detail}
        </pre>
      )}
      {pending ? (
        <div style={{ display: 'flex', flexWrap: mobile ? 'nowrap' : 'wrap', gap: mobile ? 8 : 6 }}>
          {approval.options.map((o) => {
            const allow = /allow|accept|approve|yes/i.test(o.intent)
            return (
              <button
                key={o.id}
                disabled={disabled}
                onClick={() => onApprove(item.id, item.revision, o.id)}
                style={{
                  ...(mobile ? { flex: 1 } : {}),
                  height: mobile ? 44 : 28,
                  padding: '0 12px',
                  borderRadius: mobile ? 10 : 6,
                  fontSize: mobile ? 14 : 12.5,
                  fontWeight: 500,
                  background: allow ? 'var(--accent)' : 'transparent',
                  color: allow ? '#1b1c1f' : 'var(--text)',
                  border: allow ? 'none' : '1px solid var(--line3)',
                  ...(disabled ? { opacity: 0.45 } : {}),
                }}
              >
                {o.label}
              </button>
            )
          })}
        </div>
      ) : (
        <div style={{ fontSize: 12, color: 'var(--muted)' }}>{t('agent.answered', { option: selected ?? '' })}</div>
      )}
    </div>
  )
}

function Muted({ children, mono }: { children: ReactNode; mono?: boolean }) {
  return (
    <div
      data-item="muted"
      className={mono ? 'mono' : undefined}
      style={{ fontSize: 12, color: 'var(--muted)', whiteSpace: 'pre-wrap' }}
    >
      {children}
    </div>
  )
}
