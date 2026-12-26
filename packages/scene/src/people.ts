// People walking on sidewalks. Seven out of ten carry an umbrella.
import * as THREE from 'three'
import { isLink } from './ground.js'
import { merge, paint } from './parts.js'
import type { P2 } from './types.js'
import { length, rng, walk, type World } from './world.js'

export function makePeople(world: World, wanted: number) {
  const random = rng(99)
  const routes: { pts: P2[]; off: number }[] = []
  for (const p of world.data.paths)
    if (/footway|pedestrian/.test(p.cls) && length(p.pts) > 25 && Math.hypot(...p.pts[0]) < 560)
      routes.push({ pts: p.pts, off: 0 })
  for (const r of world.data.roads) {
    if (isLink(r) || length(r.pts) < 40) continue
    // Put more people on the starting street.
    const more = r.name === '대왕판교로606번길' ? 3 : 1
    for (let i = 0; i < more; i++) for (const s of [1, -1]) routes.push({ pts: r.pts, off: s * (r.w / 2 + 3.2) })
  }
  const n = routes.length > 0 ? wanted : 0
  const people = Array.from({ length: n }, () => {
    const route = routes[Math.floor(random() * routes.length)]
    const total = length(route.pts)
    return {
      ...route,
      off: route.off + (random() - 0.5) * 1.7,
      total,
      at: random() * total,
      dir: random() < 0.5 ? 1 : -1,
      speed: 0.9 + random() * 0.6,
      size: 0.93 + random() * 0.14,
      umbrella: random() < 0.72,
      phase: random() * 6,
      tick: 0,
      hide: false,
    }
  })
  const coat = new THREE.LatheGeometry(
    [
      [0.0, 1.5],
      [0.13, 1.49],
      [0.21, 1.4],
      [0.23, 1.15],
      [0.22, 0.95],
      [0.29, 0.52],
      [0.0, 0.55],
    ]
      .map((p) => new THREE.Vector2(...p))
      .reverse(),
    12,
  )
  const arm = (z: number, a: number) => new THREE.CapsuleGeometry(0.055, 0.46, 3, 6).rotateX(a).translate(0.03, 1.07, z)
  const body = merge([
    paint(coat, 0xffffff),
    paint(arm(0.25, -0.16), 0xe8e8e8),
    paint(arm(-0.25, 0.16), 0xe8e8e8),
    paint(new THREE.TorusGeometry(0.1, 0.055, 6, 10).rotateX(Math.PI / 2).translate(0, 1.5, 0), 0xb09090),
  ])
  const head = merge([
    paint(new THREE.SphereGeometry(0.115, 12, 10).scale(0.95, 1.18, 0.9).translate(0.015, 1.66, 0), 0xb98a70),
    paint(new THREE.SphereGeometry(0.13, 12, 10).scale(0.98, 1.12, 0.98).translate(-0.025, 1.685, 0), 0x1b1516),
  ])
  const leg = merge([
    paint(new THREE.CylinderGeometry(0.075, 0.055, 0.78, 7).translate(0, -0.39, 0), 0x1d1c24),
    paint(new THREE.BoxGeometry(0.25, 0.09, 0.1).translate(0.05, -0.77, 0), 0x121116),
  ])
  const ribs = new THREE.SphereGeometry(0.62, 8, 4, 0, Math.PI * 2, 0, 1.05).translate(0, -0.36, 0)
  const umb = merge([
    paint(ribs.toNonIndexed(), 0xffffff),
    paint(new THREE.CylinderGeometry(0.012, 0.012, 1, 5).translate(0, -0.3, 0), 0x777777),
  ])
  umb.computeVertexNormals()
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide })
  const make = (g: THREE.BufferGeometry) => {
    const m = new THREE.InstancedMesh(g, mat, Math.max(1, n))
    m.count = n
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    m.castShadow = true
    m.frustumCulled = false
    return m
  }
  const [mBody, mHead, mL, mR, mU] = [body, head, leg, leg, umb].map(make)
  const coats = [0x1f2028, 0x2d2a33, 0x4b3427, 0x3a4252, 0x6d5b4c, 0x7a2f2c, 0x26394a, 0x8b8579]
  const umbs = [0x17171d, 0x20304e, 0xb7a88f, 0x7a1f24, 0x2b5b4d, 0xc9c5c0, 0x1d1d22, 0x334a8a]
  const c = new THREE.Color()
  people.forEach((_, i) => {
    mBody.setColorAt(i, c.set(coats[Math.floor(random() * coats.length)]))
    mU.setColorAt(i, c.set(umbs[Math.floor(random() * umbs.length)]))
  })
  const group = new THREE.Group().add(mBody, mHead, mL, mR, mU)
  const [base, m, o] = [new THREE.Object3D(), new THREE.Matrix4(), new THREE.Object3D()]
  const spot = [0, 0, 1, 0]
  const update = (t: number, dt: number) => {
    people.forEach((p, i) => {
      p.at += p.speed * p.dir * dt
      if (p.at > p.total - 0.1 || p.at < 0.1) {
        p.dir *= -1
        p.at = Math.max(0.1, Math.min(p.total - 0.1, p.at))
      }
      walk(
        p.pts,
        1e9,
        (x, z, dx, dz) => {
          spot[0] = x - dz * p.off
          spot[1] = z + dx * p.off
          spot[2] = dx * p.dir
          spot[3] = dz * p.dir
        },
        p.at,
      )
      // When someone walking beside a road enters a building or the roadway of an intersection, hide them for that stretch.
      if ((p.tick++ + i) % 20 === 0) p.hide = !!world.house(spot[0], spot[1])
      const step = Math.sin(t * p.speed * 5.2 + p.phase)
      base.position.set(spot[0], Math.abs(step) * 0.025, spot[1])
      base.rotation.set(0, Math.atan2(-spot[3], spot[2]), 0)
      base.scale.setScalar(p.hide ? 0 : p.size)
      base.updateMatrix()
      mBody.setMatrixAt(i, base.matrix)
      mHead.setMatrixAt(i, base.matrix)
      for (const [mesh, s] of [
        [mL, 1],
        [mR, -1],
      ] as const) {
        o.position.set(0, 0.82, 0.09 * s)
        o.rotation.set(0, 0, step * 0.42 * s)
        o.scale.setScalar(1)
        o.updateMatrix()
        mesh.setMatrixAt(i, m.multiplyMatrices(base.matrix, o.matrix))
      }
      o.position.set(0.12, 2.02, 0.1)
      o.rotation.set(0.05, 0, -0.1)
      o.scale.setScalar(p.umbrella ? 1 : 0)
      o.updateMatrix()
      mU.setMatrixAt(i, m.multiplyMatrices(base.matrix, o.matrix))
    })
    for (const x of [mBody, mHead, mL, mR, mU]) x.instanceMatrix.needsUpdate = true
  }
  return { group, update }
}
