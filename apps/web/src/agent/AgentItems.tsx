import { TurnActivity } from './TurnActivity.js'
import type { PullRequest } from '@pitter/protocol'
import { usePitterSettings } from '../settings/SettingsProvider.js'
import { MessageTime, MessageCalendar } from './MessageTime.js'
import { readQuote } from './reply.js'
import { ApprovalCard } from './ApprovalCard.js'
import { TurnClock, NewMessages } from './ChatProgress.js'
import { Byline } from '../chrome/Channels.js'
import { turnActivity, type AgentAnswer, type AgentItem } from '@pitter/protocol'
import { createContext, memo, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { AnswerOutcome } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { ArrowUp, Copy, Reply } from 'lucide-react'
import { TranscriptContext, VirtualRows, type Row } from './VirtualRows.js'
import { Markdown } from './Markdown.js'
import { QuestionCard } from './QuestionCard.js'
import { badTurn, groupTools, Reasoning, ToolLine, ToolRun } from './ToolLines.js'
import { FileChip, SentImage } from './SentImage.js'
import { Visual, type VisualSource } from './Visual.js'

export type { VisualSource }

type DisplayItem = AgentItem & { localImages?: File[] }
type Props = {
  pr?: PullRequest | undefined
  marker?: string | undefined
  newAt?: string | undefined
  startedAt?: number | undefined
  paged?: boolean
  items: AgentItem[]
  /** Whether the agent is working. The last answer may still be being written. */
  working: boolean
  onApprove(itemId: string, revision: number, optionId: string): void | Promise<boolean>
  onAnswer(itemId: string, revision: number, answers: AgentAnswer[]): Promise<AnswerOutcome>
  /** The session is disconnected or ended, so questions cannot be answered. */
  offline?: boolean
  /** How to read images in answers (must be a stable value). */
  visuals?: VisualSource | undefined
  /** Mobile variant (section 5.3): bubble 82%, approval button h44. */
  mobile?: boolean
}

const Mobile = createContext(false)
const Visuals = createContext<VisualSource | undefined>(undefined)

/** The list of conversation items (01-design-mockup section 4.2). Unknown items are shown as one line too. */
export function AgentItems({
  pr,
  marker,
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
  const summaries = useMemo(() => turnActivity(items), [items])
  const viewport = useContext(TranscriptContext)
  const grouped = useMemo(() => groupTools(items), [items])
  const rows = useMemo(
    () => grouped.filter((row) => Array.isArray(row) || row.kind !== 'turn' || badTurn(row)),
    [grouped],
  )
  // In the virtual list each row is its parent's last child, so DOM order cannot pick out the latest answer.
  const latestResponse = useMemo(
    () => rows.findLast((row) => !Array.isArray(row) && row.kind === 'assistant' && !!row.text),
    [rows],
  )
  const prompt = working && startedAt ? items.findLast((i) => i.kind === 'user' && !i.historical) : undefined
  const render = (row: Row, index: number) => {
    const next = rows[index + 1]
    const last = working && row === grouped.at(-1)
    const content = Array.isArray(row) ? (
      <ToolRun key={row[0]!.id} items={row} live={last} />
    ) : (
      <Item
        key={row.id}
        item={row}
        writing={last}
        latestResponse={row === latestResponse}
        beforeTool={Array.isArray(next) || next?.kind === 'tool'}
        onApprove={onApprove}
        onAnswer={onAnswer}
        offline={offline || !!row.historical}
      />
    )
    const mark = newAt ?? marker
    const marked = mark && (Array.isArray(row) ? row.some((i) => i.id === mark) : row.id === mark)
    const timed = startedAt && prompt === row
    const summary = summaries.get(Array.isArray(row) ? row.at(-1)!.id : row.id)
    if (!summary && !marked && !timed) return content
    return (
      <div key={Array.isArray(row) ? row[0]!.id : row.id}>
        {marked && <NewMessages />}
        {content}
        {summary && <TurnActivity summary={summary} pr={pr} />}
        {timed && <TurnClock key={startedAt} start={startedAt} />}
      </div>
    )
  }
  return (
    <MessageCalendar>
      <Mobile.Provider value={mobile}>
        <Visuals.Provider value={visuals}>
          {viewport && (paged || rows.length > 120) && typeof ResizeObserver === 'function' ? (
            <VirtualRows rows={rows} viewport={viewport} mobile={mobile} render={render} />
          ) : (
            rows.map(render)
          )}
        </Visuals.Provider>
      </Mobile.Provider>
    </MessageCalendar>
  )
}

/** One item. While an answer is being written, only the changed item is redrawn. */
const Item = memo(function Item({
  item,
  writing,
  latestResponse,
  beforeTool,
  onApprove,
  onAnswer,
  offline,
}: {
  item: DisplayItem
  latestResponse: boolean
  beforeTool: boolean
  writing: boolean
  onApprove: Props['onApprove']
  onAnswer: Props['onAnswer']
  offline: boolean
}) {
  const { t } = useI18n()
  const mobile = useContext(Mobile)
  const source = useContext(Visuals)
  switch (item.kind) {
    case 'user': {
      const quote = readQuote(item.text ?? '')
      return (
        <div
          data-item="user"
          aria-busy={item.localImages ? true : undefined}
          data-prompt-id={item.id}
          data-message-id={item.id}
          style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}
        >
          <Byline self />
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
                    <SentImage
                      key={(item.imageKey ?? item.id) + ':' + i}
                      local={item.localImages?.[i]}
                      source={source}
                      itemId={item.imageKey ?? item.id}
                      index={i}
                      name={f}
                      mobile={mobile}
                    />
                  ) : (
                    <FileChip key={i} name={f} />
                  ),
                )}
              </div>
            )}
            {quote ? (
              <>
                <div className="chat-quoted" title={quote.excerpt}>
                  {quote.label ?? t('agent.you')} · {quote.excerpt}
                </div>
                {quote.rest}
              </>
            ) : (
              item.text
            )}
          </div>
          {item.text && <MessageActions item={item} text={item.text} />}
        </div>
      )
    }
    case 'assistant':
      return (
        <Answer id={item.id} compact={beforeTool} latest={latestResponse}>
          <Byline />
          <Parts item={item} writing={writing} />
          {!beforeTool && !writing && item.text && <MessageActions item={item} text={item.text} />}
        </Answer>
      )
    case 'reasoning':
      return <Reasoning text={item.text} live={writing} />
    case 'tool':
      return item.tool ? <ToolLine tool={item.tool} item={item} /> : <Muted>{t('agent.tool')}</Muted>
    case 'approval':
      return item.approval ? (
        <Answer>
          <ApprovalCard
            key={item.revision}
            mobile={mobile}
            item={item}
            approval={item.approval}
            disabled={offline}
            onApprove={onApprove}
          />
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
      // Turn boundaries are normally invisible. Only endings a person should know about, such as failure or cancellation, get one line.
      return badTurn(item) ? <Muted>{t('agent.turn', { state: item.label ?? '' })}</Muted> : null
    default:
      return <Muted>{t('agent.unknown', { kind: item.label ?? item.kind })}</Muted>
  }
})

function MessageActions({ item, text }: { item: DisplayItem; text: string }) {
  const { t } = useI18n()
  const viewport = useContext(TranscriptContext)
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
          <Copy size={14} />
        )}
      </button>
      {viewport?.reply && !item.localImages && (
        <button
          type="button"
          aria-label={t('agent.reply')}
          title={t('agent.reply')}
          onClick={() => viewport.reply?.(item)}
        >
          <Reply size={14} />
        </button>
      )}
      {viewport && item.kind === 'assistant' && (
        <button
          type="button"
          aria-label={t('agent.toTop')}
          title={t('agent.toTop')}
          onClick={(e) => {
            const el = e.currentTarget.closest('[data-message-id]')
            const root = viewport.scroller.current
            if (root && el)
              root.scrollTo({ top: root.scrollTop + el.getBoundingClientRect().top - root.getBoundingClientRect().top })
          }}
        >
          <ArrowUp size={14} />
        </button>
      )}
      {item.observedAt !== undefined && <MessageTime at={item.observedAt} />}
      {result === 'copyFailed' && <small role="alert">{label}</small>}
    </span>
  )
}

/** Shows an answer's text and images in order. */
function Parts({ item, writing }: { item: AgentItem; writing: boolean }) {
  const mobile = useContext(Mobile)
  const source = useContext(Visuals)
  const { settings } = usePitterSettings()
  if (!item.parts) return <Markdown source={JSON.stringify([item.id, 0])} text={item.text ?? ''} />
  return item.parts.map((p, i) => {
    // Hides the marker of an image line that is still being written so it does not flicker.
    if (p.kind === 'text')
      return p.pending && writing ? null : <Markdown source={JSON.stringify([item.id, i])} key={i} text={p.text} />
    if (!settings.nativeChatInlineVisuals)
      return (
        <span key={i} className="mono">
          {p.title || p.file}
        </span>
      )
    return <Visual key={i} source={source} file={p.file} title={p.title} over={p.over} mobile={mobile} />
  })
}

/** Answer: no avatar, uses the full body width. */
function Answer({
  children,
  id,
  compact,
  latest,
}: {
  children: ReactNode
  id?: string
  compact?: boolean
  latest?: boolean
}) {
  return (
    <div
      data-item="answer"
      data-latest-response={latest || undefined}
      data-message-id={id}
      data-before-tool={compact || undefined}
      style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}
    >
      {children}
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
