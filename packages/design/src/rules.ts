import {
  contrastOf,
  type DesignLevel,
  type DesignReport,
  type DesignRule,
  type Measured,
  type MeasuredNode,
} from '@pitter/protocol'
import { flatten, parseColor, toHex } from './color.js'

export type Finding = {
  rule: DesignRule
  level: DesignLevel
  message: string
  selector: string
  text: string
  /** The measured value, as text to show. */
  value: string
  /** Findings with the same rule and level form one group when this value is the same too. */
  same: string
}
export type JudgeOptions = { rules: DesignRule[]; palette: string[] | null }
export type Judged = { findings: Finding[]; unknown: DesignReport['unknown']; ignored: number }

type Hit = Omit<Finding, 'rule' | 'selector' | 'text'>
/** 'unknown' means it could not be measured and was not judged. */
type Verdict = Hit[] | 'unknown'

/** Large text in WCAG 2.2: 18pt (24px), or 14pt (18.66px) if bold. */
const BIG_PX = 24
const BIG_BOLD_PX = 18.66
/** Target size in WCAG 2.2 2.5.8 (px). */
const TARGET_PX = 24
const CLIP_PX = 6
const NONE: Verdict = []

function contrast(n: MeasuredNode): Verdict {
  if (n.color === undefined || n.disabled) return NONE
  if (!n.grounds || n.grounds === 'unknown') return 'unknown'
  const ground = flatten(n.grounds)
  const color = flatten([...n.grounds, n.color])
  if (!ground || !color || n.fontPx === undefined) return 'unknown'
  const big = n.fontPx >= BIG_PX || (n.fontPx >= BIG_BOLD_PX && (n.weight ?? 400) >= 700)
  const least = big ? 3 : 4.5
  const got = contrastOf(color, ground)
  if (got >= least) return NONE
  return [
    {
      level: 'error',
      message: `Text contrast is too low. Required: ${least}:1`,
      // Rounding up would look like it passes (4.497 → 4.50).
      value: `${(Math.floor(got * 100) / 100).toFixed(2)}:1`,
      same: `${n.shape} ${color} ${ground} ${least}`,
    },
  ]
}

function clip(n: MeasuredNode): Verdict {
  const over = [['horizontal', n.cut?.x ?? 0] as const, ['vertical', n.cut?.y ?? 0] as const].filter(
    ([, px]) => px > CLIP_PX,
  )
  if (!over.length) return NONE
  return [
    {
      level: 'warn',
      message: 'Text is cut off by its box, with no ellipsis and no scrolling',
      value: over.map(([side, px]) => `${side} ${Math.round(px)}px`).join(' · '),
      same: `${n.shape} ${over.map(([side]) => side).join()}`,
    },
  ]
}

function koBreak(n: MeasuredNode): Verdict {
  if (!n.broken?.length) return NONE
  return [
    {
      level: n.kind === 'text' ? 'note' : 'warn',
      message: 'A line breaks in the middle of a word',
      value: n.broken.slice(0, 3).join(', '),
      same: n.shape,
    },
  ]
}

function token(n: MeasuredNode, palette: Set<string>): Verdict {
  const colors = Object.values(n.paints ?? {}).map(parseColor)
  const odd = new Set(colors.flatMap((c) => (c && c.a > 0 && !palette.has(toHex(c)) ? [toHex(c)] : [])))
  if (!odd.size) return colors.includes(undefined) ? 'unknown' : NONE
  return [...odd].map((c) => ({ level: 'note', message: 'Color is not in DESIGN.md', value: c, same: c }))
}

type Rect = MeasuredNode['rect']
const small = (r: Rect) => r.w < TARGET_PX || r.h < TARGET_PX
const center = (r: Rect) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 })
const holds = (a: Rect, b: Rect) => a.x <= b.x && a.y <= b.y && a.x + a.w >= b.x + b.w && a.y + a.h >= b.y + b.h

/** Whether a 24px circle at the center of a small target overlaps a neighbor or the circle of a neighbor. Touching is not overlapping. */
function crowded(r: Rect, other: Rect): boolean {
  // One that contains the other, like a button inside a clickable row, is not a neighbor.
  if (holds(r, other) || holds(other, r)) return false
  const c = center(r)
  const near = (x: number, y: number, limit: number) => Math.hypot(c.x - x, c.y - y) < limit
  const x = Math.min(Math.max(c.x, other.x), other.x + other.w)
  const y = Math.min(Math.max(c.y, other.y), other.y + other.h)
  if (near(x, y, TARGET_PX / 2)) return true
  const o = center(other)
  return small(other) && near(o.x, o.y, TARGET_PX)
}

/** A row hidden by scrolling only continues the layout and is not a neighbor of a visible button. Hidden ones are compared by their full boxes. */
function beside(n: MeasuredNode, other: MeasuredNode): boolean {
  const seen = other.target?.seen
  if (n.target?.seen) return !!seen && crowded(n.rect, other.rect)
  return (!seen || (seen.w > 0 && seen.h > 0)) && crowded(n.rect, seen ?? other.rect)
}

function target(n: MeasuredNode, targets: MeasuredNode[]): Verdict {
  if (!n.target || n.target.inline || n.disabled || !small(n.rect)) return NONE
  if (!targets.some((o) => o !== n && beside(n, o))) return NONE
  const value = `${Math.round(n.rect.w)}×${Math.round(n.rect.h)}`
  return [
    {
      level: 'error',
      message: `The target is smaller than ${TARGET_PX}×${TARGET_PX}px and too close to its neighbor`,
      value,
      same: `${n.shape} ${value}`,
    },
  ]
}

/** Judges the measurements of one size. */
export function judge(m: Measured, { rules, palette }: JudgeOptions): Judged {
  const findings: Finding[] = []
  const missed = { contrast: 0, token: 0 }
  let ignored = 0
  const add = (rule: DesignRule, n: Pick<MeasuredNode, 'selector' | 'text' | 'ignore'>, hits: Hit[]) => {
    if (n.ignore?.includes(rule)) ignored += hits.length
    else for (const h of hits) findings.push({ rule, selector: n.selector, text: n.text, ...h })
  }

  const { width, client, wide } = m.document
  if (rules.includes('overflow') && width - client > 1)
    add('overflow', { selector: wide[0] ?? 'html', text: '' }, [
      {
        level: 'error',
        message: 'The page scrolls sideways. Content width/window width',
        value: `${width}/${client}`,
        same: `${width}/${client}`,
      },
    ])

  const targets = m.nodes.filter((n) => n.target)
  const colors = new Set(palette)
  const checks: [DesignRule, (n: MeasuredNode) => Verdict][] = [
    ['contrast', contrast],
    ['clip', clip],
    ['target', (n) => target(n, targets)],
    ['ko-break', koBreak],
    ['token', (n) => (palette ? token(n, colors) : NONE)],
  ]
  const chosen = checks.filter(([rule]) => rules.includes(rule))
  for (const n of m.nodes)
    for (const [rule, check] of chosen) {
      const v = check(n)
      if (v !== 'unknown') add(rule, n, v)
      else if (!n.ignore?.includes(rule) && (rule === 'contrast' || rule === 'token')) missed[rule]++
    }

  const focus = rules.includes('focus')
  if (focus)
    for (const f of m.focus.filter((x) => !x.changed))
      add('focus', f, [
        { level: 'warn', message: 'The look does not change on Tab focus', value: 'no change', same: f.shape },
      ])
  const { frames, canvas, nodes } = m.skipped
  return { findings, ignored, unknown: { ...missed, frames, canvas, nodes, focus: focus && m.skipped.focus } }
}
