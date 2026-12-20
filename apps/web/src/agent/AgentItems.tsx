import type { AgentItem } from '@krill/protocol'
import { createContext, memo, useContext, useState, type ReactNode } from 'react'
import { useI18n } from '../i18n/index.js'
import { engineOf } from './EngineMark.js'
import { Markdown } from './Markdown.js'
import { Visual, type VisualSource } from './Visual.js'

export type { VisualSource }

type Props = {
  items: AgentItem[]
  agent: string
  /** 에이전트가 일하는 중인지. 마지막 답이 쓰이는 중일 수 있다. */
  working: boolean
  onApprove(itemId: string, revision: number, optionId: string): void
  /** 답 안의 그림을 읽는 방법(바뀌지 않는 값이어야 한다). */
  visuals?: VisualSource | undefined
  /** 모바일 변형(5.3절): 아바타 없음, 말풍선 r14 82%, 승인 버튼 h44. */
  mobile?: boolean
}

const Mobile = createContext(false)
const Visuals = createContext<VisualSource | undefined>(undefined)

/** 대화 항목 목록(01-design-mockup 4.2절). 모르는 항목도 줄 하나로 보인다. */
export function AgentItems({ items, agent, working, visuals, onApprove, mobile = false }: Props) {
  return (
    <Mobile.Provider value={mobile}>
      <Visuals.Provider value={visuals}>
        {items.map((item, i) => (
          <Item
            key={item.id}
            item={item}
            agent={agent}
            writing={working && i === items.length - 1}
            onApprove={onApprove}
          />
        ))}
      </Visuals.Provider>
    </Mobile.Provider>
  )
}

/** 항목 하나. 답이 쓰이는 동안 바뀐 항목만 다시 그린다. */
const Item = memo(function Item({
  item,
  agent,
  writing,
  onApprove,
}: {
  item: AgentItem
  agent: string
  writing: boolean
  onApprove: Props['onApprove']
}) {
  const { t } = useI18n()
  const mobile = useContext(Mobile)
  switch (item.kind) {
    case 'user':
      return (
        <div data-item="user" style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <div
            style={{
              maxWidth: mobile ? '82%' : '75%',
              padding: '10px 14px',
              borderRadius: mobile ? 14 : 12,
              background: 'var(--active)',
              whiteSpace: 'pre-wrap',
              overflowWrap: 'anywhere',
              lineHeight: mobile ? 1.55 : 1.5,
            }}
          >
            {item.text}
          </div>
        </div>
      )
    case 'assistant':
      return (
        <Answer agent={agent}>
          <Parts item={item} writing={writing} />
        </Answer>
      )
    case 'reasoning':
      return <Reasoning text={item.text} />
    case 'tool':
      return item.tool ? (
        <Answer agent={agent}>
          <ToolCard tool={item.tool} />
        </Answer>
      ) : (
        <Muted>{t('agent.tool')}</Muted>
      )
    case 'approval':
      return item.approval ? (
        <Answer agent={agent}>
          <ApprovalCard item={item} approval={item.approval} onApprove={onApprove} />
        </Answer>
      ) : (
        <Muted>{t('agent.unknown', { kind: 'approval' })}</Muted>
      )
    case 'question':
      return (
        <Answer agent={agent}>
          <div
            style={{
              padding: '10px 12px',
              borderRadius: 8,
              border: '1px solid var(--line2)',
              background: 'var(--surface)',
            }}
          >
            <div className="mono" style={{ fontSize: 11, color: 'var(--muted)' }}>
              {t('agent.question')}
            </div>
            <div style={{ whiteSpace: 'pre-wrap' }}>{item.text}</div>
          </div>
        </Answer>
      )
    case 'diff':
      return <Muted mono>{t('agent.diff', { path: item.label ?? '' })}</Muted>
    case 'status':
      return <Muted>{item.text ?? item.label}</Muted>
    case 'turn':
      // 턴 경계는 평소에는 보이지 않는다. 실패·취소처럼 사람이 알아야 할 끝만 한 줄로 낸다.
      return /fail|cancel|interrupt|abort|error/i.test(item.label ?? '') ? (
        <Muted>{t('agent.turn', { state: item.label ?? '' })}</Muted>
      ) : null
    default:
      return <Muted>{t('agent.unknown', { kind: item.label ?? item.kind })}</Muted>
  }
})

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

/** 답: 엔진 표식 아바타 24 + 본문. */
function Answer({ agent, children }: { agent: string; children: ReactNode }) {
  const e = engineOf(agent)
  if (useContext(Mobile))
    return (
      <div
        data-item="answer"
        style={{ display: 'flex', flexDirection: 'column', gap: 8, lineHeight: 1.55, color: 'var(--text2)' }}
      >
        {children}
      </div>
    )
  return (
    <div data-item="answer" style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
      <span
        aria-hidden="true"
        style={{
          width: 24,
          height: 24,
          flex: 'none',
          borderRadius: 6,
          background: 'var(--amberbg)',
          color: 'var(--accent)',
          fontSize: 11,
          fontWeight: 700,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {e.letter}
      </span>
      <div
        style={{
          flex: 1,
          minWidth: 0,
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
          lineHeight: 1.6,
          color: 'var(--text2)',
        }}
      >
        {children}
      </div>
    </div>
  )
}

function ToolCard({ tool }: { tool: NonNullable<AgentItem['tool']> }) {
  const { t } = useI18n()
  const mobile = useContext(Mobile)
  const [open, setOpen] = useState(false)
  const state = {
    completed: { label: t('agent.tool.completed'), color: 'var(--green)' },
    running: { label: t('agent.tool.running'), color: 'var(--muted)' },
    failed: { label: t('agent.tool.failed'), color: 'var(--redtext)' },
  }[tool.state]
  return (
    <div
      data-item="tool"
      style={{
        border: '1px solid var(--line2)',
        borderRadius: mobile ? 10 : 8,
        padding: '10px 12px',
        background: 'var(--surface)',
      }}
    >
      <button
        onClick={() => tool.output && setOpen((o) => !o)}
        title={tool.name}
        style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 10, textAlign: 'left' }}
      >
        {!mobile && (
          <span className="mono" style={{ fontSize: 11, color: 'var(--muted)' }}>
            {t('agent.tool')}
          </span>
        )}
        <span
          className="mono"
          style={{
            flex: 1,
            minWidth: 0,
            fontSize: 12,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {tool.input || tool.name}
        </span>
        <span style={{ fontSize: mobile ? 12 : 11, color: state.color }}>{state.label}</span>
      </button>
      {open && tool.output && (
        <pre
          className="mono"
          style={{
            margin: '8px 0 0',
            maxHeight: 240,
            overflow: 'auto',
            fontSize: 11.5,
            color: 'var(--text4)',
            whiteSpace: 'pre-wrap',
          }}
        >
          {tool.output}
        </pre>
      )}
    </div>
  )
}

function ApprovalCard({
  item,
  approval,
  onApprove,
}: {
  item: AgentItem
  approval: NonNullable<AgentItem['approval']>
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
        padding: mobile ? 12 : '10px 12px',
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

function Reasoning({ text }: { text?: string }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const mobile = useContext(Mobile)
  return (
    <div data-item="reasoning" style={{ paddingLeft: mobile ? 0 : 34 }}>
      <button onClick={() => setOpen((o) => !o)} style={{ fontSize: 12, color: 'var(--muted)' }}>
        {t('agent.thinking')}
      </button>
      {open && text && (
        <div style={{ marginTop: 4, fontSize: 12, color: 'var(--muted)', whiteSpace: 'pre-wrap' }}>{text}</div>
      )}
    </div>
  )
}

function Muted({ children, mono }: { children: ReactNode; mono?: boolean }) {
  const mobile = useContext(Mobile)
  return (
    <div
      data-item="muted"
      className={mono ? 'mono' : undefined}
      style={{ paddingLeft: mobile ? 0 : 34, fontSize: 12, color: 'var(--muted)', whiteSpace: 'pre-wrap' }}
    >
      {children}
    </div>
  )
}
