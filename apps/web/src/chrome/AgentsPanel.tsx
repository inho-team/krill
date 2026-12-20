import {
  memberSession,
  memberStatus,
  type AgentStatus,
  type AgentSummary,
  type BrowserSpaceView,
  type HostSummary,
  type Member,
  type MemberStatus,
  type Team,
} from '@krill/protocol'
import { useState, type CSSProperties } from 'react'
import { engineOf, EngineMark } from '../agent/EngineMark.js'
import { SpaceList } from '../browser/SpaceList.js'
import { useI18n } from '../i18n/index.js'
import { ChevronDown, GlobeIcon, PencilIcon, WorkflowIcon } from '../theme/icons.js'

type Props = {
  hosts: HostSummary[]
  agents: Record<string, AgentSummary[]>
  teams: Team[]
  members: Member[]
  /** 에이전트의 브라우저 공간(데스크톱 앱만). */
  spaces?: BrowserSpaceView[]
  onSpace?(spaceId: string): void
  onAttach(hostId: string, sessionId: string): void
  onMember(memberId: string): void
  onEditMember(memberId: string): void
  onEditTeam?(teamId: string): void
  onTeamWorkflow?(teamId: string): void
  onMemberWorkflow?(memberId: string): void
}

/** 상태 배지 색(01-design-mockup 4.0.3절 상태 배지 표). */
export const STATUS_BADGE: Record<AgentStatus, { bg: string; fg: string }> = {
  attention: { bg: 'var(--redbg)', fg: 'var(--redtext)' },
  working: { bg: 'var(--tagamber)', fg: 'var(--hash)' },
  idle: { bg: 'var(--taggray)', fg: 'var(--text4)' },
  unknown: { bg: 'var(--taggray)', fg: 'var(--muted)' },
}

/** 팀원 상태 배지 색(4.0.3절). */
export const MEMBER_BADGE: Record<MemberStatus, { bg: string; fg: string }> = {
  unknown: { bg: 'var(--taggray)', fg: 'var(--muted)' },
  need: { bg: 'var(--redbg)', fg: 'var(--redtext)' },
  work: { bg: 'var(--tagamber)', fg: 'var(--hash)' },
  done: { bg: 'var(--tagblue)', fg: 'var(--blue)' },
  idle: { bg: 'var(--taggray)', fg: 'var(--text4)' },
}

/** 팀원 한 줄: 세션 마지막 말 → 세션 제목 → 역할. 세션이 없으면 시작 전. */
export function memberLine(m: Member, agents: Record<string, AgentSummary[]>, notStarted: string): string {
  const s = memberSession(m, agents)
  if (!s) return notStarted
  return s.lastMessage ?? s.title ?? m.role
}

/** 팀원 아바타: 첫 글자, 팀원색, 흰 글자. */
export function Avatar({ m, size, font }: { m: Pick<Member, 'name' | 'color'>; size: number; font: number }) {
  return (
    <span
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        flex: 'none',
        borderRadius: '50%',
        background: m.color,
        color: '#fff',
        fontSize: font,
        fontWeight: 600,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {Array.from(m.name.trim())[0] ?? '?'}
    </span>
  )
}

/** 왼쪽 Agents 탭: 팀 > 팀원, 그 아래 팀원에 묶이지 않은 orca 세션을 기기별로. */
export function AgentsPanel({
  hosts,
  agents,
  teams,
  members,
  spaces = [],
  onSpace,
  onAttach,
  onMember,
  onEditMember,
  onEditTeam,
  onTeamWorkflow,
  onMemberWorkflow,
}: Props) {
  const { t } = useI18n()
  const [folded, setFolded] = useState<Record<string, boolean>>({})
  const bound = new Set(members.flatMap((m) => (m.session ? [`${m.session.hostId}\u0000${m.session.sessionId}`] : [])))
  const loose = (h: HostSummary) => (agents[h.id] ?? []).filter((s) => !bound.has(`${s.hostId}\u0000${s.sessionId}`))
  const withSessions = hosts.filter((h) => loose(h).length > 0)
  const byId = new Map(members.map((m) => [m.id, m]))
  // 어느 팀에도 없는 팀원도 보여야 고칠 수 있다.
  const noTeam = members.filter((m) => !teams.some((x) => x.memberIds.includes(m.id)))
  if (teams.length === 0 && noTeam.length === 0 && withSessions.length === 0 && spaces.length === 0)
    return (
      <div style={{ padding: 24, textAlign: 'center', color: 'var(--muted)' }}>
        <span className="lbl">{t(members.length ? 'agents.empty' : 'team.empty')}</span>
      </div>
    )
  /** 그 세션이 만든 공간을 여는 일. 답이 필요한 공간이 먼저다. */
  const openSpaceOf = (s: { hostId: string; sessionId: string } | undefined) => {
    const mine = spaces.filter((x) => s && x.session?.hostId === s.hostId && x.session.sessionId === s.sessionId)
    const one = mine.find((x) => x.state === 'waiting') ?? mine[0]
    return one && onSpace ? { onSpace: () => onSpace(one.id) } : {}
  }
  const fold = (id: string, isFolded: boolean) => setFolded((f) => ({ ...f, [id]: !isFolded }))
  return (
    <div style={{ padding: '4px 10px 8px', overflowY: 'auto' }}>
      {spaces.length > 0 && (
        <div role="group" aria-label={t('space.group')}>
          <FoldButton
            folded={folded['\u0000spaces'] ?? false}
            onClick={() => fold('\u0000spaces', folded['\u0000spaces'] ?? false)}
            label={t('space.group')}
            count={spaces.length}
            indent={10}
          />
          {!(folded['\u0000spaces'] ?? false) && <SpaceList spaces={spaces} onOpen={(id) => onSpace?.(id)} />}
        </div>
      )}
      {teams.map((team) => {
        const list = team.memberIds.flatMap((id) => byId.get(id) ?? [])
        const isFolded = folded[team.id] ?? false
        return (
          <div key={team.id} role="group" aria-label={team.name}>
            <div style={{ display: 'flex', alignItems: 'flex-start' }}>
              <FoldButton
                folded={isFolded}
                onClick={() => fold(team.id, isFolded)}
                label={team.name}
                count={list.length}
                indent={18}
              />
              <button
                disabled={!onTeamWorkflow}
                aria-label={t('team.workflowOf', { team: team.name })}
                title={t('team.workflow')}
                onClick={() => onTeamWorkflow?.(team.id)}
                style={iconBtn({ marginTop: 6 })}
              >
                <WorkflowIcon size={14} />
              </button>
              <button
                aria-label={`${team.name} · ${t('team.editTeam')}`}
                title={t('team.editTeam')}
                onClick={() => onEditTeam?.(team.id)}
                style={iconBtn({ margin: '6px 4px 0 0' })}
              >
                <PencilIcon size={13} />
              </button>
            </div>
            {!isFolded && (
              <div style={{ marginLeft: 22, paddingLeft: 4, borderLeft: '1px solid var(--line2)' }}>
                {list.map((m) => (
                  <MemberRow
                    key={m.id}
                    m={m}
                    lead={team.leadId === m.id}
                    agents={agents}
                    onOpen={() => onMember(m.id)}
                    onEdit={() => onEditMember(m.id)}
                    {...openSpaceOf(m.session)}
                    {...(onMemberWorkflow ? { onWorkflow: () => onMemberWorkflow(m.id) } : {})}
                  />
                ))}
              </div>
            )}
          </div>
        )
      })}
      {noTeam.length > 0 && (
        <div role="group" aria-label={t('team.noTeam')}>
          <FoldButton
            folded={folded['\u0000noTeam'] ?? false}
            onClick={() => fold('\u0000noTeam', folded['\u0000noTeam'] ?? false)}
            label={t('team.noTeam')}
            count={noTeam.length}
            indent={18}
          />
          {!(folded['\u0000noTeam'] ?? false) && (
            <div style={{ marginLeft: 22, paddingLeft: 4, borderLeft: '1px solid var(--line2)' }}>
              {noTeam.map((m) => (
                <MemberRow
                  key={m.id}
                  m={m}
                  lead={false}
                  agents={agents}
                  onOpen={() => onMember(m.id)}
                  onEdit={() => onEditMember(m.id)}
                  {...openSpaceOf(m.session)}
                  {...(onMemberWorkflow ? { onWorkflow: () => onMemberWorkflow(m.id) } : {})}
                />
              ))}
            </div>
          )}
        </div>
      )}
      {withSessions.length > 0 && (teams.length > 0 || noTeam.length > 0) && (
        <div className="lbl" style={{ padding: '14px 6px 2px' }}>
          {t('team.otherSessions')}
        </div>
      )}
      {withSessions.map((h) => {
        const list = loose(h)
        const isFolded = folded[h.id] ?? false
        return (
          <div key={h.id} role="group" aria-label={h.name}>
            <FoldButton
              folded={isFolded}
              onClick={() => fold(h.id, isFolded)}
              label={h.name}
              count={t('agents.sessions', { count: list.length })}
              indent={10}
            />
            {!isFolded &&
              list.map((s) => (
                <SessionRow
                  key={s.sessionId}
                  s={s}
                  onClick={() => onAttach(s.hostId, s.sessionId)}
                  {...openSpaceOf(s)}
                />
              ))}
          </div>
        )
      })}
    </div>
  )
}

const iconBtn = (extra: CSSProperties = {}): CSSProperties => ({
  width: 26,
  height: 26,
  flex: 'none',
  borderRadius: 6,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  color: 'var(--muted)',
  ...extra,
})

function FoldButton(p: { folded: boolean; onClick(): void; label: string; count: number | string; indent: number }) {
  return (
    <button
      aria-expanded={!p.folded}
      onClick={p.onClick}
      style={{
        flex: 1,
        minWidth: 0,
        display: 'flex',
        alignItems: 'center',
        gap: 6,
        padding: `8px 6px 4px ${p.indent}px`,
        textAlign: 'left',
      }}
    >
      <ChevronDown
        size={10}
        stroke={3}
        style={{
          color: 'var(--muted)',
          transform: p.folded ? 'rotate(-90deg)' : undefined,
          transition: 'transform .15s',
        }}
      />
      <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text3)' }}>{p.label}</span>
      <span style={{ fontSize: 11, color: 'var(--muted)' }}>{p.count}</span>
    </button>
  )
}

function MemberRow(p: {
  m: Member
  lead: boolean
  agents: Record<string, AgentSummary[]>
  onOpen(): void
  onEdit(): void
  onWorkflow?: () => void
  onSpace?: () => void
}) {
  const { t } = useI18n()
  const { m } = p
  const status = memberStatus(m, p.agents)
  const badge = MEMBER_BADGE[status]
  return (
    <div className="row" data-member={m.id} style={{ display: 'flex', alignItems: 'flex-start', borderRadius: 8 }}>
      <button
        onClick={p.onOpen}
        style={{
          flex: 1,
          minWidth: 0,
          display: 'flex',
          alignItems: 'flex-start',
          gap: 10,
          padding: '7px 4px 7px 8px',
          textAlign: 'left',
        }}
      >
        <Avatar m={m} size={30} font={13} />
        <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
          {/* 260 폭에서 배지·표식이 옆 버튼을 덮지 않게 이름이 먼저 줄어든다. */}
          <span style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, overflow: 'hidden' }}>
            <span
              style={{
                fontSize: 13,
                fontWeight: 600,
                color: 'var(--text)',
                whiteSpace: 'nowrap',
                minWidth: 0,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {m.name}
            </span>
            {p.lead && (
              <span title={t('team.lead')} style={{ flex: 'none', fontSize: 11, color: 'var(--accent)' }}>
                ★
              </span>
            )}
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
              {t(`team.status.${status}`)}
            </span>
            <EngineMark agent={m.engine} size={15} />
          </span>
          <span
            style={{
              fontSize: 12,
              color: status === 'need' ? 'var(--redtext)' : 'var(--text4)',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {memberLine(m, p.agents, t('team.notStarted'))}
          </span>
        </span>
      </button>
      {p.onSpace && <SpaceButton onClick={p.onSpace} />}
      <button
        disabled={!p.onWorkflow}
        aria-label={t('team.memberWorkflow')}
        title={t('team.memberWorkflow')}
        onClick={p.onWorkflow}
        style={iconBtn({ marginTop: 8 })}
      >
        <WorkflowIcon size={14} />
      </button>
      <button
        aria-label={t('team.memberSettings')}
        title={t('team.memberSettings')}
        onClick={p.onEdit}
        style={iconBtn({ margin: '8px 4px 0 0' })}
      >
        <PencilIcon size={13} />
      </button>
    </div>
  )
}

function SpaceButton({ onClick }: { onClick(): void }) {
  const { t } = useI18n()
  return (
    <button
      aria-label={t('space.openOf')}
      title={t('space.openOf')}
      onClick={onClick}
      style={iconBtn({ marginTop: 8, color: 'var(--blue)' })}
    >
      <GlobeIcon size={14} />
    </button>
  )
}

function SessionRow({ s, onClick, onSpace }: { s: AgentSummary; onClick(): void; onSpace?: () => void }) {
  const { t } = useI18n()
  const e = engineOf(s.agent)
  const badge = STATUS_BADGE[s.status]
  const need = s.status === 'attention'
  return (
    <div className="row" style={{ display: 'flex', alignItems: 'flex-start', borderRadius: 8 }}>
      <button
        onClick={onClick}
        title={s.title}
        style={{
          flex: 1,
          minWidth: 0,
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
      {onSpace && <SpaceButton onClick={onSpace} />}
    </div>
  )
}
