import type { GitChange, GitCompareFile } from '@pitter/protocol'
import type { ReactNode } from 'react'
import { useI18n } from '../i18n/index.js'
import { UndoIcon } from '../theme/icons.js'

export const STATUS_COLOR: Record<GitChange['status'], string> = {
  M: 'var(--hash)',
  A: 'var(--green)',
  U: 'var(--green)',
  D: 'var(--redtext)',
  R: 'var(--blue)',
  C: 'var(--blue)',
}

/** One changed file row. Pressing it opens the diff. */
export function ChangeRow(p: {
  tree?: boolean
  change: GitChange | GitCompareFile
  touch?: boolean | undefined
  /** What goes in front (a checkbox). */
  lead?: ReactNode
  onOpen(): void
  /** If present, shows the discard button. */
  onDiscard?: (() => void) | undefined
}) {
  const { t } = useI18n()
  const { change: c } = p
  return (
    <div
      className="mono"
      style={{
        minHeight: p.touch ? 44 : 32,
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        fontSize: p.touch ? 12.5 : 12,
      }}
    >
      {p.lead}
      <span style={{ width: 10, flex: 'none', color: STATUS_COLOR[c.status] }}>
        {c.status === 'U' ? 'A' : c.status}
      </span>
      <button
        aria-label={c.path}
        onClick={p.onOpen}
        title={c.oldPath ? `${c.oldPath} → ${c.path}` : c.path}
        className="mono"
        style={{
          flex: 1,
          minWidth: 0,
          minHeight: 'inherit',
          textAlign: 'left',
          fontSize: 'inherit',
          color: 'var(--text)',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}
      >
        {p.tree ? c.path.split('/').at(-1) : c.path}
      </button>
      {c.added !== undefined && <span style={{ flex: 'none', color: 'var(--green)' }}>+{c.added}</span>}
      {!!c.removed && <span style={{ flex: 'none', color: 'var(--redtext)' }}>−{c.removed}</span>}
      {p.onDiscard && (
        <button
          aria-label={t('discard.one', { path: c.path })}
          title={t('discard.one', { path: c.path })}
          onClick={p.onDiscard}
          style={{
            flex: 'none',
            width: p.touch ? 44 : 24,
            height: p.touch ? 44 : 24,
            marginRight: p.touch ? -14 : 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'var(--muted)',
          }}
        >
          <UndoIcon size={p.touch ? 17 : 14} />
        </button>
      )}
    </div>
  )
}
