import type { GitAction } from '@krill/protocol'
import { useState } from 'react'
import { useKrill, type KrillStore } from '../api/store.js'
import { CommitGraph } from '../git/CommitGraph.js'
import { STATUS_COLOR } from '../git/GitPanel.js'
import { useGit } from '../git/useGit.js'
import { useI18n } from '../i18n/index.js'
import { BackIcon } from '../theme/icons.js'
import { IconButton } from './parts.js'

/**
 * 모바일 Changes 화면(5.7절). 본문 padding 0 20px 12px, 간격 10.
 * 브랜치 전환·동작 칩·설명·Amend·Commit & push는 없다. 체크박스가 없어 커밋하면 보이는 변경을 모두 올려 커밋한다.
 */
export function ChangesScreen(props: { store: KrillStore; onBack(): void; onOpened?(): void }) {
  // 워크트리가 바뀌면 커밋 메시지를 새로 시작한다.
  const selected = useKrill(props.store, (s) => s.selectedWorktree)
  return <ChangesBody key={selected ? `${selected.hostId}\u0000${selected.worktreeId}` : 'none'} {...props} />
}

function ChangesBody({
  store,
  onBack,
  onOpened,
}: {
  store: KrillStore
  onBack(): void
  /** 변경 파일 diff 탭을 연 뒤(세션 화면으로 간다). */
  onOpened?(): void
}) {
  const { t } = useI18n()
  const selected = useKrill(store, (s) => s.selectedWorktree)
  const hosts = useKrill(store, (s) => s.hosts)
  const trees = useKrill(store, (s) => s.trees)
  const [picking, setPicking] = useState(false)
  const worktrees = hosts.flatMap((h) =>
    (trees[h.id] ?? []).flatMap((r) =>
      r.worktrees.map((w) => ({ hostId: h.id, worktreeId: w.id, label: `${h.name} / ${w.displayName}` })),
    ),
  )
  const current = worktrees.find((w) => w.hostId === selected?.hostId && w.worktreeId === selected?.worktreeId)
  const git = useGit(store.client, selected, { full: true, onError: store.notify })
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const { status, history } = git
  const conflicts = status?.changes.some((c) => c.conflict) ?? false

  const run = async (action: GitAction) => {
    setBusy(true)
    await git.act(action)
    setBusy(false)
  }
  const commit = async () => {
    if (!status) return
    setBusy(true)
    const rest = status.changes.filter((c) => c.area !== 'staged').map((c) => c.path)
    const staged = rest.length === 0 || (await git.act({ op: 'stage', paths: rest }))
    const ok = staged && (await git.act({ op: 'commit', message: message.trim() }))
    setBusy(false)
    if (ok) setMessage('')
  }
  const button = { height: 36, padding: '0 10px', borderRadius: 6, fontSize: 12 } as const

  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '20px 20px 12px 8px' }}>
        <IconButton label={t('mobile.back')} onClick={onBack}>
          <BackIcon size={20} />
        </IconButton>
        <h1 style={{ margin: 0, flex: 1, fontSize: 22, fontWeight: 600 }}>{t('mobile.changes')}</h1>
      </div>
      <div
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          padding: '0 20px 12px',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        {current && !picking && (
          <button
            className="mono"
            onClick={() => setPicking(true)}
            style={{ alignSelf: 'flex-start', fontSize: 12, color: 'var(--muted)' }}
          >
            {current.label} ⌄
          </button>
        )}
        {!selected || !current || picking ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div className="lbl">{t('mobile.pickWorktree')}</div>
            <div
              style={{
                borderRadius: 12,
                background: 'var(--surface)',
                border: '1px solid var(--line)',
                overflow: 'hidden',
              }}
            >
              {worktrees.map((w, i) => (
                <button
                  key={`${w.hostId}/${w.worktreeId}`}
                  onClick={() => {
                    store.selectWorktree({ hostId: w.hostId, worktreeId: w.worktreeId })
                    setPicking(false)
                  }}
                  className="mono"
                  style={{
                    width: '100%',
                    padding: '12px 14px',
                    textAlign: 'left',
                    fontSize: 12.5,
                    borderTop: i ? '1px solid var(--line)' : undefined,
                  }}
                >
                  {w.label}
                </button>
              ))}
            </div>
          </div>
        ) : !status ? (
          <div style={{ color: 'var(--muted)', fontSize: 14 }}>{t('git.loading')}</div>
        ) : (
          <>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 12, fontWeight: 600 }}>{t('git.graph')}</span>
              <span className="mono" style={{ fontSize: 11, color: 'var(--muted)' }}>
                {t('git.allBranches')} ▾
              </span>
              <span style={{ flex: 1 }} />
              <button
                disabled={busy}
                onClick={() => void run({ op: 'pull' })}
                style={{ ...button, border: '1px solid var(--line2)', color: 'var(--text3)' }}
              >
                {t('git.pull', { n: status.behind })}
              </button>
              <button
                disabled={busy}
                onClick={() => void run({ op: 'push' })}
                style={{ ...button, background: 'var(--accent)', color: '#1A1408', fontWeight: 600 }}
              >
                {t('git.push', { n: status.ahead })}
              </button>
            </div>
            {history && <CommitGraph commits={history.commits} unpushed={status.ahead} rowHeight={36} mobile />}
            <div className="lbl">
              {status.changes.length ? t('mobile.changeCount', { n: status.changes.length }) : t('git.noChanges')}
            </div>
            {status.changes.length > 0 && (
              <div
                style={{
                  borderRadius: 12,
                  background: 'var(--surface)',
                  border: '1px solid var(--line)',
                  overflow: 'hidden',
                }}
              >
                {status.changes.map((c, i) => (
                  <button
                    key={`${c.area}:${c.path}`}
                    className="mono"
                    onClick={() => {
                      store.openFile(selected, c.path, { staged: c.area === 'staged' })
                      onOpened?.()
                    }}
                    style={{
                      width: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      padding: '12px 14px',
                      fontSize: 12.5,
                      textAlign: 'left',
                      borderTop: i ? '1px solid var(--line)' : undefined,
                    }}
                  >
                    <span style={{ color: STATUS_COLOR[c.status] }}>{c.status === 'U' ? 'A' : c.status}</span>
                    <span
                      style={{
                        flex: 1,
                        minWidth: 0,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {c.path}
                    </span>
                    {c.added !== undefined && <span style={{ color: 'var(--green)' }}>+{c.added}</span>}
                  </button>
                ))}
              </div>
            )}
            <label htmlFor="mobile-commit-message" className="lbl">
              {t('git.commitMessage')}
            </label>
            <input
              id="mobile-commit-message"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              style={{
                height: 44,
                padding: '0 12px',
                borderRadius: 10,
                border: '1px solid var(--line2)',
                background: 'var(--surface)',
                fontSize: 14,
              }}
            />
            {conflicts && (
              <div style={{ fontSize: 13, color: 'var(--redtext)' }}>
                {t('git.conflicts', { op: status.operation })}
              </div>
            )}
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                disabled={busy || conflicts || !message.trim() || status.changes.length === 0}
                onClick={() => void commit()}
                style={{
                  flex: 1,
                  height: 46,
                  borderRadius: 10,
                  background: 'var(--accent)',
                  color: '#1A1408',
                  fontWeight: 600,
                }}
              >
                {t('git.commit')}
              </button>
              <button
                disabled
                title={t('git.createPrTip')}
                style={{ height: 46, padding: '0 16px', borderRadius: 10, border: '1px solid var(--line2)' }}
              >
                {t('git.createPr')}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
