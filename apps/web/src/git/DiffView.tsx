import { useMemo, useState } from 'react'
import { useI18n } from '../i18n/index.js'
import { diffLines, foldDiff, takeParts, type DiffLine } from './diff.js'

const COLOR = { ' ': 'var(--text3)', '+': 'var(--green)', '-': 'var(--redtext)' } as const
const BG = { ' ': undefined, '+': 'rgba(127,209,160,.08)', '-': 'rgba(245,154,146,.08)' } as const
/** 한 번에 그리는 줄 수. 새로 만든 큰 파일은 접을 곳이 없다. */
const PAGE = 1500

/** 글자 비교. 바뀐 곳 주변만 보이고 접힌 곳을 펼칠 수 있다. */
export function DiffView({ original, modified }: { original: string; modified: string }) {
  const { t } = useI18n()
  const lines = useMemo(() => diffLines(original, modified), [original, modified])
  const parts = useMemo(() => foldDiff(lines), [lines])
  const [opened, setOpened] = useState<ReadonlySet<number>>(new Set())
  const [limit, setLimit] = useState(PAGE)

  if (lines.every((l) => l.kind === ' '))
    return (
      <div style={{ padding: 16, fontSize: 12.5, color: 'var(--muted)' }}>
        {t(original === modified ? 'file.same' : 'file.sameLines')}
      </div>
    )
  const digits = String(Math.max(lines.findLast((l) => l.old)?.old ?? 0, lines.findLast((l) => l.new)?.new ?? 0)).length
  const shown = takeParts(
    parts.map((p) => (opened.has(p.from) ? { ...p, folded: false } : p)),
    limit,
  )
  const rows = shown.parts.map((p) =>
    p.folded ? (
      <button
        key={`fold-${p.from}`}
        data-fold={p.count}
        onClick={() => setOpened(new Set([...opened, p.from]))}
        style={{
          display: 'block',
          width: '100%',
          minHeight: 28,
          padding: '0 16px',
          textAlign: 'left',
          fontSize: 11.5,
          color: 'var(--muted)',
          background: 'var(--surface)',
        }}
      >
        {t('file.unfold', { n: p.count })}
      </button>
    ) : (
      lines.slice(p.from, p.from + p.count).map((l, i) => <Line key={p.from + i} line={l} digits={digits} />)
    ),
  )
  return (
    <div className="mono" style={{ flex: 1, minWidth: 0, overflow: 'auto', fontSize: 12.5, lineHeight: 1.6 }}>
      <div style={{ minWidth: 'max-content', padding: '8px 0' }}>
        {rows}
        {shown.more && (
          <button
            onClick={() => setLimit(limit + PAGE)}
            style={{ minHeight: 44, padding: '0 16px', fontSize: 12.5, color: 'var(--accent)' }}
          >
            {t('file.more')}
          </button>
        )}
      </div>
    </div>
  )
}

function Line({ line: l, digits }: { line: DiffLine; digits: number }) {
  const number = (n: number | undefined) => (
    <span style={{ width: `${digits}ch`, textAlign: 'right', flex: 'none' }}>{n}</span>
  )
  return (
    <div data-diff={l.kind} style={{ display: 'flex', background: BG[l.kind] }}>
      <span
        aria-hidden
        style={{
          display: 'flex',
          gap: '1ch',
          padding: '0 1ch',
          flex: 'none',
          color: 'var(--muted)',
          userSelect: 'none',
          WebkitUserSelect: 'none',
        }}
      >
        {number(l.old)}
        {number(l.new)}
      </span>
      <span style={{ whiteSpace: 'pre', paddingRight: 16, color: COLOR[l.kind] }}>
        <span style={{ userSelect: 'none', WebkitUserSelect: 'none' }}>{l.kind} </span>
        {l.text}
      </span>
    </div>
  )
}
