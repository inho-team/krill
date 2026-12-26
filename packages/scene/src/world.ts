// A grid that quickly answers 'is this a road, or inside a building?' from the map data, and shared tools.
import type { Building, P2, PlaceData, Road, Spot } from './types.js'

export function rng(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const CELL = 24
const key = (i: number, j: number) => i * 100003 + j

function inside(ring: P2[], x: number, z: number) {
  let hit = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i]
    const [xj, zj] = ring[j]
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) hit = !hit
  }
  return hit
}

function segDist(x: number, z: number, a: P2, b: P2) {
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)))
  return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t)
}

/** One straight piece of a road. */
export type Seg = { a: P2; b: P2; road: Road }
export type Box = [number, number, number, number]

export class World {
  private readonly roadGrid = new Map<number, Seg[]>()
  private readonly houseGrid = new Map<number, Building[]>()
  readonly boxes = new Map<Building, Box>()
  readonly crossings: Spot[]

  constructor(readonly data: PlaceData) {
    const put = <T>(grid: Map<number, T[]>, x0: number, z0: number, x1: number, z1: number, v: T) => {
      for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++)
        for (let j = Math.floor(z0 / CELL); j <= Math.floor(z1 / CELL); j++) {
          const k = key(i, j)
          const list = grid.get(k)
          if (list) list.push(v)
          else grid.set(k, [v])
        }
    }
    for (const road of data.roads)
      for (let i = 1; i < road.pts.length; i++) {
        const [a, b] = [road.pts[i - 1], road.pts[i]]
        const m = road.w / 2 + 14
        put(
          this.roadGrid,
          Math.min(a[0], b[0]) - m,
          Math.min(a[1], b[1]) - m,
          Math.max(a[0], b[0]) + m,
          Math.max(a[1], b[1]) + m,
          { a, b, road },
        )
      }
    for (const b of data.buildings) {
      const xs = b.ring.map((p) => p[0])
      const zs = b.ring.map((p) => p[1])
      const box: Box = [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)]
      this.boxes.set(b, box)
      put(this.houseGrid, box[0] - 3, box[1] - 3, box[2] + 3, box[3] + 3, b)
    }
    this.crossings = data.nodes.filter((n) => n.kind === 'crossing')
  }

  // Distance to the nearest road edge. Negative on a road. skip tells which roads to leave out.
  road(x: number, z: number, skip?: (s: Seg) => boolean) {
    let best: { d: number; seg: Seg | null } = { d: 99, seg: null }
    for (const seg of this.roadGrid.get(key(Math.floor(x / CELL), Math.floor(z / CELL))) ?? []) {
      if (skip?.(seg)) continue
      const d = segDist(x, z, seg.a, seg.b) - seg.road.w / 2
      if (d < best.d) best = { d, seg }
    }
    return best
  }

  house(x: number, z: number): Building | null {
    for (const b of this.houseGrid.get(key(Math.floor(x / CELL), Math.floor(z / CELL))) ?? [])
      if (b.type !== 'roof' && inside(b.ring, x, z) && !b.holes.some((h) => inside(h, x, z))) return b
    return null
  }

  // Whether an object with radius r touches a building.
  blocked(x: number, z: number, r = 0.6): boolean {
    return [
      [0, 0],
      [r, 0],
      [-r, 0],
      [0, r],
      [0, -r],
    ].some(([dx, dz]) => this.house(x + dx, z + dz))
  }

  nearCrossing(x: number, z: number, r: number): boolean {
    return this.crossings.some((c) => Math.abs(c.p[0] - x) < r && Math.abs(c.p[1] - z) < r)
  }
}

// Walks a polyline at intervals of step. The callback gets the position, the direction and the distance covered.
export function walk(
  pts: P2[],
  step: number,
  fn: (x: number, z: number, dx: number, dz: number, at: number) => void,
  start = 0,
): void {
  let next = start
  let done = 0
  for (let i = 1; i < pts.length; i++) {
    const [ax, az] = pts[i - 1]
    const dx = pts[i][0] - ax
    const dz = pts[i][1] - az
    const len = Math.hypot(dx, dz)
    if (len < 0.01) continue
    while (next <= done + len) {
      const t = (next - done) / len
      fn(ax + dx * t, az + dz * t, dx / len, dz / len, next)
      next += step
    }
    done += len
  }
}

export function length(pts: P2[]): number {
  let n = 0
  for (let i = 1; i < pts.length; i++) n += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
  return n
}
