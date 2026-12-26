// Grid and shared tools that quickly answer 'is this a road or inside a building?' from map data.
export function rng(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const CELL = 24
const key = (i, j) => i * 100003 + j

function inside(ring, x, z) {
  let hit = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i]
    const [xj, zj] = ring[j]
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) hit = !hit
  }
  return hit
}

function segDist(x, z, a, b) {
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)))
  return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t)
}

export class World {
  constructor(data) {
    this.data = data
    this.roadGrid = new Map()
    this.houseGrid = new Map()
    const put = (grid, x0, z0, x1, z1, v) => {
      for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++)
        for (let j = Math.floor(z0 / CELL); j <= Math.floor(z1 / CELL); j++) {
          const k = key(i, j)
          if (!grid.has(k)) grid.set(k, [])
          grid.get(k).push(v)
        }
    }
    for (const road of data.roads)
      for (let i = 1; i < road.pts.length; i++) {
        const [a, b] = [road.pts[i - 1], road.pts[i]]
        const m = road.w / 2 + 14
        put(this.roadGrid, Math.min(a[0], b[0]) - m, Math.min(a[1], b[1]) - m, Math.max(a[0], b[0]) + m, Math.max(a[1], b[1]) + m, { a, b, road })
      }
    for (const b of data.buildings) {
      const xs = b.ring.map((p) => p[0])
      const zs = b.ring.map((p) => p[1])
      b.box = [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)]
      put(this.houseGrid, b.box[0] - 3, b.box[1] - 3, b.box[2] + 3, b.box[3] + 3, b)
    }
    this.crossings = data.nodes.filter((n) => n.kind === 'crossing')
  }

  // Distance to the nearest road edge. Negative inside a road. skip is a road test to leave out of the count.
  road(x, z, skip) {
    let best = { d: 99, seg: null }
    for (const seg of this.roadGrid.get(key(Math.floor(x / CELL), Math.floor(z / CELL))) ?? []) {
      if (skip?.(seg)) continue
      const d = segDist(x, z, seg.a, seg.b) - seg.road.w / 2
      if (d < best.d) best = { d, seg }
    }
    return best
  }

  house(x, z) {
    for (const b of this.houseGrid.get(key(Math.floor(x / CELL), Math.floor(z / CELL))) ?? [])
      if (b.type !== 'roof' && inside(b.ring, x, z) && !b.holes.some((h) => inside(h, x, z))) return b
    return null
  }

  // Whether an object of radius r touches a building.
  blocked(x, z, r = 0.6) {
    return !!(this.house(x, z) || this.house(x + r, z) || this.house(x - r, z) || this.house(x, z + r) || this.house(x, z - r))
  }

  nearCrossing(x, z, r) {
    return this.crossings.some((c) => Math.abs(c.p[0] - x) < r && Math.abs(c.p[1] - z) < r)
  }
}

// Walks a polyline at intervals of step. The callback receives the position, the direction and the distance covered.
export function walk(pts, step, fn, start = 0) {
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

export function length(pts) {
  let n = 0
  for (let i = 1; i < pts.length; i++) n += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
  return n
}
