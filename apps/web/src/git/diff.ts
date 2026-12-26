/** One line of a diff. old and new are line numbers (from 1) in each file. */
export type DiffLine = { kind: ' ' | '+' | '-'; text: string; old?: number; new?: number }

const split = (s: string) => {
  const lines = s.split('\n')
  if (lines.at(-1) === '') lines.pop()
  return lines
}

/** The number of cells for a table comparison. Beyond that, splits at lines that appear exactly once on each side. */
const MAX_CELLS = 1_000_000

/** Line-by-line diff. */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = split(before)
  const b = split(after)
  const out: DiffLine[] = []
  const same = (i: number, j: number) => out.push({ kind: ' ', text: a[i]!, old: i + 1, new: j + 1 })
  const removed = (i: number) => out.push({ kind: '-', text: a[i]!, old: i + 1 })
  const added = (j: number) => out.push({ kind: '+', text: b[j]!, new: j + 1 })

  const walk = (aFrom: number, aTo: number, bFrom: number, bTo: number): void => {
    while (aFrom < aTo && bFrom < bTo && a[aFrom] === b[bFrom]) same(aFrom++, bFrom++)
    let tail = 0
    while (aFrom < aTo - tail && bFrom < bTo - tail && a[aTo - tail - 1] === b[bTo - tail - 1]) tail++
    const [aEnd, bEnd] = [aTo - tail, bTo - tail]
    if ((aEnd - aFrom) * (bEnd - bFrom) <= MAX_CELLS) table(aFrom, aEnd, bFrom, bEnd)
    else {
      const anchors = uniquePairs(a, b, aFrom, aEnd, bFrom, bEnd)
      let [i, j] = [aFrom, bFrom]
      for (const [ai, bj] of anchors) {
        walk(i, ai, j, bj)
        same(ai, bj)
        ;[i, j] = [ai + 1, bj + 1]
      }
      if (anchors.length) walk(i, aEnd, j, bEnd)
      else {
        while (i < aEnd) removed(i++)
        while (j < bEnd) added(j++)
      }
    }
    for (let k = tail; k > 0; k--) same(aTo - k, bTo - k)
  }

  /** The longest common subsequence of lines (LCS). */
  const table = (aFrom: number, aTo: number, bFrom: number, bTo: number): void => {
    const n = aTo - aFrom
    const m = bTo - bFrom
    const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1))
    for (let i = n - 1; i >= 0; i--)
      for (let j = m - 1; j >= 0; j--)
        dp[i]![j] = a[aFrom + i] === b[bFrom + j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!)
    let i = 0
    let j = 0
    while (i < n && j < m) {
      if (a[aFrom + i] === b[bFrom + j]) same(aFrom + i++, bFrom + j++)
      else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) removed(aFrom + i++)
      else added(bFrom + j++)
    }
    while (i < n) removed(aFrom + i++)
    while (j < m) added(bFrom + j++)
  }

  walk(0, a.length, 0, b.length)
  return out
}

/** Pairs of lines that appear exactly once on each side. Keeps only the longest run whose order does not cross. */
function uniquePairs(a: string[], b: string[], aFrom: number, aTo: number, bFrom: number, bTo: number) {
  const once = (lines: string[], from: number, to: number) => {
    const at = new Map<string, number>()
    for (let i = from; i < to; i++) at.set(lines[i]!, at.has(lines[i]!) ? -1 : i)
    return at
  }
  const inB = once(b, bFrom, bTo)
  const pairs: { a: number; b: number; prev?: number }[] = []
  for (const [line, i] of once(a, aFrom, aTo)) {
    const j = inB.get(line)
    if (i >= 0 && j !== undefined && j >= 0) pairs.push({ a: i, b: j })
  }
  // Map keeps insertion order, so repeated lines do not disturb the order of a. Finds the longest increasing subsequence.
  const ends: number[] = []
  pairs.forEach((p, k) => {
    let lo = 0
    let hi = ends.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (pairs[ends[mid]!]!.b < p.b) lo = mid + 1
      else hi = mid
    }
    if (lo > 0) p.prev = ends[lo - 1]!
    ends[lo] = k
  })
  const out: [number, number][] = []
  for (let k = ends.at(-1); k !== undefined; k = pairs[k]!.prev) out.push([pairs[k]!.a, pairs[k]!.b])
  return out.reverse()
}

/** A group of lines to show. A folded group is count lines starting at from. */
export type DiffPart = { from: number; count: number; folded: boolean }

/** Shows only up to context lines around changes and the lines chosen by keep; folds the rest. */
export function foldDiff(lines: DiffLine[], keep: (l: DiffLine) => boolean = () => false, context = 3): DiffPart[] {
  const show = new Uint8Array(lines.length)
  lines.forEach((l, i) => {
    if (l.kind !== ' ' || keep(l)) show.fill(1, Math.max(0, i - context), i + context + 1)
  })
  const parts: DiffPart[] = []
  for (let i = 0; i < lines.length;) {
    const from = i
    while (i < lines.length && show[i] === show[from]) i++
    // Folding a single line saves no space.
    const folded = !show[from] && i - from > 1
    const last = parts.at(-1)
    if (last && !folded && !last.folded) last.count += i - from
    else parts.push({ from, count: i - from, folded })
  }
  return parts
}

/** Keeps only the first limit lines. Folded groups do not count. more means lines remain. */
export function takeParts(parts: DiffPart[], limit: number): { parts: DiffPart[]; more: boolean } {
  const out: DiffPart[] = []
  let left = limit
  for (const p of parts) {
    if (left <= 0) return { parts: out, more: true }
    if (p.folded) out.push(p)
    else {
      out.push({ ...p, count: Math.min(p.count, left) })
      left -= p.count
    }
  }
  return { parts: out, more: left < 0 }
}

/** Pairs deletions and additions in a changed section in order, and realigns both sides at common lines. */
export function splitRows(lines: DiffLine[]) {
  const rows: { old?: DiffLine; new?: DiffLine }[] = []
  let old: DiffLine[] = [],
    next: DiffLine[] = []
  function flush() {
    for (let i = 0; i < Math.max(old.length, next.length); i++)
      rows.push({ ...(old[i] ? { old: old[i]! } : {}), ...(next[i] ? { new: next[i]! } : {}) })
    old = []
    next = []
  }
  for (const line of lines) {
    if (line.kind === '-') old.push(line)
    else if (line.kind === '+') next.push(line)
    else {
      flush()
      rows.push({
        old: { kind: ' ', text: line.text, old: line.old! },
        new: { kind: ' ', text: line.text, new: line.new! },
      })
    }
  }
  flush()
  return rows
}
