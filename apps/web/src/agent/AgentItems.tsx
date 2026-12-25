import { turnActivity } from './turn-activity.js'
import { TurnActivity } from './TurnActivity.js'
import type { PullRequest } from '@pitter/protocol'
import { usePitterSettings } from '../settings/SettingsProvider.js'
import { Byline } from '../chrome/Channels.js'
import type { AgentAnswer, AgentItem } from '@pitter/protocol'
import { Fragment, createContext, memo, useContext, useMemo, type ReactNode } from 'react'
import type { AnswerOutcome } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { Markdown } from './Markdown.js'
import { QuestionCard } from './QuestionCard.js'
import { badTurn, groupTools, Reasoning, ToolLine, ToolRun } from './ToolLines.js'
import { FileChip, SentImage } from './SentImage.js'
import { Visual, type VisualSource } from './Visual.js'

export type { VisualSource }

type Props = {
  pr?: PullRequest | undefined
  marker?: string | undefined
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
  pr,
  marker,
  items,
  working,
  visuals,
  onApprove,
  onAnswer,
  offline = false,
  mobile = false,
}: Props) {
  const { t } = useI18n()
  const summaries = useMemo(() => turnActivity(items), [items])
  const rows = useMemo(() => groupTools(items), [items])
  return (
    <Mobile.Provider value={mobile}>
      <Visuals.Provider value={visuals}>
        {rows.map((row, i) => {
          const last = working && i === rows.length - 1
          const tail = Array.isArray(row) ? row.at(-1)! : row
          const summary = summaries.get(tail.id)
          return (
            <Fragment key={Array.isArray(row) ? row[0]!.id : row.id}>
              {Array.isArray(row) ? (
                <ToolRun items={row} live={last} />
              ) : (
                <>
                  {marker === row.id && <div data-new-messages>{t('agent.newMessages')}</div>}
                  <Item item={row} writing={last} onApprove={onApprove} onAnswer={onAnswer} offline={offline} />
                </>
              )}
              {summary && <TurnActivity summary={summary} pr={pr} />}
            </Fragment>
          )
        })}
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
        <div data-item="user" style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <Byline self />
          <div
            style={{
              maxWidth: mobile ? '82%' : '80%',
              padding: '10px 14px',
              borderRadius: 14,
              border: '1px solid var(--chat-bubble-line)',
              background: 'var(--chat-bubble)',
              color: 'var(--text)',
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
        </div>
      )
    case 'assistant':
      return (
        <Answer>
          <Byline />
          <Parts item={item} writing={writing} />
        </Answer>
      )
    case 'reasoning':
      return <Reasoning text={item.text} live={writing} />
    case 'tool':
      return item.tool ? <ToolLine tool={item.tool} /> : <Muted>{t('agent.tool')}</Muted>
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

/** 답의 글과 그림을 순서대로 보인다. */
function Parts({ item, writing }: { item: AgentItem; writing: boolean }) {
  const mobile = useContext(Mobile)
  const source = useContext(Visuals)
  const { settings } = usePitterSettings()
  if (!item.parts) return <Markdown text={item.text ?? ''} />
  return item.parts.map((p, i) => {
    // 쓰이는 중인 그림 줄의 기호는 깜박이지 않게 감춘다.
    if (p.kind === 'text') return p.pending && writing ? null : <Markdown key={i} text={p.text} />
    if (!settings.nativeChatInlineVisuals)
      return (
        <span key={i} className="mono">
          {p.title || p.file}
        </span>
      )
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
