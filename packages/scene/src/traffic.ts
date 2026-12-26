// Cars: drive in the right lanes of the map's road network, and stop behind the car ahead and the bicycle.
import * as THREE from 'three'
import { bus, car } from './car-models.js'
import type { Edge, Network, Place } from './network.js'
import { rng } from './world.js'

type Car = Place & { e: Edge; at: number; lane: number; v: number; max: number; type: number; len: number }
/** What cars must avoid (the bicycle). */
export type Rider = { x: number; z: number; dx: number; dz: number; len: number }

export function makeTraffic(net: Network, n: number) {
  const random = rng(42)
  const roads = net.edges.filter(
    (e) =>
      e.total > 25 &&
      !/residential|unclassified/.test(e.r.cls) &&
      Math.min(...e.pts.map((p) => Math.hypot(...p))) < 520,
  )
  const cars: Car[] = []
  const s = { x: 0, z: 0, dx: 1, dz: 0 }
  for (let k = 0; roads.length > 0 && k < n * 12 && cars.length < n; k++) {
    const e = roads[Math.floor(random() * roads.length)]
    const c: Car = {
      len: 4.6,
      e,
      at: random() * e.total,
      lane: Math.floor(random() * e.lanes),
      v: 7,
      max: 8 + random() * 5,
      type: random() < 0.1 ? 2 : random() < 0.45 ? 1 : 0,
      x: 0,
      z: 0,
      dx: 1,
      dz: 0,
    }
    net.spot(e, c.at, c.lane, s)
    if (cars.some((o) => Math.hypot(o.x - s.x, o.z - s.z) < 14)) continue
    Object.assign(c, s)
    cars.push(c)
  }
  const paintMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.28,
    metalness: 0.35,
    envMapIntensity: 1.3,
  })
  const trimMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.16, metalness: 0.3 })
  const frontMat = new THREE.MeshBasicMaterial({ vertexColors: true, color: new THREE.Color(7, 6.2, 5) })
  const rearMat = new THREE.MeshBasicMaterial({ vertexColors: true, color: new THREE.Color(5, 0.28, 0.16) })
  const group = new THREE.Group()
  const tones = [0xd9d9dc, 0x15161a, 0x8f939b, 0x3a3d45, 0xe6e4df, 0x1c2c4d, 0x6b1d1f, 0x55585e]
  const busTones = [0xb8272c, 0x2f7d4a, 0x2a5aa8]
  const col = new THREE.Color()
  const sets = [car(false), car(true), bus()].map((m, type) => {
    const mine = cars.filter((c) => c.type === type)
    const meshes = (
      [
        [m.body, paintMat],
        [m.trim, trimMat],
        [m.front, frontMat],
        [m.rear, rearMat],
      ] as const
    ).map(([g, mat], i) => {
      const x = new THREE.InstancedMesh(g, mat, Math.max(1, mine.length))
      x.count = mine.length
      x.castShadow = i < 2
      x.receiveShadow = i < 2
      x.frustumCulled = false
      group.add(x)
      return x
    })
    mine.forEach((c, i) => {
      c.len = m.len
      meshes[0].setColorAt(i, col.set((type === 2 ? busTones : tones)[Math.floor(random() * (type === 2 ? 3 : 8))]))
    })
    return { mine, meshes }
  })
  const o = new THREE.Object3D()
  /** Chooses the speed from the distance to the car ahead or the bicycle. */
  const slow = (c: Car, dt: number, me: Rider | null) => {
    let gap = 60
    for (const q of me ? [...cars, me] : cars) {
      if (q === c) continue
      const [rx, rz] = [q.x - c.x, q.z - c.z]
      const f = rx * c.dx + rz * c.dz
      if (f <= 0 || f > 40) continue
      // Counts as the car ahead only when going the same way or when it is the bicycle. For crossing cars, the farther one yields.
      if (Math.abs(rx * c.dz - rz * c.dx) < 1.7 && (q === me || q.dx * c.dx + q.dz * c.dz > 0.3))
        gap = Math.min(gap, f - (c.len + q.len) / 2)
    }
    const want = Math.max(0, Math.min(c.max, (gap - 3) * 0.7))
    c.v += Math.max(-9 * dt, Math.min(2.2 * dt, want - c.v))
  }
  /** Moves along the road, and picks the next road when it ends. */
  const advance = (c: Car, dt: number, me: Rider | null) => {
    c.at += c.v * dt
    while (c.at > c.e.total) {
      const e = net.pick(c.e, random)
      c.at -= c.e.total
      // On reaching the edge of the map, comes out again on another road far away.
      if (!e || Math.hypot(...e.pts[0]) > 760) {
        let t = 0
        do {
          c.e = roads[Math.floor(random() * roads.length)]
          net.spot(c.e, 0, c.lane, s)
        } while (me && Math.hypot(s.x - me.x, s.z - me.z) < 260 && ++t < 30)
        c.at = 0
        Object.assign(c, s)
      } else c.e = e
    }
  }
  /** Moves smoothly to the position on the lane. */
  const follow = (c: Car, dt: number) => {
    net.spot(c.e, c.at, c.lane, s)
    // Smooths out the lane difference when the road changes.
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
  const update = (dt: number, me: Rider | null) => {
    for (const c of cars) {
      slow(c, dt, me)
      advance(c, dt, me)
      follow(c, dt)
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
