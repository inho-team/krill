import { botIcon, memberLabel } from '@pitter/protocol'
import { PromptCacheTimer } from './PromptCacheTimer.js'
import {
  memberSession,
  memberStatus,
  type AgentStatus,
  type AgentSummary,
  type BrowserSpaceView,
  type Member,
  type MemberStatus,
  type Team,
} from '@pitter/protocol'
import { useState, type CSSProperties, type ReactNode } from 'react'
import { useI18n } from '../i18n/index.js'
import { ChevronDown, GlobeIcon, PencilIcon, WorkflowIcon } from '../theme/icons.js'

type Props = {
  /** 목록 맨 위의 기본 Bot. 팀에 넣지 않는다. */
  defaultBot?: ReactNode
  agents: Record<string, AgentSummary[]>
  teams: Team[]
  members: Member[]
  /** 에이전트의 브라우저 공간(데스크톱 앱만). */
  spaces?: BrowserSpaceView[]
  onSpace?(spaceId: string): void
  onMember(memberId: string): void
  onEditMember(memberId: string): void
  onEditTeam?(teamId: string): void
  onTeamWorkflow?(teamId: string): void
  onMemberWorkflow?(memberId: string): void
  onNewTeam(): void
  onNewMember(): void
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

/** 아이콘이 없는 옛 서버에서는 이름 첫 글자를 쓴다. */
export function Avatar({
  m,
  size,
  font,
}: {
  m: Pick<Member, 'name' | 'color' | 'iconId'>
  size: number
  font: number
}) {
  if (m.iconId !== undefined)
    return (
      <img
        alt=""
        width={size}
        height={size}
        style={{ flex: 'none' }}
        src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(botIcon(m.iconId))}`}
      />
    )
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

/** 왼쪽 Bots 탭: 사용자가 만든 팀 > 팀원(orca의 그룹 > Bot). 작업 세션은 스페이스 탭의 워크트리 아래에 있다. */
export function AgentsPanel({
  defaultBot,
  agents,
  teams,
  members,
  spaces = [],
  onSpace,
  onMember,
  onEditMember,
  onEditTeam,
  onTeamWorkflow,
  onMemberWorkflow,
  onNewTeam,
  onNewMember,
}: Props) {
  const { t } = useI18n()
  const [folded, setFolded] = useState<Record<string, boolean>>({})
  const byId = new Map(members.map((m) => [m.id, m]))
  // 어느 팀에도 없는 팀원도 보여야 고칠 수 있다.
  const noTeam = members.filter((m) => !teams.some((x) => x.memberIds.includes(m.id)))
  const openSpaceOf = (m: Member) => spaceOpener(spaces, m.session ?? m.works?.[0], onSpace)
  const fold = (id: string, isFolded: boolean) => setFolded((f) => ({ ...f, [id]: !isFolded }))
  return (
    <div style={{ padding: '6px 12px 20px', overflowY: 'auto' }}>
      {defaultBot}
      {teams.length === 0 && noTeam.length === 0 && (
        <div
          style={{
            padding: '32px 20px',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 16,
            textAlign: 'center',
          }}
        >
          <span
            style={{ fontSize: 'var(--app-size, 13px)', lineHeight: 1.6, wordBreak: 'keep-all', color: 'var(--muted)' }}
          >
            {t('team.empty')}
          </span>
          <span style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 8 }}>
            <button
              onClick={onNewTeam}
              style={{ ...emptyBtn, background: 'var(--accent-fill)', color: 'var(--accent-on)' }}
            >
              {t('team.createFirst')}
            </button>
            <button onClick={onNewMember} style={{ ...emptyBtn, border: '1px solid var(--line3)' }}>
              {t('team.createMember')}
            </button>
          </span>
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
                count={team.memberIds.length}
              />
              <button
                disabled={!onTeamWorkflow}
                aria-label={t('team.workflowOf', { team: team.name })}
                title={t('team.workflow')}
                onClick={() => onTeamWorkflow?.(team.id)}
                style={iconBtn({ marginTop: 9 })}
              >
                <WorkflowIcon size={14} />
              </button>
              <button
                aria-label={`${team.name} · ${t('team.editTeam')}`}
                title={t('team.editTeam')}
                onClick={() => onEditTeam?.(team.id)}
                style={iconBtn({ margin: '9px 4px 0 0' })}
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
                    {...openSpaceOf(m)}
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
                  {...openSpaceOf(m)}
                  {...(onMemberWorkflow ? { onWorkflow: () => onMemberWorkflow(m.id) } : {})}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

const emptyBtn: CSSProperties = {
  height: 34,
  padding: '0 14px',
  borderRadius: 8,
  fontSize: 'var(--app-size, 13px)',
  fontWeight: 600,
}

/** 그 세션이 만든 공간을 여는 일. 답이 필요한 공간이 먼저다. */
export function spaceOpener(
  spaces: BrowserSpaceView[],
  s: { hostId: string; sessionId: string } | undefined,
  onSpace?: (spaceId: string) => void,
): { onSpace?: () => void } {
  const mine = spaces.filter((x) => s && x.session?.hostId === s.hostId && x.session.sessionId === s.sessionId)
  const one = mine.find((x) => x.state === 'waiting') ?? mine[0]
  return one && onSpace ? { onSpace: () => onSpace(one.id) } : {}
}

export const iconBtn = (extra: CSSProperties = {}): CSSProperties => ({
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

function FoldButton(p: { folded: boolean; onClick(): void; label: string; count: number }) {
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
        padding: '14px 6px 8px 18px',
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
      <span style={{ fontSize: 'calc(var(--app-size, 13px) - 1px)', fontWeight: 600, color: 'var(--text3)' }}>
        {p.label}
      </span>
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
  const session = memberSession(m, p.agents)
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
          padding: '11px 4px 11px 8px',
          textAlign: 'left',
        }}
      >
        <Avatar m={m} size={30} font={13} />
        <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 5 }}>
          {/* 260 폭에서 배지·표식이 옆 버튼을 덮지 않게 이름이 먼저 줄어든다. */}
          <span style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, overflow: 'hidden' }}>
            <span
              style={{
                fontSize: 'var(--app-size, 13px)',
                fontWeight: 600,
                color: 'var(--text)',
                whiteSpace: 'nowrap',
                minWidth: 0,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {memberLabel(m)}
            </span>
            {p.lead && (
              <span title={t('team.lead')} style={{ flex: 'none', fontSize: 11, color: 'var(--accent)' }}>
                ★
              </span>
            )}
            {session && <PromptCacheTimer sessions={[session]} />}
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
          </span>
          <span
            style={{
              fontSize: 'calc(var(--app-size, 13px) - 1px)',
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
        style={iconBtn({ marginTop: 12 })}
      >
        <WorkflowIcon size={14} />
      </button>
      <button
        aria-label={t('team.memberSettings')}
        title={t('team.memberSettings')}
        onClick={p.onEdit}
        style={iconBtn({ margin: '12px 4px 0 0' })}
      >
        <PencilIcon size={13} />
      </button>
    </div>
  )
}

export function SpaceButton({ onClick, style }: { onClick(): void; style?: CSSProperties }) {
  const { t } = useI18n()
  return (
    <button
      aria-label={t('space.openOf')}
      title={t('space.openOf')}
      onClick={onClick}
      style={iconBtn({ marginTop: 12, color: 'var(--blue)', ...style })}
    >
      <GlobeIcon size={14} />
    </button>
  )
}
