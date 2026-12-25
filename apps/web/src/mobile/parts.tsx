import type { AgentStatus, AgentSummary } from '@pitter/protocol'
import type { CSSProperties, ReactNode } from 'react'
import { EngineMark } from '../agent/EngineMark.js'
import { dotColor } from '../chrome/TabMarks.js'

/** 모바일 44×44 아이콘 버튼(5.0절 터치 대상). */
export function IconButton(p: {
  label: string
  disabled?: boolean
  onClick(): void
  children: ReactNode
  style?: CSSProperties
}) {
  return (
    <button
      aria-label={p.label}
      title={p.label}
      disabled={p.disabled}
      onClick={p.onClick}
      style={{
        width: 44,
        height: 44,
        flex: 'none',
        borderRadius: 10,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        color: 'var(--text3)',
        ...p.style,
        ...(p.disabled ? { opacity: 0.45 } : {}),
      }}
    >
      {p.children}
    </button>
  )
}

export function StatusDot({ status }: { status: AgentStatus | undefined }) {
  const color = dotColor(status)
  return color ? (
    <span
      aria-hidden="true"
      data-dot={status}
      style={{ width: 6, height: 6, flex: 'none', borderRadius: '50%', background: color }}
    />
  ) : null
}

/** 에이전트 세션 한 줄(엔진 표식 + 제목 + 상태 점). */
export function SessionRow({ s, onClick, indent = 0 }: { s: AgentSummary; onClick(): void; indent?: number }) {
  return (
    <button
      onClick={onClick}
      style={{
        width: '100%',
        height: 44,
        padding: `0 14px 0 ${14 + indent}px`,
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        textAlign: 'left',
        borderTop: '1px solid var(--line)',
        color: 'var(--text2)',
      }}
    >
      <EngineMark agent={s.agent} size={17} />
      <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {s.title}
      </span>
      <StatusDot status={s.status} />
    </button>
  )
}
