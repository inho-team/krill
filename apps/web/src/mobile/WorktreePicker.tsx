import { useState, type ReactNode } from 'react'
import { usePitter, worktreeOptions, type PitterStore, type WorktreeRef } from '../api/store.js'
import { useI18n } from '../i18n/index.js'

/**
 * The selected worktree's name (press to change) and the body. Without a selection, shows the list first.
 * Shared by the changes, files and Git screens.
 */
export function WorktreePicker({ store, children }: { store: PitterStore; children(ref: WorktreeRef): ReactNode }) {
  const { t } = useI18n()
  const selected = usePitter(store, (s) => s.selectedWorktree)
  const hosts = usePitter(store, (s) => s.hosts)
  const trees = usePitter(store, (s) => s.trees)
  const [picking, setPicking] = useState(false)
  const worktrees = worktreeOptions(hosts, trees).map(({ hostId, worktreeId, host, w }) => ({
    hostId,
    worktreeId,
    label: `${host.name} / ${w.displayName}`,
  }))
  const current = worktrees.find((w) => w.hostId === selected?.hostId && w.worktreeId === selected?.worktreeId)
  if (selected && current && !picking)
    return (
      <>
        <button
          className="mono"
          onClick={() => setPicking(true)}
          style={{ alignSelf: 'flex-start', fontSize: 12, color: 'var(--muted)' }}
        >
          {current.label} ⌄
        </button>
        {children(selected)}
      </>
    )
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div className="lbl">{t('mobile.pickWorktree')}</div>
      <div
        style={{ borderRadius: 12, background: 'var(--surface)', border: '1px solid var(--line)', overflow: 'hidden' }}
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
  )
}
