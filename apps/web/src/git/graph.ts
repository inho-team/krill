/** 커밋 그래프 한 행. lane은 점의 레인, down은 다음 행으로 내려가는 선(레인 → 레인). */
export type GraphRow = { lane: number; down: { from: number; to: number }[] }

/** 시안 4.4절: 레인은 4개(x 8·21·34·47). 넘치는 가지는 마지막 레인에 접어 그린다. */
export const MAX_LANES = 4

/**
 * 위(최신)에서 아래로 커밋을 놓는다. 각 레인은 다음에 올 커밋 id를 기다린다.
 * 첫 부모가 이미 더 오른쪽 레인에서 기다리면 그 레인을 이 커밋 레인으로 끌어와 왼쪽 레인이 이어지게 한다.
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
    // 같은 커밋을 기다리던 다른 레인은 여기서 끝난다.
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
