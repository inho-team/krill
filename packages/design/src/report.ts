import {
  DESIGN_LEVELS,
  type DesignConditions,
  type DesignGroup,
  type DesignReport,
  type DesignSize,
  type Measured,
} from '@pitter/protocol'
import { judge, type Finding, type JudgeOptions } from './rules.js'

export type Comparison =
  | { differs: (keyof DesignConditions)[] }
  | { fixed: DesignGroup[]; left: (DesignGroup & { was: number })[]; added: DesignGroup[] }

export const sizeName = ({ width, height }: DesignSize) => `${width}x${height}`

/** Judges the measurements of each size and groups the same problems. */
export function report(all: Measured[], { rules, palette }: JudgeOptions): DesignReport {
  if (!all.length) throw new Error('There are no measurements.')
  const groups = new Map<string, DesignGroup>()
  const unknown: DesignReport['unknown'] = { contrast: 0, token: 0, frames: 0, canvas: 0, nodes: 0, focus: false }
  let ignored = 0
  for (const m of all) {
    const size = sizeName(m.size)
    const judged = judge(m, { rules, palette })
    ignored = Math.max(ignored, judged.ignored)
    for (const k of ['contrast', 'token', 'frames', 'canvas', 'nodes'] as const)
      unknown[k] = Math.max(unknown[k], judged.unknown[k])
    unknown.focus ||= judged.unknown.focus
    const here = Map.groupBy(judged.findings, (f) => JSON.stringify([f.rule, f.level, f.same]))
    for (const [key, found] of here) merge(groups, key, found, size)
  }
  return {
    version: 1,
    conditions: { url: all[0]!.url, sizes: all.map((m) => sizeName(m.size)), rules, palette },
    groups: [...groups.values()].sort(
      (a, b) => DESIGN_LEVELS.indexOf(a.level) - DESIGN_LEVELS.indexOf(b.level) || b.count - a.count,
    ),
    unknown,
    ignored,
  }
}

function merge(groups: Map<string, DesignGroup>, key: string, found: Finding[], size: string): void {
  const selectors = found.map((f) => f.selector)
  const old = groups.get(key)
  if (old) {
    old.selectors = [...new Set([...old.selectors, ...selectors])]
    old.count = Math.max(old.count, found.length)
    old.sizes.push(size)
    return
  }
  const { rule, level, message, value, text } = found[0]!
  groups.set(key, {
    rule,
    level,
    message,
    value,
    text,
    selectors: [...new Set(selectors)],
    count: found.length,
    sizes: [size],
  })
}

const plain = (v: DesignConditions[keyof DesignConditions]) =>
  JSON.stringify(Array.isArray(v) ? [...new Set<string>(v)].sort() : v)

/** The same problem if at least one element overlaps. For colors, the value must match too. */
const sameProblem = (a: DesignGroup, b: DesignGroup) => {
  if (a.rule !== b.rule || (a.rule === 'token' && a.value !== b.value)) return false
  const known = new Set(a.selectors)
  return b.selectors.some((s) => known.has(s))
}

/** Names of the conditions that differ. If there is any, the two cannot be compared. */
export const differing = (a: Partial<DesignConditions>, b: Partial<DesignConditions>): (keyof DesignConditions)[] =>
  (['url', 'sizes', 'rules', 'palette'] as const).filter(
    (k) => a[k] !== undefined && b[k] !== undefined && plain(a[k]) !== plain(b[k]),
  )

/** Compares before and after a fix. If the conditions differ, reports only what differs. */
export function compare(before: DesignReport, after: DesignReport): Comparison {
  const differs = differing(before.conditions, after.conditions)
  if (differs.length) return { differs }
  const left: (DesignGroup & { was: number })[] = []
  const added: DesignGroup[] = []
  for (const g of after.groups) {
    const old = before.groups.filter((b) => sameProblem(b, g))
    if (old.length) left.push({ ...g, was: old.reduce((sum, b) => sum + b.count, 0) })
    else added.push(g)
  }
  return { fixed: before.groups.filter((b) => !after.groups.some((g) => sameProblem(b, g))), left, added }
}
