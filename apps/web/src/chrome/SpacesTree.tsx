import type { HostSummary, TreeRepo, TreeTerminal } from '@krill/protocol'
import { useEffect, useState } from 'react'
import type { WorktreeRef } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { ChevronDown, DefaultBranchIcon, PlusIcon, TerminalIcon, WorktreeIcon } from '../theme/icons.js'

type Props = {
  hosts: HostSummary[]
  trees: Record<string, TreeRepo[]>
  selected: WorktreeRef | undefined
  onSelectWorktree(ref: WorktreeRef): void
  onOpenTerminal(hostId: string, terminalId: string, title: string): void
  onNewTerminal(ref: WorktreeRef): void
}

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

/** 왼쪽 Spaces 본문(4.0.3절): 기기 → 저장소 → 워크트리 → 그 워크트리의 터미널. */
export function SpacesTree({ hosts, trees, selected, onSelectWorktree, onOpenTerminal, onNewTerminal }: Props) {
  const { t } = useI18n()
  const [closed, setClosed] = useState<Record<string, boolean>>({})
  const toggle = (k: string) => setClosed((c) => ({ ...c, [k]: !c[k] }))
  const now = useNow(hosts.some((h) => h.state === 'disconnected'))

  return (
    <section
      style={{
        flex: '1 1 0',
        minHeight: 0,
        overflowY: 'auto',
        padding: '8px 10px',
        display: 'flex',
        flexDirection: 'column',
        gap: 2,
      }}
    >
      {hosts.map((host) => {
        const hostKey = `h:${host.id}`
        const open = !closed[hostKey]
        const repos = trees[host.id] ?? []
        return (
          <div key={host.id} data-kind="host" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <button
              className="row"
              aria-expanded={open}
              onClick={() => toggle(hostKey)}
              style={{
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: '6px 8px',
                textAlign: 'left',
              }}
            >
              <Chevron open={open} />
              <span className="lbl" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {host.name}
              </span>
              <HostState host={host} now={now} />
            </button>
            {open &&
              repos.map((repo) => {
                const repoKey = `r:${host.id}:${repo.id}`
                const repoOpen = !closed[repoKey]
                // 워크트리를 찾지 못한 krill 데몬 터미널 묶음이다. 터미널만 보인다.
                const krill = repo.kind === 'krill'
                const loose = krill ? repo.worktrees.flatMap((w) => w.terminals) : []
                return (
                  <div key={repo.id} data-kind="repo" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <button
                      className="row"
                      aria-expanded={repoOpen}
                      onClick={() => toggle(repoKey)}
                      style={{
                        width: '100%',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        padding: '5px 8px',
                        textAlign: 'left',
                      }}
                    >
                      <Chevron open={repoOpen} />
                      <span
                        style={{
                          width: 20,
                          height: 20,
                          flex: 'none',
                          borderRadius: 5,
                          background: 'var(--line)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: 11,
                          fontWeight: 600,
                        }}
                      >
                        {repo.name.slice(0, 1).toUpperCase()}
                      </span>
                      <span
                        style={{ fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
                      >
                        {krill ? t('space.krillTerminals') : repo.name}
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
                    {repoOpen &&
                      loose.map((term, ti) => (
                        <TerminalRow
                          key={term.id}
                          term={term}
                          guide={ti === loose.length - 1 ? '└ ' : '├ '}
                          onOpen={() => onOpenTerminal(host.id, term.id, term.title)}
                        />
                      ))}
                    {repoOpen &&
                      !krill &&
                      repo.worktrees.map((wt, wi) => {
                        const lastWt = wi === repo.worktrees.length - 1
                        const isSel = selected?.hostId === host.id && selected.worktreeId === wt.id
                        const ref = { hostId: host.id, worktreeId: wt.id }
                        return (
                          <div key={wt.id} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                            <div
                              className="row"
                              data-kind="worktree"
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                background: isSel ? 'var(--hover)' : undefined,
                              }}
                            >
                              <button
                                onClick={() => onSelectWorktree(ref)}
                                style={{
                                  flex: 1,
                                  minWidth: 0,
                                  display: 'flex',
                                  alignItems: 'center',
                                  gap: 6,
                                  height: 28,
                                  padding: '0 8px 0 14px',
                                  textAlign: 'left',
                                }}
                              >
                                <span
                                  className="mono"
                                  style={{ fontSize: 12, color: 'var(--line4)', whiteSpace: 'pre', flex: 'none' }}
                                >
                                  {wt.isMain ? '' : lastWt ? '└ ' : '├ '}
                                </span>
                                {wt.isMain ? (
                                  <DefaultBranchIcon
                                    size={13}
                                    stroke={2.2}
                                    color="var(--accent)"
                                    data-icon="default-branch"
                                  />
                                ) : (
                                  <WorktreeIcon size={13} style={{ color: 'var(--muted)' }} data-icon="worktree" />
                                )}
                                <span
                                  className="mono"
                                  style={{
                                    flex: 1,
                                    minWidth: 0,
                                    fontSize: 12,
                                    fontWeight: wt.isMain ? 600 : 400,
                                    whiteSpace: 'nowrap',
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                    color: wt.isMain ? 'var(--text)' : 'var(--text3)',
                                  }}
                                >
                                  {wt.displayName}
                                </span>
                                {wt.isMain && (
                                  <span style={{ fontSize: 11, color: 'var(--muted)', flex: 'none' }}>
                                    {t('space.default')}
                                  </span>
                                )}
                              </button>
                              <button
                                className="hover-plus"
                                aria-label={t('host.newTerminal')}
                                title={t('host.newTerminal')}
                                onClick={() => onNewTerminal(ref)}
                                style={{
                                  width: 22,
                                  height: 22,
                                  marginRight: 4,
                                  flex: 'none',
                                  borderRadius: 5,
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  color: 'var(--muted)',
                                }}
                              >
                                <PlusIcon size={13} />
                              </button>
                            </div>
                            {wt.terminals.map((term, ti) => (
                              <TerminalRow
                                key={term.id}
                                term={term}
                                guide={`${wt.isMain || lastWt ? '  ' : '│ '}${ti === wt.terminals.length - 1 ? '└ ' : '├ '}`}
                                onOpen={() => onOpenTerminal(host.id, term.id, term.title)}
                              />
                            ))}
                          </div>
                        )
                      })}
                  </div>
                )
              })}
          </div>
        )
      })}
    </section>
  )
}

function TerminalRow({ term, guide, onOpen }: { term: TreeTerminal; guide: string; onOpen(): void }) {
  const { t } = useI18n()
  return (
    <button
      className="row"
      data-kind="terminal"
      data-terminal-id={term.id}
      data-ended={term.ended}
      title={term.ended && t('term.endedTip')}
      onClick={onOpen}
      style={{
        width: '100%',
        display: 'flex',
        alignItems: 'center',
        gap: 6,
        height: 26,
        padding: '0 8px 0 14px',
        textAlign: 'left',
        opacity: term.ended ? 0.55 : undefined,
      }}
    >
      <span className="mono" style={{ fontSize: 12, color: 'var(--line4)', whiteSpace: 'pre', flex: 'none' }}>
        {guide}
      </span>
      <TerminalIcon size={13} style={{ color: 'var(--muted)' }} />
      <span
        className="mono"
        style={{
          flex: 1,
          minWidth: 0,
          fontSize: 12,
          color: 'var(--text3)',
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        }}
      >
        {term.title}
      </span>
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
      <span title={host.reason ?? ''} style={{ ...right, color: 'var(--redtext)' }}>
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
