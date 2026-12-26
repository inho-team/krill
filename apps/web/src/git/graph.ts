/** One row of the commit graph. lane is the dot's lane; down is the lines going to the next row (lane → lane). */
export type GraphRow = { lane: number; down: { from: number; to: number }[] }

/** Mockup section 4.4: 4 lanes (x 8, 21, 34, 47). Extra branches are folded into the last lane. */
export const MAX_LANES = 4

/**
 * Places commits from the top (newest) down. Each lane waits for the next commit id.
 * If the first parent is already awaited in a lane further right, that lane is pulled into this commit's lane so the left lane continues.
 */
export function layoutGraph(commits: readonly { id: string; parents: readonly string[] }[]): GraphRow[] {
  let lanes: (string | null)[] = []
  const clamp = (n: number) => Math.min(n, MAX_LANES - 1)
  const free = (arr: (string | null)[]) => {
    const i = arr.indexOf(null)
    return i === -1 ? arr.length : i
  }
  return commits.map((c) => {
    let lane = lanes.indexOf(c.id)
    if (lane === -1) lane = free(lanes)
    const before = [...lanes]
    before[lane] = c.id
    // Other lanes waiting for the same commit end here.
    const next = before.map((v, j) => (v === c.id && j !== lane ? null : v))
    next[lane] = null
    const [first, ...rest] = c.parents
    if (first !== undefined) {
      const at = next.indexOf(first)
      if (at === -1) next[lane] = first
      else if (at > lane) {
        next[at] = null
        next[lane] = first
      }
    }
    for (const p of rest) if (!next.includes(p)) next[free(next)] = p
    const edges: { from: number; to: number }[] = []
    const add = (from: number, to: number) => {
      const e = { from: clamp(from), to: clamp(to) }
      if (!edges.some((x) => x.from === e.from && x.to === e.to)) edges.push(e)
    }
    before.forEach((v, j) => {
      if (v === null || j === lane || v === c.id) return
      add(j, next.indexOf(v))
    })
    for (const p of c.parents) add(lane, next.indexOf(p))
    edges.sort((a, b) => a.from - b.from || a.to - b.to)
    while (next.length && next.at(-1) === null) next.pop()
    lanes = next
    return { lane: clamp(lane), down: edges }
  })
}
