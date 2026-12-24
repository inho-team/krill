import type { GitChange, GitCompareFile } from '@krill/protocol'
import type { ReactNode } from 'react'

export const STATUS_COLOR: Record<GitChange['status'], string> = {
  M: 'var(--hash)',
  A: 'var(--green)',
  U: 'var(--green)',
  D: 'var(--redtext)',
  R: 'var(--blue)',
  C: 'var(--blue)',
}

/** 바뀐 파일 한 줄. 누르면 비교를 연다. */
export function ChangeRow(p: {
  change: GitChange | GitCompareFile
  touch?: boolean | undefined
  /** 앞에 놓을 것(체크박스). */
  lead?: ReactNode
  onOpen(): void
}) {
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
        {c.path}
      </button>
      {c.added !== undefined && <span style={{ flex: 'none', color: 'var(--green)' }}>+{c.added}</span>}
      {!!c.removed && <span style={{ flex: 'none', color: 'var(--redtext)' }}>−{c.removed}</span>}
    </div>
  )
}
