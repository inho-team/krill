import type { AgentStatus, AgentSummary, HostSummary } from '@krill/protocol'
import { useState } from 'react'
import { engineOf, EngineMark } from '../agent/EngineMark.js'
import { useI18n } from '../i18n/index.js'
import { ChevronDown } from '../theme/icons.js'

type Props = {
  hosts: HostSummary[]
  agents: Record<string, AgentSummary[]>
  onAttach(hostId: string, sessionId: string): void
}

/** 상태 배지 색(01-design-mockup 4.0.3절 상태 배지 표). */
export const STATUS_BADGE: Record<AgentStatus, { bg: string; fg: string }> = {
  attention: { bg: 'var(--redbg)', fg: 'var(--redtext)' },
  working: { bg: 'var(--tagamber)', fg: 'var(--hash)' },
  idle: { bg: 'var(--taggray)', fg: 'var(--text4)' },
  unknown: { bg: 'var(--taggray)', fg: 'var(--muted)' },
}

/** 왼쪽 Agents 탭: 기기마다 orca 에이전트 세션 목록. 누르면 그 세션 탭을 연다. */
export function AgentsPanel({ hosts, agents, onAttach }: Props) {
  const { t } = useI18n()
  const [folded, setFolded] = useState<Record<string, boolean>>({})
  const withSessions = hosts.filter((h) => (agents[h.id]?.length ?? 0) > 0)
  if (withSessions.length === 0)
    return (
      <div style={{ padding: 24, textAlign: 'center', color: 'var(--muted)' }}>
        <span className="lbl">{t('agents.empty')}</span>
      </div>
    )
  return (
    <div style={{ padding: '4px 6px 12px' }}>
      {withSessions.map((h) => {
        const list = agents[h.id] ?? []
        const isFolded = folded[h.id] ?? false
        return (
          <div key={h.id} role="group" aria-label={h.name}>
            <button
              aria-expanded={!isFolded}
              onClick={() => setFolded((f) => ({ ...f, [h.id]: !isFolded }))}
              style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 6, padding: '8px 6px 4px 10px' }}
            >
              <ChevronDown
                size={10}
                stroke={3}
                style={{
                  color: 'var(--muted)',
                  transform: isFolded ? 'rotate(-90deg)' : undefined,
                  transition: 'transform .15s',
                }}
              />
              <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text3)' }}>{h.name}</span>
              <span style={{ fontSize: 11, color: 'var(--muted)' }}>
                {t('agents.sessions', { count: list.length })}
              </span>
            </button>
            {!isFolded &&
              list.map((s) => <SessionRow key={s.sessionId} s={s} onClick={() => onAttach(s.hostId, s.sessionId)} />)}
          </div>
        )
      })}
    </div>
  )
}

function SessionRow({ s, onClick }: { s: AgentSummary; onClick(): void }) {
  const { t } = useI18n()
  const e = engineOf(s.agent)
  const badge = STATUS_BADGE[s.status]
  const need = s.status === 'attention'
  return (
    <button
      className="row"
      onClick={onClick}
      title={s.title}
      style={{
        width: '100%',
        display: 'flex',
        alignItems: 'flex-start',
        gap: 10,
        padding: '7px 4px 7px 8px',
        borderRadius: 8,
        textAlign: 'left',
      }}
    >
      <span
        aria-hidden="true"
        style={{
          width: 30,
          height: 30,
          flex: 'none',
          borderRadius: '50%',
          background: e.bg,
          color: e.fg,
          fontSize: 13,
          fontWeight: 600,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {e.letter}
      </span>
      <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span
            style={{
              fontSize: 13,
              fontWeight: 600,
              color: 'var(--text)',
              minWidth: 0,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {s.title}
          </span>
          <span
            style={{
              marginLeft: 'auto',
              flex: 'none',
              padding: '1px 6px',
              borderRadius: 4,
              fontSize: 10.5,
              fontWeight: 600,
              lineHeight: '15px',
              background: badge.bg,
              color: badge.fg,
            }}
          >
            {t(`agent.status.${s.status}`)}
          </span>
          <EngineMark agent={s.agent} size={15} />
        </span>
        {s.lastMessage && (
          <span
            style={{
              fontSize: 12,
              color: need ? 'var(--redtext)' : 'var(--text4)',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {s.lastMessage}
          </span>
        )}
      </span>
    </button>
  )
}
