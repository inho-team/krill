import { diffLines, type DiffLine } from '../../../web/src/git/diff'

/** 바탕의 [from, to) 줄을 lines로 바꾼 한 곳. */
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

/** 합친 글의 한 줄. by는 그 줄을 더한 쪽이고, 없으면 바탕에 있던 줄이다. */
export type MergedLine = { text: string; by?: 'mine' | 'theirs' }
export type Merged =
  | { ok: true; text: string; lines: MergedLine[]; removed: { mine: number; theirs: number } }
  /** 같은 곳을 다르게 고쳐 저절로 합칠 수 없다. */
  | { ok: false }

/**
 * 같은 바탕에서 갈라진 두 글을 줄 단위로 합친다.
 * 두 쪽이 고친 곳이 겹치거나 맞닿으면 합치지 않는다(git과 같다).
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
  // 끝의 줄 바꿈은 바꾼 쪽을 따른다.
  const ends = (s: string) => s.endsWith('\n')
  const newline = ends(mine) !== ends(base) ? ends(mine) : ends(theirs)
  const text = lines.map((l) => l.text).join('\n') + (newline && lines.length > 0 ? '\n' : '')
  return { ok: true, text, lines, removed }
}

/** 덮어쓰면 사라지는 줄: 바탕에서 저쪽이 더했거나 고친 줄. */
export function lostLines(base: string, theirs: string): string[] {
  return diffLines(base, theirs)
    .filter((l) => l.kind === '+')
    .map((l) => l.text)
}
