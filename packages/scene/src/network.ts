// Road network: chooses which road to take and finds positions on lanes.
import type { P2, PlaceData, Road } from './types.js'
import { length } from './world.js'

/** One piece of road going in one direction. */
export type Edge = { r: Road; pts: P2[]; total: number; to: number; lanes: number }
/** A position on the road and the direction of travel. */
export type Place = { x: number; z: number; dx: number; dz: number }

export class Network {
  readonly edges: Edge[] = []
  private readonly next = new Map<number, Edge[]>()

  constructor(data: PlaceData) {
    const add = (from: number, e: Edge) => {
      this.edges.push(e)
      const list = this.next.get(from)
      if (list) list.push(e)
      else this.next.set(from, [e])
    }
    for (const r of data.roads) {
      const total = length(r.pts)
      if (total < 1) continue
      const lanes = r.oneway ? r.lanes : Math.max(1, Math.floor(r.lanes / 2))
      add(r.a, { r, pts: r.pts, total, to: r.b, lanes })
      if (!r.oneway) add(r.b, { r, pts: [...r.pts].reverse(), total, to: r.a, lanes })
    }
  }
  // Choose the road closest to the current direction. Do not go back the way it came.
  pick(e: Edge, random: () => number): Edge | null {
    const [p, q] = [e.pts.at(-2)!, e.pts.at(-1)!]
    const h = Math.atan2(q[1] - p[1], q[0] - p[0])
    const all = (this.next.get(e.to) ?? [])
      .filter((n) => n.r !== e.r)
      .map((n) => {
        const d = Math.abs(
          ((Math.atan2(n.pts[1][1] - n.pts[0][1], n.pts[1][0] - n.pts[0][0]) - h + 9.4248) % 6.2832) - 3.1416,
        )
        return { n, d }
      })
      .filter((o) => o.d < 2.1)
      .sort((a, b) => a.d - b.d)
    if (!all.length) return null
    return (random() < 0.72 ? all[0] : all[Math.floor(random() * all.length)]).n
  }
  // Position and direction on the lane. lane 0 is the one toward the center.
  spot<T extends Partial<Place>>(e: Edge, at: number, lane: number, to: T): T & Place {
    const out = to as T & Place
    let left = at
    let i = 1
    for (; i < e.pts.length - 1; i++) {
      const l = Math.hypot(e.pts[i][0] - e.pts[i - 1][0], e.pts[i][1] - e.pts[i - 1][1])
      if (left <= l) break
      left -= l
    }
    const [a, b] = [e.pts[i - 1], e.pts[i]]
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
    const [dx, dz] = [(b[0] - a[0]) / l, (b[1] - a[1]) / l]
    const w = (e.r.w - 0.6) / e.r.lanes
    const off = e.r.oneway
      ? (Math.min(lane, e.lanes - 1) + 0.5) * w - (e.r.w - 0.6) / 2
      : (Math.min(lane, e.lanes - 1) + 0.5) * w
    out.x = a[0] + dx * left - dz * off
    out.z = a[1] + dz * left + dx * off
    out.dx = dx
    out.dz = dz
    return out
  }
}
