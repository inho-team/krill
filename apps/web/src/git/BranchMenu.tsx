import type { GitBranch } from '@pitter/protocol'
import { useEffect, useState } from 'react'
import { useI18n } from '../i18n/index.js'

/** Branch menu (section 4.4 ①): top 32 below the button, full width, z 25. `Check out branch` as the header, `+ New branch` at the end. */
export function BranchMenu(p: {
  branches: GitBranch[]
  ahead: number
  onPick(b: GitBranch): void
  onCreate(name: string): void
  onDismiss(): void
}) {
  const { t } = useI18n()
  const [naming, setNaming] = useState(false)
  const [name, setName] = useState('')
  useEffect(() => {
    const close = () => p.onDismiss()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close()
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', onKey)
    }
  })
  return (
    <div
      role="menu"
      aria-label={t('git.checkoutBranch')}
      onMouseDown={(e) => e.stopPropagation()}
      style={{
        position: 'absolute',
        // 4 below the button (28). The button is larger on phones.
        top: 'calc(100% + 4px)',
        left: 0,
        right: 0,
        zIndex: 25,
        padding: 6,
        borderRadius: 10,
        background: 'var(--menu)',
        border: '1px solid var(--line3)',
        boxShadow: '0 12px 32px rgba(0,0,0,.35)',
      }}
    >
      <div style={{ padding: '4px 8px 6px', fontSize: 11, fontWeight: 600, color: 'var(--muted)' }}>
        {t('git.checkoutBranch')}
      </div>
      {p.branches.map((b) => (
        <button
          key={`${b.kind}:${b.name}`}
          role="menuitem"
          className="row"
          onClick={() => p.onPick(b)}
          style={{
            width: '100%',
            height: 30,
            padding: '0 8px',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            fontSize: 12,
            textAlign: 'left',
          }}
        >
          <span style={{ width: 12, flex: 'none', color: 'var(--green)' }}>{b.current ? '✓' : ''}</span>
          <span
            className="mono"
            style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
          >
            {b.name}
          </span>
          <span style={{ flex: 'none', fontSize: 11, color: 'var(--muted)' }}>
            {b.kind === 'remote' ? t('git.remote') : t('git.local')}
            {b.current && p.ahead > 0 ? ` · ↑${p.ahead}` : ''}
          </span>
        </button>
      ))}
      <div style={{ height: 1, margin: '6px 0', background: 'var(--line)' }} />
      {naming ? (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (name.trim()) p.onCreate(name.trim())
          }}
          style={{ padding: '2px 4px' }}
        >
          <input
            autoFocus
            aria-label={t('git.newBranchName')}
            placeholder={t('git.newBranchName')}
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="mono"
            style={{
              width: '100%',
              boxSizing: 'border-box',
              height: 28,
              padding: '0 8px',
              borderRadius: 6,
              border: '1px solid var(--line2)',
              background: 'var(--bg)',
              color: 'var(--text)',
              fontSize: 12,
            }}
          />
        </form>
      ) : (
        <button
          role="menuitem"
          className="row"
          onClick={() => setNaming(true)}
          style={{
            width: '100%',
            height: 30,
            paddingLeft: 28,
            textAlign: 'left',
            fontSize: 12,
            color: 'var(--text3)',
          }}
        >
          {t('git.newBranch')}
        </button>
      )}
    </div>
  )
}
