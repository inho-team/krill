// Roadside things: winter trees with light bulbs, street lamps, bollards, traffic lights, bus stops, people with umbrellas, falling snow.
import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { isLink } from './ground.js'
import { length, rng, walk } from './world.js'

export function paint(g, color) {
  const out = g.index ? g.toNonIndexed() : g
  const c = new THREE.Color(color)
  const n = out.attributes.position.count
  out.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: n * 3 }, (_, i) => [c.r, c.g, c.b][i % 3]), 3))
  for (const k of Object.keys(out.attributes)) if (!/position|normal|color/.test(k)) out.deleteAttribute(k)
  return out
}
export const merge = (list) => mergeGeometries(list)
const box = (w, h, d, x, y, z, c) => paint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), c)
const tube = (r0, r1, h, x, y, z, c, seg = 8) => paint(new THREE.CylinderGeometry(r1, r0, h, seg).translate(x, y + h / 2, z), c)

export function instances(geo, mat, list, shadow = true) {
  const m = new THREE.InstancedMesh(geo, mat, list.length)
  const o = new THREE.Object3D()
  list.forEach((p, i) => {
    o.position.set(p.x, p.y ?? 0, p.z)
    o.rotation.set(0, p.r ?? 0, 0)
    o.scale.setScalar(p.s ?? 1)
    o.updateMatrix()
    m.setMatrixAt(i, o.matrix)
  })
  m.castShadow = shadow
  m.receiveShadow = shadow
  m.frustumCulled = false
  return m
}

function tree(seed) {
  const random = rng(seed)
  const parts = []
  const lights = []
  const grow = (p, d, len, r, depth) => {
    const q = p.clone().addScaledVector(d, len)
    const g = new THREE.CylinderGeometry(r * 0.68, r, len, depth > 2 ? 6 : 3, 1, true).translate(0, len / 2, 0)
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d)).translate(p.x, p.y, p.z)
    parts.push(paint(g, depth > 2 ? 0x3a302c : 0x4a4146))
    if (depth >= 2) for (let i = 0; i < (depth === 4 ? 46 : 12); i++) {
      const a = i * 1.1
      const c = p.clone().lerp(q, i / (depth === 4 ? 46 : 12))
      lights.push(c.x + Math.cos(a) * r * 1.15, c.y, c.z + Math.sin(a) * r * 1.15)
    }
    if (!depth) return
    const n = depth === 4 ? 5 : 3
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 6.28 + random() * 1.4
      const e = new THREE.Vector3(Math.cos(a), 0, Math.sin(a)).multiplyScalar(0.55 + random() * 0.3).addScaledVector(d, 0.8).add(new THREE.Vector3(0, 0.22, 0)).normalize()
      grow(p.clone().lerp(q, i === 0 ? 1 : 0.72 + random() * 0.28), e, len * (0.56 + random() * 0.18), r * 0.6, depth - 1)
    }
  }
  grow(new THREE.Vector3(), new THREE.Vector3(0, 1, 0), 2.7, 0.13, 4)
  return { geo: merge(parts), lights }
}

export function makeProps(world, glows) {
  const random = rng(3)
  const group = new THREE.Group()
  const lampAt = []
  const treeAt = []
  const postAt = []
  const clear = (x, z, m) => world.road(x, z).d > m && !world.blocked(x, z, 1.4)

  for (const r of world.data.roads) {
    if (isLink(r)) continue
    for (const s of [1, -1]) {
      const off = r.w / 2 + 1.7
      const at = (x, z, dx, dz, o) => [x - dz * o * s, z + dx * o * s]
      walk(r.pts, 28, (x, z, dx, dz) => {
        const [px, pz] = at(x, z, dx, dz, off - 0.5)
        if (!clear(px, pz, 0.8)) return
        // Turn it so that the arm faces the road.
        lampAt.push({ x: px, z: pz, r: Math.atan2(-dx * -s, dz * s) })
        glows.push({ x: px + dz * s * 2.4, z: pz - dx * s * 2.4, dx: 1, dz: 0, len: 21, wid: 21, color: '#ffb266', k: 0.15 })
      }, 9)
      walk(r.pts, 9.5, (x, z, dx, dz) => {
        const [px, pz] = at(x, z, dx, dz, off + 0.2)
        if (clear(px, pz, 1) && !world.nearCrossing(px, pz, 7)) treeAt.push({ x: px, z: pz, r: random() * 6.28, s: 0.85 + random() * 0.5, lit: r.cls === 'tertiary' })
      }, 4)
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
  const lamp = merge([tube(0.09, 0.06, 7.6, 0, 0, 0, 0x33323a), box(2.3, 0.07, 0.07, 1.1, 7.55, 0, 0x33323a), box(0.75, 0.1, 0.26, 2.2, 7.5, 0, 0x26252b), tube(0.16, 0.13, 0.7, 0, 0, 0, 0x26252b)])
  group.add(instances(lamp, solid, lampAt))
  group.add(instances(new THREE.BoxGeometry(0.62, 0.04, 0.2).translate(2.2, 7.43, 0), new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 3.1, 1.5) }), lampAt, false))
  group.add(instances(merge([tube(0.075, 0.075, 0.85, 0, 0, 0, 0x2a2930, 10), tube(0.08, 0.08, 0.07, 0, 0.66, 0, 0xd8d2c4, 10), paint(new THREE.SphereGeometry(0.075, 8, 4, 0, 6.3, 0, 1.6).translate(0, 0.85, 0), 0xaeb1c0)]), solid, postAt))

  const kinds = [tree(11), tree(23), tree(37)]
  const bulbs = []
  const chunks = []
  kinds.forEach((k, i) => {
    const list = treeAt.filter((_, n) => n % 3 === i)
    // Trees are split by area so that far areas and those off screen are not drawn.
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
      for (let n = 0; n < k.lights.length; n += 3) bulbs.push(k.lights[n] * c + k.lights[n + 2] * s + t.x, k.lights[n + 1] * t.s, -k.lights[n] * s + k.lights[n + 2] * c + t.z)
    }
  })
  const bg = new THREE.BufferGeometry()
  bg.setAttribute('position', new THREE.Float32BufferAttribute(bulbs, 3))
  group.add(new THREE.Points(bg, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `varying float vA; void main(){ vec4 p=viewMatrix*vec4(position,1.); gl_Position=projectionMatrix*p; float s=46./-p.z; gl_PointSize=clamp(s,1.6,9.); vA=min(1.,s/1.6)*exp(p.z*.006); }`,
    fragmentShader: `varying float vA; void main(){ float d=length(gl_PointCoord-.5)*2.; gl_FragColor=vec4(vec3(3.2,1.75,.7)*smoothstep(1.,.1,d)*vA,1.); }`,
  })))

  // Traffic lights: the Korean horizontal type, with an arm reaching over the roadway from a pole on the right side
  const [sigPole, sigR, sigG] = [[], [], []]
  for (const n of world.data.nodes.filter((v) => v.kind === 'traffic_signals')) {
    const { seg } = world.road(...n.p)
    if (!seg) continue
    const l = Math.hypot(seg.b[0] - seg.a[0], seg.b[1] - seg.a[1])
    const [dx, dz] = [(seg.b[0] - seg.a[0]) / l, (seg.b[1] - seg.a[1]) / l]
    for (const s of seg.road.oneway ? [1] : [1, -1]) {
      let o = seg.road.w / 2 + 1.1
      let [x, z] = [n.p[0] - dz * o * s, n.p[1] + dx * o * s]
      for (let i = 0; i < 14 && world.road(x, z).d < 0.7; i++) { x += dx * s * 1.5 - dz * s * 0.5; z += dz * s * 1.5 + dx * s * 0.5 }
      if (world.road(x, z).d < 0.4 || sigPole.some((p) => Math.hypot(p.x - x, p.z - z) < 7)) continue
      const p = { x, z, r: Math.atan2(-dz * s, dx * s) }
      sigPole.push(p)
      ;(Math.abs(dx) > 0.7 ? sigG : sigR).push(p)
    }
  }
  // The model is as seen by a car going +x. The arm points left (-z) and the lamps face -x.
  group.add(instances(merge([tube(0.13, 0.1, 6.4, 0, 0, 0, 0x4a4a52), box(0.12, 0.12, 7, 0, 6.1, -3.5, 0x4a4a52), box(0.3, 0.46, 1.72, -0.1, 5.75, -5.6, 0x17171b), box(0.28, 0.9, 0.4, -0.1, 2.9, 0, 0x17171b)]), solid, sigPole))
  const eye = (z, r = 0.16) => new THREE.CircleGeometry(r, 16).rotateY(-Math.PI / 2).translate(-0.27, 5.75, z)
  group.add(instances(eye(-6.2), new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 0.35, 0.2) }), sigR, false))
  group.add(instances(eye(-5.0), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.2, 5, 2.4) }), sigG, false))

  // Bus stop
  const stops = []
  for (const n of world.data.nodes.filter((v) => v.kind === 'bus_stop')) {
    const { seg } = world.road(...n.p)
    if (!seg || isLink(seg.road)) continue
    const l = Math.hypot(seg.b[0] - seg.a[0], seg.b[1] - seg.a[1])
    const [dx, dz] = [(seg.b[0] - seg.a[0]) / l, (seg.b[1] - seg.a[1]) / l]
    const side = Math.sign((n.p[0] - seg.a[0]) * -dz + (n.p[1] - seg.a[1]) * dx) || 1
    const c = (n.p[0] - seg.a[0]) * dx + (n.p[1] - seg.a[1]) * dz
    const o = (seg.road.w / 2 + 2.6) * side
    const [x, z] = [seg.a[0] + dx * c - dz * o, seg.a[1] + dz * c + dx * o]
    if (world.road(x, z).d < 1.6 || world.blocked(x, z, 2) || stops.some((p) => Math.hypot(p.x - x, p.z - z) < 14)) continue
    stops.push({ x, z, r: Math.atan2(-dz * side, dx * side) })
    glows.push({ x, z, dx, dz, len: 12, wid: 8, color: '#ffe2b8', k: 0.4 })
  }
  const metal = 0x3b3b43
  group.add(instances(merge([box(5, 0.12, 1.7, 0, 2.6, 0, metal), box(5, 0.05, 1.6, 0, 2.69, 0, 0xaeb2c2), ...[-2.4, 0, 2.4].map((x) => box(0.08, 2.6, 0.08, x, 1.3, 0.7, metal)), box(2.6, 0.08, 0.4, -0.6, 0.48, 0.4, 0x6b4a34), box(0.16, 2, 1.3, 2.4, 1.3, 0, metal)]), solid, stops))
  group.add(instances(merge([box(0.2, 1.7, 1.08, 2.4, 1.35, 0, 0xffffff), box(4.6, 0.03, 0.12, 0, 2.52, 0, 0xffffff)]), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.9, 1.35, 0.8) }), stops, false))
  group.add(instances(paint(new THREE.PlaneGeometry(4.8, 1.9).translate(0, 1.45, 0.72), 0xffffff), new THREE.MeshStandardMaterial({ color: 0x8fa0b0, transparent: true, opacity: 0.22, roughness: 0.05, metalness: 0.4, side: THREE.DoubleSide }), stops, false))

  const cull = (x, z, far) => {
    for (const m of chunks) m.visible = Math.hypot(m.boundingSphere.center.x - x, m.boundingSphere.center.z - z) < far
  }
  return { group, cull, count: { lamps: lampAt.length, trees: treeAt.length, signals: sigPole.length, stops: stops.length } }
}

export function makePeople(world, n) {
  const random = rng(99)
  const routes = []
  for (const p of world.data.paths) if (/footway|pedestrian/.test(p.cls) && length(p.pts) > 25 && Math.hypot(...p.pts[0]) < 560) routes.push({ pts: p.pts, off: 0 })
  for (const r of world.data.roads) {
    if (isLink(r) || length(r.pts) < 40) continue
    // Place more people on the starting street.
    const more = r.name === '대왕판교로606번길' ? 3 : 1
    for (let i = 0; i < more; i++) for (const s of [1, -1]) routes.push({ pts: r.pts, off: s * (r.w / 2 + 3.2) })
  }
  const people = Array.from({ length: n }, () => {
    const route = routes[Math.floor(random() * routes.length)]
    const total = length(route.pts)
    return { ...route, off: route.off + (random() - 0.5) * 1.7, total, at: random() * total, dir: random() < 0.5 ? 1 : -1, speed: 0.9 + random() * 0.6, size: 0.93 + random() * 0.14, umbrella: random() < 0.72, phase: random() * 6 }
  })
  const coat = new THREE.LatheGeometry([[0.0, 1.5], [0.13, 1.49], [0.21, 1.4], [0.23, 1.15], [0.22, 0.95], [0.29, 0.52], [0.0, 0.55]].map((p) => new THREE.Vector2(...p)).reverse(), 12)
  const arm = (z, a) => new THREE.CapsuleGeometry(0.055, 0.46, 3, 6).rotateX(a).translate(0.03, 1.07, z)
  const body = merge([paint(coat, 0xffffff), paint(arm(0.25, -0.16), 0xe8e8e8), paint(arm(-0.25, 0.16), 0xe8e8e8), paint(new THREE.TorusGeometry(0.1, 0.055, 6, 10).rotateX(Math.PI / 2).translate(0, 1.5, 0), 0xb09090)])
  const head = merge([paint(new THREE.SphereGeometry(0.115, 12, 10).scale(0.95, 1.18, 0.9).translate(0.015, 1.66, 0), 0xb98a70), paint(new THREE.SphereGeometry(0.13, 12, 10).scale(0.98, 1.12, 0.98).translate(-0.025, 1.685, 0), 0x1b1516)])
  const leg = merge([paint(new THREE.CylinderGeometry(0.075, 0.055, 0.78, 7).translate(0, -0.39, 0), 0x1d1c24), paint(new THREE.BoxGeometry(0.25, 0.09, 0.1).translate(0.05, -0.77, 0), 0x121116)])
  const ribs = new THREE.SphereGeometry(0.62, 8, 4, 0, Math.PI * 2, 0, 1.05).translate(0, -0.36, 0)
  const umb = merge([paint(ribs.toNonIndexed(), 0xffffff), paint(new THREE.CylinderGeometry(0.012, 0.012, 1, 5).translate(0, -0.3, 0), 0x777777)])
  umb.computeVertexNormals()
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide })
  const make = (g) => {
    const m = new THREE.InstancedMesh(g, mat, n)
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
  const update = (t, dt) => {
    people.forEach((p, i) => {
      p.at += p.speed * p.dir * dt
      if (p.at > p.total - 0.1 || p.at < 0.1) { p.dir *= -1; p.at = Math.max(0.1, Math.min(p.total - 0.1, p.at)) }
      walk(p.pts, 1e9, (x, z, dx, dz) => { spot[0] = x - dz * p.off; spot[1] = z + dx * p.off; spot[2] = dx * p.dir; spot[3] = dz * p.dir }, p.at)
      // If someone walking beside a road enters a building or an intersection roadway, hide them for that stretch.
      if ((p.tick = (p.tick ?? i) + 1) % 20 === 0 || p.hide === undefined) p.hide = !!world.house(spot[0], spot[1])
      const step = Math.sin(t * p.speed * 5.2 + p.phase)
      base.position.set(spot[0], Math.abs(step) * 0.025, spot[1])
      base.rotation.set(0, Math.atan2(-spot[3], spot[2]), 0)
      base.scale.setScalar(p.hide ? 0 : p.size)
      base.updateMatrix()
      mBody.setMatrixAt(i, base.matrix)
      mHead.setMatrixAt(i, base.matrix)
      for (const [mesh, s] of [[mL, 1], [mR, -1]]) {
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

export function makeSnow(n) {
  const random = rng(5)
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(Array.from({ length: n * 3 }, () => random()), 3))
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { uTime: { value: 0 }, uPx: { value: 1 } },
    vertexShader: `uniform float uTime,uPx; varying float vA;
      void main(){ vec3 B=vec3(46.,24.,46.); float k=fract(position.x*91.7);
        vec3 p=position*B; p.y-=uTime*(1.1+k*.9); p.x+=sin(uTime*.7+k*40.)*.6+uTime*.5; p.z+=cos(uTime*.6+k*30.)*.6;
        p=mod(p-cameraPosition+B*.5,B)-B*.5+cameraPosition; vec4 v=viewMatrix*vec4(p,1.);
        gl_Position=projectionMatrix*v; gl_PointSize=min(uPx*(.018+.022*k)/max(-v.z,.4),uPx*.018); vA=smoothstep(23.,12.,-v.z)*smoothstep(.5,2.5,-v.z)*step(0.,p.y); }`,
    fragmentShader: `varying float vA; void main(){ float d=length(gl_PointCoord-.5)*2.; gl_FragColor=vec4(vec3(1.05,.92,.9),smoothstep(1.,.2,d)*vA*.72); }`,
  })
  const p = new THREE.Points(g, mat)
  p.frustumCulled = false
  p.renderOrder = 10
  return p
}
