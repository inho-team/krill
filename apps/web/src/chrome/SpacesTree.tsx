import { usePitterSettings } from '../settings/SettingsProvider.js'
import { PromptCacheTimer } from './PromptCacheTimer.js'
import { ProjectMark } from '../chrome/ProjectMark.js'
import type { AgentStatus, AgentSummary, BrowserSpaceView, HostSummary, TreeRepo, TreeTerminal } from '@pitter/protocol'
import { useEffect, useLayoutEffect, useRef, useMemo, useState, type ReactNode } from 'react'
import { EngineMark } from '../agent/EngineMark.js'
import type { WorktreeRef } from '../api/store.js'
import { SpaceList } from '../browser/SpaceList.js'
import { useI18n, serverText } from '../i18n/index.js'
import { ChevronDown, DefaultBranchIcon, PlusIcon, StarIcon, TerminalIcon, WorktreeIcon } from '../theme/icons.js'
import type { RepoAt } from '../worktree/NewWorktreeDialog.js'
import type { WorktreeAt } from '../worktree/RemoveWorktreeDialog.js'
import { useLongPress } from '../theme/long-press.js'
import { SpaceButton, spaceOpener, STATUS_BADGE } from './AgentsPanel.js'
import { Guides, navRow, treeKeyDown, under, useClosedRows, type Guide } from './tree-parts.js'
import { workspaceList, revealKeys, type SortOrder } from './workspace-list.js'
import { SearchIcon, PickIcon } from '../theme/icons.js'
import { relativeTime } from '../git/CommitGraph.js'
import { groupRepos, worktreeStatus, type RepoNode, type WorktreeNode } from './worktree-lineage.js'

export class TreeMemory {
  query = ''
  sort: SortOrder = 'original'
  scroll = 0
  remember(query: string, sort: SortOrder) {
    this.query = query
    this.sort = sort
  }
  saveScroll(y: number) {
    this.scroll = y
  }
}

type Props = {
  memory?: TreeMemory
  hosts: HostSummary[]
  /** 연결한 기기가 없을 때의 안내. 브라우저 공간은 기기 없이도 있을 수 있다. */
  empty?: ReactNode
  trees: Record<string, TreeRepo[]>
  agents?: Record<string, AgentSummary[]>
  /** 에이전트의 브라우저 공간(데스크톱 앱만). */
  spaces?: BrowserSpaceView[]
  selected: WorktreeRef | undefined
  onSelectWorktree(ref: WorktreeRef): void
  onOpenTerminal(hostId: string, terminalId: string, title: string): void
  onNewTerminal(ref: WorktreeRef): void
  /** 저장소에 새 워크트리를 만든다. */
  onNewWorktree?(at: RepoAt): void
  /** 워크트리 줄의 문맥 메뉴. 본 워크트리에서는 부르지 않는다. */
  onWorktreeMenu?(at: WorktreeAt, x: number, y: number, keyboard?: boolean): void
  onOpenAgent?(hostId: string, sessionId: string): void
  onSpace?(spaceId: string): void
}

/** 줄 오른쪽 끝의 작은 단추. */
const rowButton = {
  width: 22,
  height: 22,
  marginRight: 4,
  flex: 'none',
  borderRadius: 5,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  color: 'var(--muted)',
} as const

const ellipsis = { minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } as const

const Chevron = ({ open }: { open: boolean }) => (
  <ChevronDown
    size={10}
    stroke={3}
    style={{ color: 'var(--muted)', transform: open ? 'rotate(0deg)' : 'rotate(-90deg)', transition: 'transform .15s' }}
  />
)

function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [active])
  return now
}

/** 왼쪽 Spaces 본문(4.0.3절): 기기 → 그룹 → 저장소 → 워크트리 → 그 워크트리의 세션·터미널과 자식 워크트리. */
export function SpacesTree({
  memory,
  hosts,
  empty,
  trees,
  agents = {},
  spaces = [],
  selected,
  onSelectWorktree,
  onOpenTerminal,
  onNewTerminal,
  onNewWorktree,
  onWorktreeMenu,
  onOpenAgent,
  onSpace,
}: Props) {
  const { t } = useI18n()
  const {
    settings: { pinnedWorktreePlacement: placement },
  } = usePitterSettings()
  const { closed: stored, toggle: toggleStored, change } = useClosedRows()
  const [query, setQuery] = useState(memory?.query ?? '')
  const [sort, setSort] = useState<SortOrder>(memory?.sort ?? 'original')
  const [sorting, setSorting] = useState(false)
  const [temporary, setTemporary] = useState(new Set<string>())
  const section = useRef<HTMLElement>(null)
  const previous = useRef(memory?.scroll ?? 0)
  const searching = !!query.trim()
  useEffect(() => {
    memory?.remember(query, sort)
  }, [memory, query, sort])
  const closed = searching ? temporary : stored
  const toggle = (k: string) => {
    if (!searching) return toggleStored(k)
    const next = new Set(temporary)
    if (!next.delete(k)) next.add(k)
    setTemporary(next)
  }
  const rows = useMemo(
    () =>
      hosts.map((host) => ({
        host,
        ...workspaceList(trees[host.id] ?? [], agents[host.id] ?? [], host.name, query, sort, placement),
      })),
    [hosts, trees, agents, query, sort, placement],
  )
  const reveal = useRef(false)
  useLayoutEffect(() => {
    if (searching || !section.current) return
    if (reveal.current) {
      const current =
        section.current.querySelector<HTMLElement>('[data-kind=repo] [aria-current=true]') ??
        section.current.querySelector<HTMLElement>('[aria-current=true]')
      current?.focus()
      current?.scrollIntoView?.({ block: 'nearest' })
      previous.current = section.current.scrollTop
      reveal.current = false
    } else section.current.scrollTop = previous.current
  }, [searching, stored])
  const locate = () => {
    if (!selected) return
    setQuery('')
    change(revealKeys(selected.hostId, trees[selected.hostId] ?? [], selected.worktreeId, placement), false)
    reveal.current = true
  }
  const repoKeys = rows.flatMap(({ host, list, pinned }) => [
    ...(pinned.length ? ['p:' + host.id] : []),
    ...list.map((r) => 'r:' + host.id + ':' + r.repo.id),
  ])
  const allClosed = repoKeys.every((key) => closed.has(key))
  const foldLabel = t(allClosed ? 'panel.expand' : 'panel.collapse')
  const hasRecent = rows.some((r) => r.activity.size > 0)
  const menu = useLongPress((x, y, el) => {
    const { host = '', worktree = '', name = '' } = el.dataset
    onWorktreeMenu?.({ hostId: host, worktreeId: worktree, name }, x, y)
  })
  const now = useNow(hosts.some((h) => h.state === 'disconnected'))

  return (
    <>
      {hosts.length > 0 && (
        <div className="space-tools">
          <label className="field-box" data-fill="">
            <SearchIcon size={14} />
            <input
              type="search"
              aria-label={t('panel.find')}
              placeholder={t('panel.find')}
              value={query}
              onChange={(e) => {
                if (!searching) previous.current = section.current?.scrollTop ?? 0
                setQuery(e.target.value)
                setTemporary(new Set())
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && query) {
                  e.stopPropagation()
                  setQuery('')
                }
                if (e.key === 'Enter')
                  section.current?.querySelector<HTMLElement>('[data-kind=worktree] [data-nav]')?.focus()
              }}
            />
          </label>
          <div
            className="sort-workspaces"
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget)) setSorting(false)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && sorting) {
                e.stopPropagation()
                setSorting(false)
                e.currentTarget.querySelector('button')?.focus()
              }
            }}
          >
            <button
              aria-haspopup="menu"
              aria-expanded={sorting}
              aria-label={t('panel.sort')}
              title={t('panel.sort') + ' · ' + t(`panel.${sort}`)}
              onClick={() => setSorting(!sorting)}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.4"
                aria-hidden
              >
                <path d="M1 4h9M1 8h6M1 12h4M12 3v10m-3-3 3 3 3-3" />
              </svg>
            </button>
            {sorting && (
              <div role="menu" aria-label={t('panel.sort')}>
                {(['original', 'name', 'recent'] as const).map((order) => (
                  <button
                    role="menuitemradio"
                    key={order}
                    aria-checked={order === sort}
                    disabled={order === 'recent' && !hasRecent}
                    onClick={(e) => {
                      setSort(order)
                      setSorting(false)
                      e.currentTarget.closest('.sort-workspaces')?.querySelector('button')?.focus()
                    }}
                  >
                    {t(`panel.${order}`)}
                  </button>
                ))}
              </div>
            )}
          </div>
          <button
            title={foldLabel}
            aria-label={foldLabel}
            disabled={!repoKeys.length}
            onClick={() =>
              searching ? setTemporary(new Set(allClosed ? [] : repoKeys)) : change(repoKeys, !allClosed)
            }
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              aria-hidden
            >
              <path d={allClosed ? 'M4 6l4-4 4 4M4 10l4 4 4-4' : 'M4 2l4 4 4-4M4 14l4-4 4 4'} />
            </svg>
          </button>
          <button title={t('panel.reveal')} aria-label={t('panel.reveal')} disabled={!selected} onClick={locate}>
            <PickIcon size={15} />
          </button>
        </div>
      )}
      <section
        ref={section}
        onScroll={(e) => {
          if (!searching) memory?.saveScroll(e.currentTarget.scrollTop)
        }}
        className="workspace-tree"
        onKeyDown={(e) => treeKeyDown(e, toggle)}
        style={{
          flex: '1 1 0',
          minHeight: 0,
          overflowY: 'auto',
          padding: '6px 7px 20px',
          display: 'flex',
          flexDirection: 'column',
          gap: 16,
        }}
      >
        {!searching && spaces.length > 0 && (
          <div role="group" aria-label={t('space.group')}>
            <div className="lbl" style={{ padding: 8 }}>
              {t('space.group')} {spaces.length}
            </div>
            <SpaceList spaces={spaces} onOpen={(id) => onSpace?.(id)} />
          </div>
        )}
        {hosts.length === 0 && empty}
        {searching && !rows.some((r) => r.list.length || r.pinned.length) && (
          <div role="status" className="lbl" style={{ padding: 10 }}>
            {t('panel.empty')}
          </div>
        )}
        {rows.map(({ host, list, activity, pinned }) => {
          if (searching && !list.length && !pinned.length) return null
          const pinnedKey = 'p:' + host.id
          const pinnedOpen = !closed.has(pinnedKey)
          const hostKey = `h:${host.id}`
          const open = !closed.has(hostKey)
          const repos = trees[host.id] ?? []
          const here = agents[host.id] ?? []
          const worktrees = repos.flatMap((r) => r.worktrees)
          const known = new Set(worktrees.map((w) => w.id))
          const terminals = new Set(worktrees.flatMap((w) => w.terminals.map((x) => x.id)))
          // 터미널에서 도는 에이전트는 그 터미널 줄에 상태를 보인다.
          const terminalAgents = new Map(here.filter((a) => a.terminalId).map((a) => [a.terminalId, a]))
          const byWorkspace = new Map<string, AgentSummary[]>()
          for (const a of here) {
            const group = byWorkspace.get(a.worktreeId)
            if (group) group.push(a)
            else byWorkspace.set(a.worktreeId, [a])
          }
          const inTerminal = (term: TreeTerminal) => terminalAgents.get(term.id)
          // 목록에 없는 워크트리의 세션도 열 수 있어야 한다. 트리를 받기 전에는 판단하지 않는다.
          const strays = trees[host.id]
            ? here.filter((s) => !s.hidden && (s.terminalId ? !terminals.has(s.terminalId) : !known.has(s.worktreeId)))
            : []
          const agentRow = (s: AgentSummary, level: number, guide: Guide) => (
            <AgentRow
              key={s.sessionId}
              s={s}
              level={level}
              guide={guide}
              onOpen={() => onOpenAgent?.(s.hostId, s.sessionId)}
              {...spaceOpener(spaces, s, onSpace)}
            />
          )
          const worktreeRows = (
            node: WorktreeNode,
            home: TreeRepo | undefined,
            level: number,
            guide: Guide,
          ): ReactNode => {
            const { wt, repo, children } = node
            const isSel = selected?.hostId === host.id && selected.worktreeId === wt.id
            const ref = { hostId: host.id, worktreeId: wt.id }
            const local = byWorkspace.get(wt.id) ?? []
            const sessions = local.filter((s) => !s.terminalId)
            const foldKey = (home ? 'w:' : 'pw:') + host.id + ':' + wt.id
            const unfolded = !closed.has(foldKey)
            const shown = unfolded ? children : []
            const count = sessions.length + wt.terminals.length + shown.length
            const inner = (i: number): Guide => ({ rails: under(guide), last: i === count - 1 })
            const status = worktreeStatus(node, unfolded ? local : here, !unfolded)
            const stamp = activity.get(wt.id)
            const label = t('space.children', { count: children.length })
            return (
              <div key={wt.id} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <div
                  className="row"
                  data-kind="worktree"
                  data-selected={isSel}
                  {...(onWorktreeMenu &&
                    host.state === 'connected' && {
                      'data-host': host.id,
                      'data-worktree': wt.id,
                      'data-name': wt.displayName,
                      ...menu,
                    })}
                  style={{
                    WebkitTouchCallout: 'none',
                    display: 'flex',
                    alignItems: 'center',
                    background: isSel ? 'var(--active)' : undefined,
                  }}
                >
                  <Guides {...guide} />
                  <button
                    {...navRow(level, children.length > 0 ? { key: foldKey, open: unfolded } : undefined)}
                    title={[host.name, repo.name, wt.displayName, wt.branch !== wt.displayName ? wt.branch : null]
                      .filter(Boolean)
                      .join(' / ')}
                    onKeyDown={(e) => {
                      if (host.state === 'connected' && (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10'))) {
                        e.preventDefault()
                        const b = e.currentTarget.getBoundingClientRect()
                        onWorktreeMenu?.({ ...ref, name: wt.displayName }, b.left, b.bottom, true)
                      }
                    }}
                    aria-current={isSel || undefined}
                    onClick={() => onSelectWorktree(ref)}
                    style={{
                      flex: 1,
                      minWidth: 0,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 7,
                      height: 36,
                      padding: '0 6px 0 2px',
                      textAlign: 'left',
                    }}
                  >
                    {wt.isMain ? (
                      <DefaultBranchIcon size={13} stroke={2.2} color="var(--accent)" data-icon="default-branch" />
                    ) : (
                      <WorktreeIcon size={13} style={{ color: 'var(--muted)' }} data-icon="worktree" />
                    )}
                    {repo !== home && (
                      <span
                        data-repo-tag
                        style={{
                          ...ellipsis,
                          flex: '0 1 auto',
                          maxWidth: '45%',
                          padding: '0 5px',
                          borderRadius: 4,
                          fontSize: 10.5,
                          lineHeight: '16px',
                          background: 'var(--taggray)',
                          color: 'var(--text4)',
                        }}
                      >
                        {repo.name}
                      </span>
                    )}
                    <span
                      style={{
                        ...ellipsis,
                        flex: '0 1 auto',
                        fontSize: 'calc(var(--app-size, 13px) - 0.5px)',
                        fontWeight: wt.isMain ? 600 : 400,
                        color: wt.isMain ? 'var(--text)' : 'var(--text3)',
                      }}
                    >
                      {wt.displayName}
                    </span>
                    {wt.pinned && (
                      <span
                        role="img"
                        aria-label={t('space.pinned')}
                        title={t('space.pinned')}
                        style={{ display: 'flex', flex: 'none', color: 'var(--accent)' }}
                      >
                        <StarIcon size={11} />
                      </span>
                    )}
                    {local.length > 0 && <PromptCacheTimer sessions={local} />}
                    {status ? <StatusDot status={status} /> : null}
                    {stamp && stamp > 1e12 && stamp < 8.64e15 ? (
                      <time aria-hidden className="work-age" title={new Date(stamp).toLocaleString()}>
                        {relativeTime(t, stamp)}
                      </time>
                    ) : null}
                    {wt.isMain && (
                      <span style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--muted)', flex: 'none' }}>
                        {t('space.default')}
                      </span>
                    )}
                  </button>
                  {children.length > 0 && (
                    <button
                      aria-expanded={unfolded}
                      aria-label={t('space.childrenOf', { name: wt.displayName, count: children.length })}
                      title={t(unfolded ? 'space.fold' : 'space.unfold')}
                      onClick={() => toggle(foldKey)}
                      style={{
                        flex: 'none',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 4,
                        height: 24,
                        padding: '0 6px',
                        marginRight: 2,
                        borderRadius: 5,
                        fontSize: 11,
                        color: 'var(--text4)',
                      }}
                    >
                      <Chevron open={unfolded} />
                      {label}
                    </button>
                  )}
                  <button
                    className="hover-plus"
                    aria-label={t('host.newTerminal')}
                    title={t('host.newTerminal')}
                    onClick={() => onNewTerminal(ref)}
                    style={rowButton}
                  >
                    <PlusIcon size={13} />
                  </button>
                </div>
                {sessions.map((s, i) => agentRow(s, level + 1, inner(i)))}
                {wt.terminals.map((term, i) => (
                  <TerminalRow
                    key={term.id}
                    term={term}
                    agent={inTerminal(term)}
                    level={level + 1}
                    guide={inner(sessions.length + i)}
                    onOpen={() => onOpenTerminal(host.id, term.id, term.title)}
                  />
                ))}
                {shown.map((c, i) =>
                  worktreeRows(c, home, level + 1, inner(sessions.length + wt.terminals.length + i)),
                )}
              </div>
            )
          }
          const repoRows = ({ repo, roots, moved }: RepoNode) => {
            const repoKey = `r:${host.id}:${repo.id}`
            const repoOpen = !closed.has(repoKey)
            const level = repo.group ? 2 : 1
            // 워크트리를 찾지 못한 Pitter 데몬 터미널 묶음이다. 터미널만 보인다.
            const krill = repo.kind === 'krill'
            const loose = krill ? repo.worktrees.flatMap((w) => w.terminals) : []
            return (
              <div key={repo.id} data-kind="repo" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <div className="row" style={{ display: 'flex', alignItems: 'center' }}>
                  <button
                    {...navRow(level, { key: repoKey, open: repoOpen })}
                    aria-expanded={repoOpen}
                    onClick={() => toggle(repoKey)}
                    style={{
                      flex: 1,
                      minWidth: 0,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      padding: '7px 8px',
                      textAlign: 'left',
                    }}
                  >
                    <Chevron open={repoOpen} />
                    <ProjectMark
                      icon={repo.repoIcon}
                      name={krill ? t('space.pitterTerminals') : repo.name}
                      color={repo.badgeColor}
                      size={17}
                    />
                    <span style={{ minWidth: 0, display: 'flex', flexDirection: 'column' }}>
                      <span style={{ ...ellipsis, fontWeight: 600 }}>
                        {krill ? t('space.pitterTerminals') : repo.name}
                      </span>
                      {moved.length > 0 && (
                        <span
                          title={t('space.movedHint', { names: moved.map((w) => w.displayName).join(', ') })}
                          style={{ ...ellipsis, fontSize: 11, color: 'var(--muted)' }}
                        >
                          {t('space.moved', { count: moved.length })}
                        </span>
                      )}
                    </span>
                    {!krill && (
                      <span
                        className="mono"
                        style={{ marginLeft: 'auto', flex: 'none', fontSize: 11, color: 'var(--muted)' }}
                      >
                        {t('space.trees', { count: repo.worktrees.length })}
                      </span>
                    )}
                  </button>
                  {!krill && !repo.folderOnly && onNewWorktree && (
                    <button
                      className="hover-plus"
                      aria-label={t('wt.newIn', { repo: repo.name })}
                      title={t('wt.new')}
                      disabled={host.state !== 'connected'}
                      onClick={() => onNewWorktree({ hostId: host.id, repoId: repo.id, repoName: repo.name })}
                      style={rowButton}
                    >
                      <PlusIcon size={13} />
                    </button>
                  )}
                </div>
                {repoOpen &&
                  loose.map((term, i) => (
                    <TerminalRow
                      key={term.id}
                      term={term}
                      agent={inTerminal(term)}
                      level={level + 1}
                      guide={{ rails: [], last: i === loose.length - 1 }}
                      onOpen={() => onOpenTerminal(host.id, term.id, term.title)}
                    />
                  ))}
                {repoOpen &&
                  roots.map((n, i) => worktreeRows(n, repo, level + 1, { rails: [], last: i === roots.length - 1 }))}
              </div>
            )
          }
          return (
            <div key={host.id} data-kind="host" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <button
                className="row"
                {...navRow(0, { key: hostKey, open })}
                aria-expanded={open}
                onClick={() => toggle(hostKey)}
                style={{
                  width: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '8px',
                  textAlign: 'left',
                }}
              >
                <Chevron open={open} />
                <span className="lbl" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {host.name}
                </span>
                <HostState host={host} now={now} />
              </button>
              {open && pinned.length > 0 && (
                <div data-kind="pinned" role="group" aria-label={t('settings.pinGroup')}>
                  <button
                    className="row"
                    {...navRow(1, { key: pinnedKey, open: pinnedOpen })}
                    aria-expanded={pinnedOpen}
                    onClick={() => toggle(pinnedKey)}
                    style={{
                      display: 'flex',
                      width: '100%',
                      alignItems: 'center',
                      gap: 8,
                      padding: '7px 8px',
                      fontWeight: 600,
                    }}
                  >
                    <Chevron open={pinnedOpen} />
                    <StarIcon size={14} color="var(--accent)" />
                    <span style={ellipsis}>{t('settings.pinGroup')}</span>
                    <span className="mono" style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--muted)' }}>
                      {pinned.length}
                    </span>
                  </button>
                  {pinnedOpen &&
                    pinned.map((node, i) =>
                      worktreeRows(node, undefined, 2, { rails: [], last: i === pinned.length - 1 }),
                    )}
                </div>
              )}
              {open &&
                groupRepos(list).map(({ group, repos: nodes }) => {
                  if (!group) return nodes.map(repoRows)
                  const groupKey = `g:${host.id}:${group.id}`
                  const groupOpen = !closed.has(groupKey)
                  return (
                    <div
                      key={groupKey}
                      role="group"
                      aria-label={group.name}
                      data-kind="group"
                      style={{ display: 'flex', flexDirection: 'column', gap: 2 }}
                    >
                      <button
                        className="row"
                        {...navRow(1, { key: groupKey, open: groupOpen })}
                        aria-expanded={groupOpen}
                        title={group.name}
                        onClick={() => toggle(groupKey)}
                        style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 8px', textAlign: 'left' }}
                      >
                        <Chevron open={groupOpen} />
                        <span
                          style={{
                            ...ellipsis,
                            fontSize: 'calc(var(--app-size, 13px) - 1px)',
                            fontWeight: 600,
                            color: 'var(--text4)',
                          }}
                        >
                          {group.name}
                        </span>
                        <span
                          className="mono"
                          style={{ marginLeft: 'auto', flex: 'none', fontSize: 11, color: 'var(--muted)' }}
                        >
                          {t('space.repos', { count: nodes.length })}
                        </span>
                      </button>
                      {groupOpen && (
                        <div
                          style={{
                            marginLeft: 12,
                            borderLeft: '1px solid var(--line)',
                            paddingLeft: 4,
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 2,
                          }}
                        >
                          {nodes.map(repoRows)}
                        </div>
                      )}
                    </div>
                  )
                })}
              {!searching && open && strays.length > 0 && (
                <div role="group" aria-label={t('space.strays')}>
                  <div className="lbl" style={{ padding: 8 }}>
                    {t('space.strays')}
                  </div>
                  {strays.map((s, i) => agentRow(s, 1, { rails: [], last: i === strays.length - 1 }))}
                </div>
              )}
            </div>
          )
        })}
      </section>
    </>
  )
}

const DOT: Record<AgentStatus, string> = {
  attention: 'var(--redtext)',
  working: 'var(--hash)',
  idle: 'var(--line4)',
  unknown: 'var(--line4)',
}

/** 워크트리에서 가장 급한 세션 상태. */
function StatusDot({ status }: { status: AgentStatus }) {
  const { t } = useI18n()
  const label = t(`agent.status.${status}`)
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      data-status={status}
      style={{ flex: 'none', width: 7, height: 7, borderRadius: '50%', background: DOT[status] }}
    />
  )
}

/** 진행 중이거나 답이 필요한 에이전트만 배지를 단다. 쉬는 세션은 조용히 둔다. */
function AgentBadge({ s }: { s: AgentSummary | undefined }) {
  const { t } = useI18n()
  if (s?.status !== 'attention' && s?.status !== 'working') return null
  const badge = STATUS_BADGE[s.status]
  return (
    <span
      style={{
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
  )
}

const agentTip = (s: AgentSummary) => (s.lastMessage ? `${s.title}\n${s.lastMessage}` : s.title)

function AgentRow(p: { s: AgentSummary; level: number; guide: Guide; onOpen(): void; onSpace?: () => void }) {
  const { s } = p
  return (
    <div className="row" data-kind="agent" data-session={s.sessionId} style={{ display: 'flex', alignItems: 'center' }}>
      <Guides {...p.guide} />
      <button
        {...navRow(p.level)}
        title={agentTip(s)}
        onClick={p.onOpen}
        style={{
          flex: 1,
          minWidth: 0,
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          height: 32,
          padding: '0 8px 0 2px',
          textAlign: 'left',
        }}
      >
        <EngineMark agent={s.agent} size={14} />
        <span
          style={{
            flex: 1,
            minWidth: 0,
            fontSize: 'calc(var(--app-size, 13px) - 0.5px)',
            color: 'var(--text3)',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {s.title}
        </span>
        <PromptCacheTimer sessions={[s]} />
        <AgentBadge s={s} />
      </button>
      {p.onSpace && <SpaceButton onClick={p.onSpace} style={{ marginTop: 0 }} />}
    </div>
  )
}

function TerminalRow(p: {
  term: TreeTerminal
  agent?: AgentSummary | undefined
  level: number
  guide: Guide
  onOpen(): void
}) {
  const { term, onOpen } = p
  const { t } = useI18n()
  return (
    <button
      className="row"
      data-kind="terminal"
      {...navRow(p.level)}
      data-terminal-id={term.id}
      data-ended={term.ended}
      title={term.ended ? t('term.endedTip') : p.agent && agentTip(p.agent)}
      onClick={onOpen}
      style={{
        width: '100%',
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        height: 32,
        padding: '0 8px 0 0',
        textAlign: 'left',
        opacity: term.ended ? 0.55 : undefined,
      }}
    >
      <Guides {...p.guide} />
      {p.agent ? (
        <EngineMark agent={p.agent.agent} size={14} />
      ) : (
        <TerminalIcon size={13} style={{ color: 'var(--muted)' }} />
      )}
      <span
        className="mono"
        style={{
          flex: 1,
          minWidth: 0,
          fontSize: 'calc(var(--app-size, 13px) - 0.5px)',
          color: 'var(--text3)',
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        }}
      >
        {term.title}
      </span>
      {p.agent && !term.ended && <PromptCacheTimer sessions={[p.agent]} />}
      <AgentBadge s={p.agent} />
    </button>
  )
}

function HostState({ host, now }: { host: HostSummary; now: number }) {
  const { t } = useI18n()
  const right = {
    marginLeft: 'auto',
    flex: 'none',
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    fontSize: 11,
  } as const
  if (host.state === 'connecting')
    return <span style={{ ...right, color: 'var(--muted)' }}>{t('host.connecting')}</span>
  if (host.state === 'disconnected') {
    const seconds = Math.max(0, Math.ceil(((host.retryAt ?? now) - now) / 1000))
    return (
      <span title={serverText(host.reason) ?? ''} style={{ ...right, color: 'var(--redtext)' }}>
        <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#F2685E' }} />
        {t('host.disconnected')}
        <span style={{ color: 'var(--muted)' }}>{t('host.retryIn', { seconds })}</span>
      </span>
    )
  }
  return (
    <span style={right}>
      {host.verified === false && (
        <span
          title={t('host.unverifiedTip', { version: host.appVersion ?? '?' })}
          style={{
            padding: '1px 6px',
            borderRadius: 4,
            fontSize: 10.5,
            fontWeight: 600,
            lineHeight: '15px',
            background: 'var(--tagamber)',
            color: 'var(--hash)',
          }}
        >
          {t('host.unverified')}
        </span>
      )}
      <span
        title={`orca ${host.appVersion ?? ''}`}
        style={{ width: 7, height: 7, borderRadius: '50%', background: 'var(--green)' }}
      />
    </span>
  )
}
