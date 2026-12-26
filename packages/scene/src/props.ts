// Things along the road: winter street trees with string lights, street lamps, bollards.
import * as THREE from 'three'
import { isLink } from './ground.js'
import { box, instances, merge, paint, tube, type Put } from './parts.js'
import { makeStreet } from './street.js'
import type { Glow } from './types.js'
import { rng, walk, type World } from './world.js'

function tree(seed: number): { geo: THREE.BufferGeometry; lights: number[] } {
  const random = rng(seed)
  const parts: THREE.BufferGeometry[] = []
  const lights: number[] = []
  const grow = (p: THREE.Vector3, d: THREE.Vector3, len: number, r: number, depth: number) => {
    const q = p.clone().addScaledVector(d, len)
    const g = new THREE.CylinderGeometry(r * 0.68, r, len, depth > 2 ? 6 : 3, 1, true).translate(0, len / 2, 0)
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d)).translate(p.x, p.y, p.z)
    parts.push(paint(g, depth > 2 ? 0x3a302c : 0x4a4146))
    if (depth >= 2)
      for (let i = 0; i < (depth === 4 ? 46 : 12); i++) {
        const a = i * 1.1
        const c = p.clone().lerp(q, i / (depth === 4 ? 46 : 12))
        lights.push(c.x + Math.cos(a) * r * 1.15, c.y, c.z + Math.sin(a) * r * 1.15)
      }
    if (!depth) return
    const n = depth === 4 ? 5 : 3
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 6.28 + random() * 1.4
      const e = new THREE.Vector3(Math.cos(a), 0, Math.sin(a))
        .multiplyScalar(0.55 + random() * 0.3)
        .addScaledVector(d, 0.8)
        .add(new THREE.Vector3(0, 0.22, 0))
        .normalize()
      grow(
        p.clone().lerp(q, i === 0 ? 1 : 0.72 + random() * 0.28),
        e,
        len * (0.56 + random() * 0.18),
        r * 0.6,
        depth - 1,
      )
    }
  }
  grow(new THREE.Vector3(), new THREE.Vector3(0, 1, 0), 2.7, 0.13, 4)
  return { geo: merge(parts), lights }
}

type Tree = Put & { r: number; s: number; lit: boolean }

export function makeProps(world: World, glows: Glow[]) {
  const random = rng(3)
  const group = new THREE.Group()
  const lampAt: Put[] = []
  const treeAt: Tree[] = []
  const postAt: Put[] = []
  const clear = (x: number, z: number, m: number) => world.road(x, z).d > m && !world.blocked(x, z, 1.4)

  for (const r of world.data.roads) {
    if (isLink(r)) continue
    for (const s of [1, -1]) {
      const off = r.w / 2 + 1.7
      const at = (x: number, z: number, dx: number, dz: number, o: number) => [x - dz * o * s, z + dx * o * s]
      walk(
        r.pts,
        28,
        (x, z, dx, dz) => {
          const [px, pz] = at(x, z, dx, dz, off - 0.5)
          if (!clear(px, pz, 0.8)) return
          // Turn it so that the arm faces the road.
          lampAt.push({ x: px, z: pz, r: Math.atan2(-dx * -s, dz * s) })
          glows.push({
            x: px + dz * s * 2.4,
            z: pz - dx * s * 2.4,
            dx: 1,
            dz: 0,
            len: 21,
            wid: 21,
            color: '#ffb266',
            k: 0.15,
          })
        },
        9,
      )
      walk(
        r.pts,
        9.5,
        (x, z, dx, dz) => {
          const [px, pz] = at(x, z, dx, dz, off + 0.2)
          if (clear(px, pz, 1) && !world.nearCrossing(px, pz, 7))
            treeAt.push({ x: px, z: pz, r: random() * 6.28, s: 0.85 + random() * 0.5, lit: r.cls === 'tertiary' })
        },
        4,
      )
      walk(r.pts, 2, (x, z, dx, dz) => {
        const [px, pz] = at(x, z, dx, dz, r.w / 2 + 1.3)
        const d = Math.min(...world.crossings.map((c) => Math.hypot(c.p[0] - px, c.p[1] - pz)))
        if (d < r.w / 2 + 7 && world.road(px, pz).d > 1) postAt.push({ x: px, z: pz })
      })
    }
  }
  for (const a of world.data.areas) {
    if (a.kind !== 'park') continue
    for (let i = 0; i < a.ring.length * 2; i++) {
      const p = a.ring[Math.floor(random() * a.ring.length)]
      const q = a.ring[Math.floor(random() * a.ring.length)]
      const t = random()
      const [x, z] = [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]
      if (clear(x, z, 2)) treeAt.push({ x, z, r: random() * 6, s: 1 + random() * 0.7, lit: false })
    }
  }

  const solid = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 })
  const lamp = merge([
    tube(0.09, 0.06, 7.6, 0, 0, 0, 0x33323a),
    box(2.3, 0.07, 0.07, 1.1, 7.55, 0, 0x33323a),
    box(0.75, 0.1, 0.26, 2.2, 7.5, 0, 0x26252b),
    tube(0.16, 0.13, 0.7, 0, 0, 0, 0x26252b),
  ])
  group.add(instances(lamp, solid, lampAt))
  group.add(
    instances(
      new THREE.BoxGeometry(0.62, 0.04, 0.2).translate(2.2, 7.43, 0),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 3.1, 1.5) }),
      lampAt,
      false,
    ),
  )
  group.add(
    instances(
      merge([
        tube(0.075, 0.075, 0.85, 0, 0, 0, 0x2a2930, 10),
        tube(0.08, 0.08, 0.07, 0, 0.66, 0, 0xd8d2c4, 10),
        paint(new THREE.SphereGeometry(0.075, 8, 4, 0, 6.3, 0, 1.6).translate(0, 0.85, 0), 0xaeb1c0),
      ]),
      solid,
      postAt,
    ),
  )

  const kinds = [tree(11), tree(23), tree(37)]
  const bulbs: number[] = []
  const chunks: THREE.InstancedMesh[] = []
  kinds.forEach((k, i) => {
    const list = treeAt.filter((_, n) => n % 3 === i)
    // Split the street trees by area, and do not draw far areas or ones off screen.
    const cells = Map.groupBy(list, (t) => `${Math.floor(t.x / 90)},${Math.floor(t.z / 90)}`)
    for (const part of cells.values()) {
      const m = instances(k.geo, solid, part)
      m.frustumCulled = true
      m.computeBoundingSphere()
      group.add(m)
      chunks.push(m)
    }
    for (const t of list) {
      if (!t.lit) continue
      const [c, s] = [Math.cos(t.r) * t.s, Math.sin(t.r) * t.s]
      for (let n = 0; n < k.lights.length; n += 3)
        bulbs.push(
          k.lights[n] * c + k.lights[n + 2] * s + t.x,
          k.lights[n + 1] * t.s,
          -k.lights[n] * s + k.lights[n + 2] * c + t.z,
        )
    }
  })
  const bg = new THREE.BufferGeometry()
  bg.setAttribute('position', new THREE.Float32BufferAttribute(bulbs, 3))
  group.add(
    new THREE.Points(
      bg,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        vertexShader: `varying float vA; void main(){ vec4 p=viewMatrix*vec4(position,1.); gl_Position=projectionMatrix*p; float s=46./-p.z; gl_PointSize=clamp(s,1.6,9.); vA=min(1.,s/1.6)*exp(p.z*.006); }`,
        fragmentShader: `varying float vA; void main(){ float d=length(gl_PointCoord-.5)*2.; gl_FragColor=vec4(vec3(3.2,1.75,.7)*smoothstep(1.,.1,d)*vA,1.); }`,
      }),
    ),
  )

  const street = makeStreet(world, glows)
  group.add(street.group)
  const cull = (x: number, z: number, far: number) => {
    for (const m of chunks) m.visible = Math.hypot(m.boundingSphere!.center.x - x, m.boundingSphere!.center.z - z) < far
  }
  return { group, cull, count: { lamps: lampAt.length, trees: treeAt.length, ...street.count } }
}
