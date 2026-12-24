import { useMemo } from 'react'
import { usePitter, type PitterStore, type WorktreeRef } from '../api/store.js'
import { SpaceList } from '../browser/SpaceList.js'
import { useI18n } from '../i18n/index.js'
import {
  AgentIcon,
  BranchIcon,
  DefaultBranchIcon,
  FileIcon,
  GearIcon,
  PlusIcon,
  TerminalIcon,
  TicketsIcon,
  WorktreeIcon,
} from '../theme/icons.js'
import type { RepoAt } from '../worktree/NewWorktreeDialog.js'
import type { WorktreeAt } from '../worktree/RemoveWorktreeDialog.js'
import { useLongPress } from '../theme/long-press.js'
import { IconButton, SessionRow, StatusDot } from './parts.js'

type Props = {
  store: PitterStore
  /** 세션을 열었다(세션 화면으로 간다). */
  onOpen(): void
  /** 워크트리에 새 탭(시트)을 연다. */
  onNewTab(ref: WorktreeRef): void
  /** 저장소에 새 워크트리를 만든다. */
  onNewWorktree?(at: RepoAt): void
  /** 워크트리 줄을 길게 눌렀다. 본 워크트리에서는 부르지 않는다. */
  onRemoveWorktree?(at: WorktreeAt): void
  onSettings(): void
  /** 고른 워크트리의 변경 수(Git 버튼 배지). */
  gitChanges?: number
  onGit?(): void
  /** 고른 워크트리의 파일 탐색. */
  onFiles?(): void
  /** 하단 탭 이동. */
  onTab?(tab: MobileTab): void
}

export type MobileTab = 'teams' | 'tickets' | 'spaces'

/** 모바일 Spaces 탭 화면(5.0.1·5.6절): 도움 필요·진행 중 묶음 → 기기 → 저장소 카드 → 워크트리 → 세션. */
export function SpacesScreen({
  store,
  onOpen,
  onNewTab,
  onNewWorktree,
  onRemoveWorktree,
  onSettings,
  gitChanges = 0,
  onGit,
  onFiles,
  onTab,
}: Props) {
  const { t } = useI18n()
  const hosts = usePitter(store, (s) => s.hosts)
  const trees = usePitter(store, (s) => s.trees)
  const agents = usePitter(store, (s) => s.agents)
  const all = useMemo(() => Object.values(agents).flat(), [agents])
  const press = useLongPress((_x, _y, el) => {
    const { host = '', worktree = '', name = '' } = el.dataset
    onRemoveWorktree?.({ hostId: host, worktreeId: worktree, name })
  })
  const attention = all.filter((s) => s.status === 'attention')
  const working = all.filter((s) => s.status === 'working')
  const spaces = usePitter(store, (s) => s.browserSpaces)
  const waiting = spaces.filter((s) => s.state === 'waiting')
  const openSpace = (id: string) => {
    store.openSpace(id)
    onOpen()
  }
  const attach = (hostId: string, sessionId: string) => {
    store.attachAgent(hostId, sessionId)
    onOpen()
  }

  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', position: 'relative' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '20px 20px 12px' }}>
        <h1 style={{ margin: 0, flex: 1, fontSize: 22, fontWeight: 600 }}>{t('mobile.spaces')}</h1>
        {onFiles && (
          <IconButton label={t('right.files')} onClick={onFiles}>
            <FileIcon size={20} />
          </IconButton>
        )}
        {onGit && (
          <IconButton label={t('git.badge', { n: gitChanges })} onClick={onGit} style={{ position: 'relative' }}>
            <BranchIcon size={20} />
            {gitChanges > 0 && (
              <span
                aria-hidden="true"
                style={{
                  position: 'absolute',
                  top: 7,
                  right: 6,
                  minWidth: 15,
                  height: 15,
                  padding: '0 3px',
                  boxSizing: 'border-box',
                  borderRadius: 999,
                  background: 'var(--accent)',
                  color: '#1A1408',
                  fontSize: 9.5,
                  fontWeight: 700,
                  lineHeight: '15px',
                  textAlign: 'center',
                }}
              >
                {gitChanges}
              </span>
            )}
          </IconButton>
        )}
        <IconButton label={t('mobile.settings')} onClick={onSettings}>
          <GearIcon size={19} />
        </IconButton>
      </div>
      <div
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          padding: '0 20px 96px',
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
        }}
      >
        {[
          {
            list: attention,
            spaces: waiting,
            label: t('mobile.needsYou', { count: attention.length + waiting.length }),
          },
          { list: working, spaces: [], label: t('mobile.inProgress', { count: working.length }) },
        ]
          .filter((g) => g.list.length + g.spaces.length > 0)
          .map((g) => (
            <section key={g.label} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div className="lbl">{g.label}</div>
              <div style={card}>
                {g.list.map((s) => (
                  <SessionRow key={`${s.hostId}/${s.sessionId}`} s={s} onClick={() => attach(s.hostId, s.sessionId)} />
                ))}
                {g.spaces.length > 0 && (
                  <div style={rows}>
                    <SpaceList spaces={g.spaces} onOpen={openSpace} />
                  </div>
                )}
              </div>
            </section>
          ))}
        {spaces.length > waiting.length && (
          <section
            role="group"
            aria-label={t('space.group')}
            style={{ display: 'flex', flexDirection: 'column', gap: 6 }}
          >
            <div className="lbl">{t('space.group')}</div>
            <div style={{ ...card, ...rows }}>
              <SpaceList spaces={spaces.filter((s) => s.state !== 'waiting')} onOpen={openSpace} />
            </div>
          </section>
        )}
        {hosts.length === 0 && <p style={{ margin: 0, color: 'var(--muted)' }}>{t('mobile.noHosts')}</p>}
        {hosts.map((host) => (
          <section key={host.id} data-kind="host" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div className="lbl" style={{ display: 'flex', gap: 8 }}>
              {host.name}
              {host.state !== 'connected' && (
                <span style={{ color: host.state === 'connecting' ? 'var(--hash)' : 'var(--redtext)' }}>
                  {t(host.state === 'connecting' ? 'host.connecting' : 'host.disconnected')}
                </span>
              )}
            </div>
            {(trees[host.id] ?? []).map((repo) => (
              <div key={repo.id} data-kind="repo" style={card}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: 14 }}>
                  <span
                    aria-hidden="true"
                    style={{
                      width: 28,
                      height: 28,
                      borderRadius: 7,
                      background: 'var(--line)',
                      fontWeight: 600,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    {(repo.kind === 'krill' ? t('space.pitterTerminals') : repo.name).slice(0, 1).toUpperCase()}
                  </span>
                  <span style={{ flex: 1, minWidth: 0, fontSize: 15, fontWeight: 600, overflowWrap: 'anywhere' }}>
                    {repo.kind === 'krill' ? t('space.pitterTerminals') : repo.name}
                  </span>
                  {repo.kind !== 'krill' && onNewWorktree && (
                    <IconButton
                      label={t('wt.newIn', { repo: repo.name })}
                      disabled={host.state !== 'connected'}
                      onClick={() => onNewWorktree({ hostId: host.id, repoId: repo.id, repoName: repo.name })}
                      style={{ margin: '-8px -14px -8px 0', color: 'var(--text4)' }}
                    >
                      <PlusIcon size={16} />
                    </IconButton>
                  )}
                </div>
                {repo.worktrees.map((wt) => {
                  const ref = { hostId: host.id, worktreeId: wt.id }
                  const here = agents[host.id] ?? []
                  // 터미널에서 도는 에이전트는 아래 터미널 줄에 점으로 보인다.
                  const sessions = here.filter((s) => s.worktreeId === wt.id && !s.terminalId)
                  return (
                    <div key={wt.id} data-kind="worktree">
                      {repo.kind !== 'krill' && (
                        <div style={{ display: 'flex', alignItems: 'center', borderTop: '1px solid var(--line)' }}>
                          <span
                            {...(!wt.isMain &&
                              onRemoveWorktree &&
                              host.state === 'connected' && {
                                'data-host': host.id,
                                'data-worktree': wt.id,
                                'data-name': wt.displayName,
                                ...press,
                              })}
                            style={{
                              userSelect: 'none',
                              WebkitUserSelect: 'none',
                              WebkitTouchCallout: 'none',
                              flex: 1,
                              minWidth: 0,
                              height: 46,
                              padding: '0 0 0 14px',
                              display: 'flex',
                              alignItems: 'center',
                              gap: 8,
                            }}
                          >
                            {wt.isMain ? <DefaultBranchIcon size={15} /> : <WorktreeIcon size={15} />}
                            <span
                              className="mono"
                              style={{
                                fontSize: 12.5,
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                                fontWeight: wt.isMain ? 600 : 400,
                              }}
                            >
                              {wt.displayName}
                            </span>
                          </span>
                          <IconButton
                            label={t('mobile.newTab')}
                            onClick={() => {
                              store.selectWorktree(ref)
                              onNewTab(ref)
                            }}
                            style={{ color: 'var(--text4)' }}
                          >
                            <PlusIcon size={16} />
                          </IconButton>
                        </div>
                      )}
                      {wt.terminals.map((term) => (
                        <button
                          key={term.id}
                          data-terminal-id={term.id}
                          data-ended={term.ended}
                          title={term.ended && t('term.endedTip')}
                          onClick={() => {
                            if (repo.kind !== 'krill') store.selectWorktree(ref)
                            store.attachTerminal(host.id, term.id, term.title || 'zsh')
                            onOpen()
                          }}
                          style={{
                            width: '100%',
                            height: 44,
                            padding: '0 14px 0 37px',
                            display: 'flex',
                            alignItems: 'center',
                            gap: 10,
                            textAlign: 'left',
                            borderTop: '1px solid var(--line)',
                            color: 'var(--text2)',
                            opacity: term.ended ? 0.55 : undefined,
                          }}
                        >
                          <TerminalIcon size={15} />
                          <span
                            style={{
                              flex: 1,
                              minWidth: 0,
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {term.title || 'zsh'}
                          </span>
                          <StatusDot status={here.find((s) => s.terminalId === term.id)?.status} />
                        </button>
                      ))}
                      {sessions.map((s) => (
                        <SessionRow key={s.sessionId} s={s} indent={23} onClick={() => attach(host.id, s.sessionId)} />
                      ))}
                    </div>
                  )
                })}
              </div>
            ))}
          </section>
        ))}
      </div>
      <BottomTabs active="spaces" onTab={(tab) => (onTab ? onTab(tab) : store.notify(new Error(t('next.title'))))} />
    </div>
  )
}

const rows = { padding: '4px 10px' } as const
const card = {
  borderRadius: 14,
  background: 'var(--surface)',
  border: '1px solid var(--line)',
  overflow: 'hidden',
} as const

/** 떠 있는 알약형 하단 탭(5.0.1절). */
export function BottomTabs({ active: current, onTab }: { active: MobileTab; onTab(tab: MobileTab): void }) {
  const { t } = useI18n()
  const items = [
    { id: 'teams' as const, label: t('mobile.teams'), icon: <AgentIcon size={22} stroke={1.8} /> },
    { id: 'tickets' as const, label: t('mobile.tickets'), icon: <TicketsIcon size={22} stroke={1.8} /> },
    { id: 'spaces' as const, label: t('mobile.spaces'), icon: <WorktreeIcon size={22} stroke={1.8} /> },
  ]
  return (
    <nav
      data-bottom-tabs
      style={{
        position: 'absolute',
        left: 16,
        right: 16,
        bottom: 16,
        zIndex: 10,
        padding: 6,
        display: 'flex',
        gap: 4,
        borderRadius: 999,
        border: '1px solid var(--line2)',
        background: 'var(--menu)',
        boxShadow: '0 10px 28px rgba(0,0,0,.28)',
      }}
    >
      {items.map((it) => {
        const active = it.id === current
        return (
          <button
            key={it.id}
            aria-current={active ? 'page' : undefined}
            onClick={active ? undefined : () => onTab(it.id)}
            style={{
              flex: 1,
              height: 52,
              borderRadius: 999,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 3,
              fontSize: 11,
              color: active ? 'var(--accent)' : 'var(--muted)',
              background: active ? 'var(--active)' : 'transparent',
            }}
          >
            {it.icon}
            {it.label}
          </button>
        )
      })}
    </nav>
  )
}
