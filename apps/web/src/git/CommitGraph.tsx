import type { GitCommit, GitRef } from '@pitter/protocol'
import { useMemo } from 'react'
import { useI18n, type Translate } from '../i18n/index.js'
import { layoutGraph, MAX_LANES } from './graph.js'

/** Mockup section 4.4 ④: SVG lines use hard-coded hex, chips use token colors. Lane x is 8, 21, 34, 47. */
const LANE_HEX = ['#8FB4FF', '#7FD1A0', '#C9A2F2', '#E8B86B']
const LANE_VAR = ['var(--blue)', 'var(--green)', 'var(--purple)', '#E8B86B']
const laneX = (lane: number) => 8 + Math.min(lane, MAX_LANES - 1) * 13

export function relativeTime(t: Translate, time: number, now = Date.now()): string {
  const m = Math.floor((now - time) / 60_000)
  if (m < 1) return t('git.now')
  if (m < 60) return t('git.minutes', { n: m })
  const h = Math.floor(m / 60)
  if (h < 24) return h === 1 ? t('git.hour') : t('git.hours', { n: h })
  const d = Math.floor(h / 24)
  return d === 1 ? t('git.yesterday') : t('git.days', { n: d })
}

type Props = {
  commits: GitCommit[]
  /** The number of topmost commits not pushed yet (ahead of upstream). */
  unpushed: number
  selected?: string | undefined
  onSelect?(id: string | undefined): void
  /** 50, so the two lines do not look joined. */
  rowHeight?: number
  mobile?: boolean
}

/** The commit graph: a 56 SVG on the left + commit rows on the right. Pressing again clears the selection. */
export function CommitGraph({ commits, unpushed, selected, onSelect, rowHeight = 50, mobile }: Props) {
  const { t } = useI18n()
  const rows = useMemo(() => layoutGraph(commits), [commits])
  const half = rowHeight / 2
  const y = (i: number) => half + i * rowHeight
  const height = commits.length * rowHeight
  // Mobile does not select, so this is not a button (avoids the faded look of a disabled button).
  const Row = onSelect ? 'button' : 'div'
  return (
    <div style={{ display: 'flex', gap: 4 }}>
      <svg width={56} height={height} aria-hidden="true" style={{ flex: 'none' }}>
        {rows.map((r, i) =>
          r.down.map((e) => {
            const x1 = laneX(e.from)
            const x2 = laneX(e.to)
            const y1 = y(i)
            const y2 = i + 1 < rows.length ? y(i + 1) : height
            const d =
              x1 === x2 ? `M${x1} ${y1}V${y2}` : `M${x1} ${y1}C${x1} ${y1 + half} ${x2} ${y2 - half} ${x2} ${y2}`
            return (
              <path
                key={`${i}-${e.from}-${e.to}`}
                d={d}
                fill="none"
                stroke={LANE_HEX[Math.max(e.from, e.to)]}
                strokeWidth={2}
              />
            )
          }),
        )}
        {rows.map((r, i) => {
          const c = commits[i]!
          const color = LANE_HEX[r.lane]!
          const cx = laneX(r.lane)
          const isHead = c.refs.some((x) => x.kind === 'head')
          if (c.parents.length > 1)
            return (
              <g key={c.id}>
                <circle cx={cx} cy={y(i)} r={5.5} fill="var(--panel)" stroke={color} strokeWidth={2} />
                <circle cx={cx} cy={y(i)} r={2.5} fill={color} />
              </g>
            )
          if (isHead)
            return <circle key={c.id} cx={cx} cy={y(i)} r={4.5} fill="var(--panel)" stroke={color} strokeWidth={2} />
          return <circle key={c.id} cx={cx} cy={y(i)} r={4} fill={color} />
        })}
      </svg>
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        {commits.map((c, i) => {
          const on = c.id === selected
          const lane = rows[i]!.lane
          return (
            <Row
              key={c.id}
              className={onSelect ? 'row' : undefined}
              data-commit={c.shortId}
              {...(onSelect ? { 'aria-pressed': on, onClick: () => onSelect(on ? undefined : c.id) } : {})}
              style={{
                height: rowHeight,
                padding: '0 6px',
                borderRadius: 6,
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'center',
                gap: 5,
                alignItems: 'stretch',
                textAlign: 'left',
                minWidth: 0,
                background: on ? 'var(--active)' : undefined,
                cursor: onSelect ? 'pointer' : 'default',
              }}
            >
              <span
                style={{
                  fontSize: mobile ? 13.5 : 12.5,
                  color: i === 0 ? 'var(--text)' : 'var(--text3)',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {c.subject}
              </span>
              <span
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: 11,
                  color: 'var(--muted)',
                  minWidth: 0,
                }}
              >
                <span className="mono">{c.shortId}</span>
                {c.refs.map((r) => (
                  <RefChip key={`${r.kind}:${r.name}`} r={r} lane={lane} />
                ))}
                {i < unpushed && <RefChip r={{ name: t('git.notPushed'), kind: 'head' }} unpushed lane={lane} />}
                <span style={{ flex: 1 }} />
                <span style={{ flex: 'none' }}>{relativeTime(t, c.time)}</span>
              </span>
            </Row>
          )
        })}
      </div>
    </div>
  )
}

/** Ref chips (table in section 4.4): lane color for head and local, ☁ for remote, ⌂ for tag, red border for unpushed. */
function RefChip({ r, lane, unpushed }: { r: GitRef; lane: number; unpushed?: boolean }) {
  const laneColor = r.kind === 'head' ? 'var(--green)' : LANE_VAR[lane]!
  const style = unpushed
    ? { background: 'transparent', color: 'var(--redtext)', borderColor: 'var(--redline)' }
    : r.kind === 'head'
      ? { background: laneColor, color: 'var(--bg)', borderColor: laneColor }
      : r.kind === 'local'
        ? { background: 'transparent', color: laneColor, borderColor: laneColor }
        : r.kind === 'remote'
          ? { background: 'var(--hover)', color: 'var(--text4)', borderColor: 'var(--line3)' }
          : { background: 'var(--tagamber)', color: 'var(--hash)', borderColor: 'var(--amberline)' }
  const prefix = unpushed ? '' : r.kind === 'remote' ? '☁ ' : r.kind === 'tag' ? '⌂ ' : ''
  return (
    <span
      className="mono"
      data-ref={unpushed ? 'unpushed' : r.kind}
      style={{
        flex: unpushed ? 'none' : '0 1 auto',
        padding: '0 5px',
        borderRadius: 4,
        lineHeight: '15px',
        border: '1px solid',
        maxWidth: 150,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        ...style,
      }}
    >
      {prefix}
      {r.kind === 'head' && !unpushed ? `HEAD → ${r.name}` : r.name}
    </span>
  )
}
