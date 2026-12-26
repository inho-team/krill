// Cars: drive the map's road network in the right lanes and stop behind cars ahead and for the bicycle.
import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { merge, paint } from './props.js'
import { length, rng } from './world.js'

export class Network {
  constructor(data) {
    this.next = new Map()
    this.edges = []
    const add = (from, e) => {
      this.edges.push(e)
      if (!this.next.has(from)) this.next.set(from, [])
      this.next.get(from).push(e)
    }
    for (const r of data.roads) {
      const total = length(r.pts)
      if (total < 1) continue
      const lanes = r.oneway ? r.lanes : Math.max(1, Math.floor(r.lanes / 2))
      add(r.a, { r, pts: r.pts, total, to: r.b, lanes, from: r.a })
      if (!r.oneway) add(r.b, { r, pts: [...r.pts].reverse(), total, to: r.a, lanes, from: r.b })
    }
  }
  // Pick a road close to the current direction. Do not go back the way it came.
  pick(e, random) {
    const [p, q] = [e.pts.at(-2), e.pts.at(-1)]
    const h = Math.atan2(q[1] - p[1], q[0] - p[0])
    const all = (this.next.get(e.to) ?? []).filter((n) => n.r !== e.r).map((n) => {
      const d = Math.abs(((Math.atan2(n.pts[1][1] - n.pts[0][1], n.pts[1][0] - n.pts[0][0]) - h + 9.4248) % 6.2832) - 3.1416)
      return { n, d }
    }).filter((o) => o.d < 2.1).sort((a, b) => a.d - b.d)
    if (!all.length) return null
    return (random() < 0.72 ? all[0] : all[Math.floor(random() * all.length)]).n
  }
  // Position and direction on the lane. lane 0 is nearest the center.
  spot(e, at, lane, out) {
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
    const off = e.r.oneway ? (Math.min(lane, e.lanes - 1) + 0.5) * w - (e.r.w - 0.6) / 2 : (Math.min(lane, e.lanes - 1) + 0.5) * w
    out.x = a[0] + dx * left - dz * off
    out.z = a[1] + dz * left + dx * off
    out.dx = dx
    out.dz = dz
    return out
  }
}

const slab = (shape, w, bevel, y = 0) => {
  const s = new THREE.Shape(shape.map((p) => new THREE.Vector2(...p)))
  return new THREE.ExtrudeGeometry(s, { depth: w - bevel * 2, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, steps: 1 }).translate(0, y, -(w - bevel * 2) / 2)
}
function wheels(xs, r, w) {
  return xs.flatMap((x) => [1, -1].flatMap((s) => [
    paint(new THREE.CylinderGeometry(r, r, 0.22, 16).rotateX(Math.PI / 2).translate(x, r, s * (w / 2 - 0.1)), 0x0d0d10),
    paint(new THREE.CylinderGeometry(r * 0.62, r * 0.62, 0.24, 10).rotateX(Math.PI / 2).translate(x, r, s * (w / 2 - 0.1)), 0x77777f),
  ]))
}
const lampBox = (w, h, d, x, y, z, c) => paint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), c)
function car(suv) {
  const h = suv ? 0.2 : 0
  const body = slab([[-2.2, 0.38], [2.15, 0.38], [2.22, 0.62], [2.05, 0.82 + h * 0.6], [0.95, 0.96 + h], [-1.75, 1.0 + h], [-2.2, 0.92 + h]], 1.82, 0.07)
  const glass = slab(suv ? [[1.0, 0.98 + h], [0.25, 1.52 + h], [-1.75, 1.55 + h], [-2.08, 1.0 + h]] : [[1.0, 0.96], [0.2, 1.4], [-0.95, 1.42], [-1.8, 1.0]], 1.6, 0.09)
  const roof = slab(suv ? [[0.2, 1.56 + h], [-1.7, 1.59 + h], [-1.7, 1.63 + h], [0.15, 1.6 + h]] : [[0.12, 1.44], [-0.9, 1.46], [-0.9, 1.5], [0.08, 1.48]], 1.45, 0.03)
  return {
    len: 4.6,
    body: merge([paint(body, 0xffffff), paint(roof, 0xffffff)]),
    trim: merge([paint(glass, 0x0b0e13), ...wheels([1.35, -1.35], 0.33, 1.84), lampBox(0.06, 0.13, 0.5, 2.26, 0.5, 0, 0x111114), lampBox(0.04, 0.12, 0.5, -2.3, 0.62, 0, 0xbdbdb8), ...[1, -1].map((s) => lampBox(0.14, 0.12, 0.2, 0.75, 1.03 + h, s * 1.0, 0x18181c))]),
    front: merge([1, -1].map((s) => lampBox(0.1, 0.1, 0.42, 2.2, 0.7 + h * 0.6, s * 0.64, 0xffffff))),
    rear: merge([lampBox(0.08, 0.07, 1.5, -2.27, 0.88 + h, 0, 0x999999), ...[1, -1].map((s) => lampBox(0.1, 0.13, 0.36, -2.27, 0.86 + h, s * 0.68, 0xffffff))]),
  }
}
function bus() {
  const b = new RoundedBoxGeometry(11, 2.7, 2.5, 3, 0.16).translate(0, 1.75, 0)
  return {
    len: 11.4,
    body: paint(b, 0xffffff),
    trim: merge([lampBox(10.2, 0.98, 2.53, -0.2, 2.05, 0, 0x0b0e13), lampBox(0.06, 1.45, 2.2, 5.5, 1.95, 0, 0x0b0e13), lampBox(3, 0.25, 1.6, -1, 3.2, 0, 0xc6c8d0), ...wheels([3.3, -3], 0.48, 2.52)]),
    front: merge([...[1, -1].map((s) => lampBox(0.08, 0.16, 0.4, 5.53, 0.85, s * 0.9, 0xffffff)), lampBox(0.05, 0.22, 1.5, 5.55, 2.82, 0, 0xff9a30)]),
    rear: merge([1, -1].map((s) => lampBox(0.08, 0.4, 0.16, -5.53, 1.1, s * 1.05, 0xffffff))),
  }
}

export function makeTraffic(world, net, n) {
  const random = rng(42)
  const roads = net.edges.filter((e) => e.total > 25 && !/residential|unclassified/.test(e.r.cls) && Math.min(...e.pts.map((p) => Math.hypot(...p))) < 520)
  const cars = []
  const s = {}
  for (let k = 0; k < n * 12 && cars.length < n; k++) {
    const e = roads[Math.floor(random() * roads.length)]
    const c = { e, at: random() * e.total, lane: Math.floor(random() * e.lanes), v: 7, max: 8 + random() * 5, type: random() < 0.1 ? 2 : random() < 0.45 ? 1 : 0, x: 0, z: 0, dx: 1, dz: 0 }
    net.spot(e, c.at, c.lane, s)
    if (cars.some((o) => Math.hypot(o.x - s.x, o.z - s.z) < 14)) continue
    Object.assign(c, s)
    cars.push(c)
  }
  const paintMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.28, metalness: 0.35, envMapIntensity: 1.3 })
  const trimMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.16, metalness: 0.3 })
  const frontMat = new THREE.MeshBasicMaterial({ vertexColors: true, color: new THREE.Color(7, 6.2, 5) })
  const rearMat = new THREE.MeshBasicMaterial({ vertexColors: true, color: new THREE.Color(5, 0.28, 0.16) })
  const group = new THREE.Group()
  const tones = [0xd9d9dc, 0x15161a, 0x8f939b, 0x3a3d45, 0xe6e4df, 0x1c2c4d, 0x6b1d1f, 0x55585e]
  const busTones = [0xb8272c, 0x2f7d4a, 0x2a5aa8]
  const col = new THREE.Color()
  const sets = [car(false), car(true), bus()].map((m, type) => {
    const mine = cars.filter((c) => c.type === type)
    const meshes = [[m.body, paintMat], [m.trim, trimMat], [m.front, frontMat], [m.rear, rearMat]].map(([g, mat], i) => {
      const x = new THREE.InstancedMesh(g, mat, Math.max(1, mine.length))
      x.count = mine.length
      x.castShadow = i < 2
      x.receiveShadow = i < 2
      x.frustumCulled = false
      group.add(x)
      return x
    })
    mine.forEach((c, i) => { c.len = m.len; meshes[0].setColorAt(i, col.set((type === 2 ? busTones : tones)[Math.floor(random() * (type === 2 ? 3 : 8))])) })
    return { mine, meshes }
  })
  const o = new THREE.Object3D()
  const update = (dt, me) => {
    for (const c of cars) {
      let gap = 60
      for (const q of me ? [...cars, me] : cars) {
        if (q === c) continue
        const [rx, rz] = [q.x - c.x, q.z - c.z]
        const f = rx * c.dx + rz * c.dz
        if (f <= 0 || f > 40) continue
        // Treated as a car ahead only when moving alongside or when it is the bicycle. For crossing cars, the farther one yields.
        if (Math.abs(rx * c.dz - rz * c.dx) < 1.7 && (q === me || q.dx * c.dx + q.dz * c.dz > 0.3)) gap = Math.min(gap, f - (c.len + (q.len ?? 2)) / 2)
      }
      const want = Math.max(0, Math.min(c.max, (gap - 3) * 0.7))
      c.v += Math.max(-9 * dt, Math.min(2.2 * dt, want - c.v))
      c.at += c.v * dt
      while (c.at > c.e.total) {
        const e = net.pick(c.e, random)
        c.at -= c.e.total
        // On reaching the edge of the map, reappear on another road far away.
        if (!e || Math.hypot(...e.pts[0]) > 760) {
          let t = 0
          do { c.e = roads[Math.floor(random() * roads.length)]; net.spot(c.e, 0, c.lane, s) } while (me && Math.hypot(s.x - me.x, s.z - me.z) < 260 && ++t < 30)
          c.at = 0
          Object.assign(c, s)
        } else c.e = e
      }
      net.spot(c.e, c.at, c.lane, s)
      // When the road changes, smoothly fill in the lane difference.
      const jump = Math.hypot(s.x - c.x, s.z - c.z) > 12
      const k = jump ? 1 : 1 - Math.exp(-dt * 6)
      c.x += (s.x - c.x) * k + (jump ? 0 : c.dx * c.v * dt * (1 - k))
      c.z += (s.z - c.z) * k + (jump ? 0 : c.dz * c.v * dt * (1 - k))
      const kr = jump ? 1 : 1 - Math.exp(-dt * 3.5)
      c.dx += (s.dx - c.dx) * kr
      c.dz += (s.dz - c.dz) * kr
      const l = Math.hypot(c.dx, c.dz) || 1
      c.dx /= l
      c.dz /= l
    }
    for (const { mine, meshes } of sets) {
      mine.forEach((c, i) => {
        o.position.set(c.x, 0, c.z)
        o.rotation.y = Math.atan2(-c.dz, c.dx)
        o.updateMatrix()
        for (const m of meshes) m.setMatrixAt(i, o.matrix)
      })
      for (const m of meshes) m.instanceMatrix.needsUpdate = true
    }
  }
  return { group, update, cars }
}
