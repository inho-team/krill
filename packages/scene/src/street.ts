// Traffic lights and bus stops.
import * as THREE from 'three'
import { isLink } from './ground.js'
import { box, instances, merge, paint, tube, type Put } from './parts.js'
import type { Glow } from './types.js'
import type { World } from './world.js'

export function makeStreet(world: World, glows: Glow[]) {
  const group = new THREE.Group()
  const solid = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 })
  // Traffic light: the Korean horizontal type, with an arm reaching over the roadway from a pole on the right
  const sigPole: Put[] = []
  const sigR: Put[] = []
  const sigG: Put[] = []
  for (const n of world.data.nodes.filter((v) => v.kind === 'traffic_signals')) {
    const { seg } = world.road(...n.p)
    if (!seg) continue
    const l = Math.hypot(seg.b[0] - seg.a[0], seg.b[1] - seg.a[1])
    const [dx, dz] = [(seg.b[0] - seg.a[0]) / l, (seg.b[1] - seg.a[1]) / l]
    for (const s of seg.road.oneway ? [1] : [1, -1]) {
      const o = seg.road.w / 2 + 1.1
      let [x, z] = [n.p[0] - dz * o * s, n.p[1] + dx * o * s]
      for (let i = 0; i < 14 && world.road(x, z).d < 0.7; i++) {
        x += dx * s * 1.5 - dz * s * 0.5
        z += dz * s * 1.5 + dx * s * 0.5
      }
      if (world.road(x, z).d < 0.4 || sigPole.some((p) => Math.hypot(p.x - x, p.z - z) < 7)) continue
      const p = { x, z, r: Math.atan2(-dz * s, dx * s) }
      sigPole.push(p)
      ;(Math.abs(dx) > 0.7 ? sigG : sigR).push(p)
    }
  }
  // The model faces as seen by a car driving toward +x. The arm points left (-z) and the lights face -x.
  group.add(
    instances(
      merge([
        tube(0.13, 0.1, 6.4, 0, 0, 0, 0x4a4a52),
        box(0.12, 0.12, 7, 0, 6.1, -3.5, 0x4a4a52),
        box(0.3, 0.46, 1.72, -0.1, 5.75, -5.6, 0x17171b),
        box(0.28, 0.9, 0.4, -0.1, 2.9, 0, 0x17171b),
      ]),
      solid,
      sigPole,
    ),
  )
  const eye = (z: number, r = 0.16) => new THREE.CircleGeometry(r, 16).rotateY(-Math.PI / 2).translate(-0.27, 5.75, z)
  group.add(instances(eye(-6.2), new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 0.35, 0.2) }), sigR, false))
  group.add(instances(eye(-5.0), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.2, 5, 2.4) }), sigG, false))

  // Bus stop
  const stops: Put[] = []
  for (const n of world.data.nodes.filter((v) => v.kind === 'bus_stop')) {
    const { seg } = world.road(...n.p)
    if (!seg || isLink(seg.road)) continue
    const l = Math.hypot(seg.b[0] - seg.a[0], seg.b[1] - seg.a[1])
    const [dx, dz] = [(seg.b[0] - seg.a[0]) / l, (seg.b[1] - seg.a[1]) / l]
    const side = Math.sign((n.p[0] - seg.a[0]) * -dz + (n.p[1] - seg.a[1]) * dx) || 1
    const c = (n.p[0] - seg.a[0]) * dx + (n.p[1] - seg.a[1]) * dz
    const o = (seg.road.w / 2 + 2.6) * side
    const [x, z] = [seg.a[0] + dx * c - dz * o, seg.a[1] + dz * c + dx * o]
    if (world.road(x, z).d < 1.6 || world.blocked(x, z, 2) || stops.some((p) => Math.hypot(p.x - x, p.z - z) < 14))
      continue
    stops.push({ x, z, r: Math.atan2(-dz * side, dx * side) })
    glows.push({ x, z, dx, dz, len: 12, wid: 8, color: '#ffe2b8', k: 0.4 })
  }
  const metal = 0x3b3b43
  group.add(
    instances(
      merge([
        box(5, 0.12, 1.7, 0, 2.6, 0, metal),
        box(5, 0.05, 1.6, 0, 2.69, 0, 0xaeb2c2),
        ...[-2.4, 0, 2.4].map((x) => box(0.08, 2.6, 0.08, x, 1.3, 0.7, metal)),
        box(2.6, 0.08, 0.4, -0.6, 0.48, 0.4, 0x6b4a34),
        box(0.16, 2, 1.3, 2.4, 1.3, 0, metal),
      ]),
      solid,
      stops,
    ),
  )
  group.add(
    instances(
      merge([box(0.2, 1.7, 1.08, 2.4, 1.35, 0, 0xffffff), box(4.6, 0.03, 0.12, 0, 2.52, 0, 0xffffff)]),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(1.9, 1.35, 0.8) }),
      stops,
      false,
    ),
  )
  group.add(
    instances(
      paint(new THREE.PlaneGeometry(4.8, 1.9).translate(0, 1.45, 0.72), 0xffffff),
      new THREE.MeshStandardMaterial({
        color: 0x8fa0b0,
        transparent: true,
        opacity: 0.22,
        roughness: 0.05,
        metalness: 0.4,
        side: THREE.DoubleSide,
      }),
      stops,
      false,
    ),
  )

  return { group, count: { signals: sigPole.length, stops: stops.length } }
}
