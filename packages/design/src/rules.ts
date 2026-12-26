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
  /** 잰 값. 보여 줄 글이다. */
  value: string
  /** 규칙과 등급이 같을 때 이 값도 같으면 한 묶음이다. */
  same: string
}
export type JudgeOptions = { rules: DesignRule[]; palette: string[] | null }
export type Judged = { findings: Finding[]; unknown: DesignReport['unknown']; ignored: number }

type Hit = Omit<Finding, 'rule' | 'selector' | 'text'>
/** 'unknown'은 재지 못해 판정하지 않았다는 뜻이다. */
type Verdict = Hit[] | 'unknown'

/** WCAG 2.2의 큰 글자: 18pt(24px), 굵으면 14pt(18.66px). */
const BIG_PX = 24
const BIG_BOLD_PX = 18.66
/** WCAG 2.2 2.5.8의 누르는 자리(px). */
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
      message: `글자 대비가 모자란다. 기준 ${least}:1`,
      // 올리면 기준을 넘은 것처럼 보인다(4.497 → 4.50).
      value: `${(Math.floor(got * 100) / 100).toFixed(2)}:1`,
      same: `${n.shape} ${color} ${ground} ${least}`,
    },
  ]
}

function clip(n: MeasuredNode): Verdict {
  const over = [['가로', n.cut?.x ?? 0] as const, ['세로', n.cut?.y ?? 0] as const].filter(([, px]) => px > CLIP_PX)
  if (!over.length) return NONE
  return [
    {
      level: 'warn',
      message: '글자가 상자에서 잘렸다. 말줄임표도 스크롤도 없다',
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
      message: '낱말 가운데에서 줄이 바뀐다',
      value: n.broken.slice(0, 3).join(', '),
      same: n.shape,
    },
  ]
}

function token(n: MeasuredNode, palette: Set<string>): Verdict {
  const colors = Object.values(n.paints ?? {}).map(parseColor)
  const odd = new Set(colors.flatMap((c) => (c && c.a > 0 && !palette.has(toHex(c)) ? [toHex(c)] : [])))
  if (!odd.size) return colors.includes(undefined) ? 'unknown' : NONE
  return [...odd].map((c) => ({ level: 'note', message: 'DESIGN.md에 없는 색', value: c, same: c }))
}

type Rect = MeasuredNode['rect']
const small = (r: Rect) => r.w < TARGET_PX || r.h < TARGET_PX
const center = (r: Rect) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 })
const holds = (a: Rect, b: Rect) => a.x <= b.x && a.y <= b.y && a.x + a.w >= b.x + b.w && a.y + a.h >= b.y + b.h

/** 작은 자리의 가운데에 그린 지름 24px 원이 이웃이나 이웃의 원과 겹치는지. 맞닿은 것은 겹친 것이 아니다. */
function crowded(r: Rect, other: Rect): boolean {
  // 누르는 줄 안의 단추처럼 감싼 것은 이웃이 아니다.
  if (holds(r, other) || holds(other, r)) return false
  const c = center(r)
  const near = (x: number, y: number, limit: number) => Math.hypot(c.x - x, c.y - y) < limit
  const x = Math.min(Math.max(c.x, other.x), other.x + other.w)
  const y = Math.min(Math.max(c.y, other.y), other.y + other.h)
  if (near(x, y, TARGET_PX / 2)) return true
  const o = center(other)
  return small(other) && near(o.x, o.y, TARGET_PX)
}

/** 스크롤에 가려진 줄은 자리만 이어질 뿐 보이는 단추의 이웃이 아니다. 가려진 것끼리는 온 자리로 견준다. */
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
      message: `누르는 자리가 ${TARGET_PX}×${TARGET_PX}px보다 작고 이웃과 붙어 있다`,
      value,
      same: `${n.shape} ${value}`,
    },
  ]
}

/** 크기 하나에서 잰 값을 판정한다. */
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
        message: '화면이 옆으로 밀린다. 내용의 폭/창의 폭',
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
        { level: 'warn', message: 'Tab으로 가도 겉모습이 바뀌지 않는다', value: '변화 없음', same: f.shape },
      ])
  const { frames, canvas, nodes } = m.skipped
  return { findings, ignored, unknown: { ...missed, frames, canvas, nodes, focus: focus && m.skipped.focus } }
}
