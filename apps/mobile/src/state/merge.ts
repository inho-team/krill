import { diffLines, type DiffLine } from '../../../web/src/git/diff'

/** One place where lines [from, to) of the base are replaced with lines. */
type Hunk = { from: number; to: number; lines: string[] }

function hunksOf(lines: DiffLine[]): Hunk[] {
  const out: Hunk[] = []
  let at = 0
  let open: Hunk | undefined
  for (const l of lines) {
    if (l.kind === ' ') {
      open = undefined
      at++
      continue
    }
    if (!open) out.push((open = { from: at, to: at, lines: [] }))
    if (l.kind === '-') open.to = ++at
    else open.lines.push(l.text)
  }
  return out
}

const split = (s: string) => {
  const lines = s.split('\n')
  if (lines.at(-1) === '') lines.pop()
  return lines
}
const same = (a: Hunk, b: Hunk) =>
  a.from === b.from && a.to === b.to && a.lines.length === b.lines.length && a.lines.every((l, i) => l === b.lines[i])

/** One line of the merged text. by is the side that added it; if absent, the line was in the base. */
export type MergedLine = { text: string; by?: 'mine' | 'theirs' }
export type Merged =
  | { ok: true; text: string; lines: MergedLine[]; removed: { mine: number; theirs: number } }
  /** The same place was edited differently, so it cannot be merged automatically. */
  | { ok: false }

/**
 * Merges two texts that split from the same base, line by line.
 * If the places edited by the two sides overlap or touch, it does not merge (same as git).
 */
export function merge3(base: string, mine: string, theirs: string): Merged {
  const a = hunksOf(diffLines(base, mine))
  const b = hunksOf(diffLines(base, theirs))
  const baseLines = split(base)
  const lines: MergedLine[] = []
  const removed = { mine: 0, theirs: 0 }
  let at = 0
  let [i, j] = [0, 0]
  while (i < a.length || j < b.length) {
    const [x, y] = [a[i], b[j]]
    if (x && y && same(x, y)) j++
    else if (x && y && Math.max(x.from, y.from) <= Math.min(x.to, y.to)) return { ok: false }
    const mineFirst = x !== undefined && (y === undefined || x.from <= y.from)
    const h = mineFirst ? x! : y!
    const by = mineFirst ? 'mine' : 'theirs'
    for (; at < h.from; at++) lines.push({ text: baseLines[at]! })
    for (const text of h.lines) lines.push({ text, by })
    removed[by] += h.to - h.from
    at = h.to
    if (mineFirst) i++
    else j++
  }
  for (; at < baseLines.length; at++) lines.push({ text: baseLines[at]! })
  // The newline at the end follows the side that changed it.
  const ends = (s: string) => s.endsWith('\n')
  const newline = ends(mine) !== ends(base) ? ends(mine) : ends(theirs)
  const text = lines.map((l) => l.text).join('\n') + (newline && lines.length > 0 ? '\n' : '')
  return { ok: true, text, lines, removed }
}

/** Lines that overwriting would lose: those the other side added or edited relative to the base. */
export function lostLines(base: string, theirs: string): string[] {
  return diffLines(base, theirs)
    .filter((l) => l.kind === '+')
    .map((l) => l.text)
}
