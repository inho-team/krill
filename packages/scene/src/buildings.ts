// Buildings: raises map outlines to their height, and draws windows, lights and shop glass with a shader.
import * as THREE from 'three'
import { houseMaterial } from './house-material.js'
import type { Building, P2 } from './types.js'
import { rng, type World } from './world.js'

// 0 glass curtain wall, 1 apartment, 2 stone or panel shopping building, 9 roof
const CELL_W = [1.5, 4.2, 3.2]

/** One wall face. Used for attaching signs. */
export type Wall = { b: House; a: P2; len: number; n: [number, number, number]; dx: number; dz: number }
export type House = Building & { look: number; shops: boolean }
type Info = [seed: number, look: number, h: number, shops: number]

const area = (r: P2[]) =>
  r.reduce((s, p, i) => {
    const q = r[(i + 1) % r.length]
    return s + p[0] * -q[1] - q[0] * -p[1]
  }, 0) / 2

export function makeBuildings(world: World) {
  const random = rng(7)
  const A = {
    pos: [] as number[],
    nor: [] as number[],
    uv: [] as number[],
    info: [] as number[],
    wall: [] as number[],
  }
  const walls: Wall[] = []
  const put = (p: number[], n: number[], u: number, v: number, info: Info, y0: number) => {
    A.pos.push(...p)
    A.nor.push(...n)
    A.uv.push(u, v)
    A.info.push(...info)
    A.wall.push(y0)
  }

  const raise = (ring: P2[], y0: number, y1: number, info: Info, cell: number, note?: (w: Omit<Wall, 'b'>) => void) => {
    let u = 0
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length]
      const [dx, dz] = [b[0] - a[0], b[1] - a[1]]
      const len = Math.hypot(dx, dz)
      if (len < 0.02) return
      // On long walls, fit the number of cells so that windows are not cut at the wall ends.
      const long = len > cell * 1.5
      const u0 = long ? Math.ceil(u) : u
      const u1 = u0 + (long ? Math.round(len / cell) : len / cell)
      u = u1
      const n: Wall['n'] = [-dz / len, 0, dx / len]
      const P = [
        [a[0], y0, a[1], u0, y0],
        [b[0], y0, b[1], u1, y0],
        [b[0], y1, b[1], u1, y1],
        [a[0], y1, a[1], u0, y1],
      ]
      for (const k of [0, 1, 2, 0, 2, 3]) put(P[k].slice(0, 3), n, P[k][3], P[k][4], info, y1)
      note?.({ a, len, n, dx: dx / len, dz: dz / len })
    })
  }
  const lid = (ring: P2[], holes: P2[][], y: number, info: Info) => {
    const V = (r: P2[]) => r.map((p) => new THREE.Vector2(p[0], -p[1]))
    const all = [ring, ...holes].flat()
    for (const f of THREE.ShapeUtils.triangulateShape(V(ring), holes.map(V)))
      for (const i of f) put([all[i][0], y, all[i][1]], [0, 1, 0], all[i][0], all[i][1], [info[0], 9, info[2], 0], y)
  }

  for (const raw of world.data.buildings) {
    const b = raw as House
    const box = world.boxes.get(raw)!
    // Outlines must all be counterclockwise and holes clockwise so that the walls face outward.
    if (area(b.ring) < 0) b.ring.reverse()
    for (const h of b.holes) if (area(h) > 0) h.reverse()
    const seed = random()
    const size = Math.abs(area(b.ring))
    b.look = /apartments|residential/.test(b.type) ? 1 : (b.h > 26 && seed < 0.72) || b.type === 'office' ? 0 : 2
    if (b.guessed) b.h = size < 60 ? 4 : 8 + Math.round(seed * 3) * 3.6
    b.shops = b.look !== 1 && b.type !== 'school' && size > 90
    const info: Info = [seed, b.look, b.h, b.shops ? 1 : 0]
    if (b.type === 'roof') {
      raise(b.ring, 4.6, 5.2, [seed, 8, 5, 0], 3)
      lid(b.ring, b.holes, 5.2, info)
      continue
    }
    const cell = CELL_W[b.look]
    raise(b.ring, 0, b.h, info, cell, (w) => walls.push({ ...w, b }))
    for (const h of b.holes) raise(h, 0, b.h, info, cell)
    lid(b.ring, b.holes, b.h - 0.9, info)
    // Inner wall of the parapet
    raise([...b.ring].reverse(), b.h - 0.9, b.h, [seed, 8, b.h, 0], 3)
    // Rooftop machine room
    const [cx, cz] = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2]
    const n = b.look === 1 ? 1 : 2 + Math.floor(random() * 3)
    if (size > 200)
      for (let i = 0; i < n; i++) {
        const [x, z] = [
          cx + (random() - 0.5) * (box[2] - box[0]) * 0.5,
          cz + (random() - 0.5) * (box[3] - box[1]) * 0.5,
        ]
        const [w, d, h] = [2 + random() * 3, 2 + random() * 2.5, 2.2 + random() * 2.4]
        const r: P2[] = [
          [x - w, z + d],
          [x + w, z + d],
          [x + w, z - d],
          [x - w, z - d],
        ]
        if (!r.every((p) => world.house(...p) === raw)) continue
        raise(r, b.h - 0.9, b.h + h, [seed, 8, b.h, 0], 3)
        lid(r, [], b.h + h, info)
      }
  }

  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(A.pos, 3))
  g.setAttribute('normal', new THREE.Float32BufferAttribute(A.nor, 3))
  g.setAttribute('aCell', new THREE.Float32BufferAttribute(A.uv, 2))
  g.setAttribute('aInfo', new THREE.Float32BufferAttribute(A.info, 4))
  g.setAttribute('aTop', new THREE.Float32BufferAttribute(A.wall, 1))

  const mat = houseMaterial()
  const mesh = new THREE.Mesh(g, mat)
  mesh.castShadow = mesh.receiveShadow = true
  return { mesh, walls }
}
