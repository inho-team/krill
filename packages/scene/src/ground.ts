// Ground: sidewalks, wet asphalt, lanes, crosswalks, roadside snow. Everything is on the y=0 plane, so it is painted in order without depth.
import * as THREE from 'three'
import { Layer } from './ground-layer.js'
import type { Kind } from './ground-material.js'
import type { Glow, P2, Road } from './types.js'
import { walk, type World } from './world.js'

export const isLink = (r: Road) => /_link|motorway/.test(r.cls)

type Layers = Record<(typeof NAMES)[number], Layer>
const NAMES = ['snow', 'park', 'water', 'service', 'paver', 'bike', 'asphalt', 'paint', 'yellow'] as const

export function makeGround(world: World, glows: Glow[]): THREE.Group {
  const { data } = world
  const group = new THREE.Group()
  const L = Object.fromEntries(NAMES.map((k) => [k, new Layer()])) as Layers
  L.snow.quad(0, 0, 1, 0, 6000, 6000)
  for (const a of data.areas) L[a.kind].poly(a.ring)
  // Paving around buildings
  for (const b of data.buildings) if (b.type !== 'apartments') L.paver.ribbon([...b.ring, b.ring[0]], 11)
  for (const p of data.paths)
    (p.cls === 'service' ? L.service : p.cls === 'cycleway' ? L.bike : L.paver).ribbon(p.pts, p.w)
  for (const r of data.roads) if (!isLink(r)) L.paver.ribbon(r.pts, r.w + 11)
  for (const r of data.roads) {
    L.asphalt.ribbon(r.pts, r.w)
    if (r.pts.length > 1) for (const p of [r.pts[0], r.pts.at(-1)!]) L.asphalt.disc(p, r.w / 2)
  }

  paintLanes(world, L)
  paintCrossings(world, L)
  const order: Record<(typeof NAMES)[number], [Kind, number]> = {
    snow: ['snow', 0],
    park: ['park', 1],
    water: ['water', 2],
    service: ['asphalt', 3],
    paver: ['paver', 4],
    bike: ['bike', 5],
    asphalt: ['asphalt', 6],
    paint: ['paint', 7],
    yellow: ['yellow', 8],
  }
  for (const name of NAMES) if (!L[name].empty) group.add(L[name].mesh(order[name][0], -50 + order[name][1]))

  group.add(makeGlow(glows))
  // At the end, write only the depth of the ground so that nothing below it shows through.
  const depth = new THREE.Mesh(
    new THREE.PlaneGeometry(6000, 6000).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ colorWrite: false, fog: false }),
  )
  depth.renderOrder = -39
  group.add(depth)
  return group
}

function paintLanes(world: World, L: Layers): void {
  const { data } = world
  // Lane lines. Not drawn where another road overlaps (intersections).
  for (const r of data.roads) {
    if (r.w < 6) continue
    const ends = new Set([r.a, r.b])
    const cross = (x: number, z: number, dx: number, dz: number) =>
      world.road(x, z, (s) => {
        if (s.road === r) return true
        const l = Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]) || 1
        const same = Math.abs(((s.b[0] - s.a[0]) * dx + (s.b[1] - s.a[1]) * dz) / l) > 0.93
        return same && (ends.has(s.road.a) || ends.has(s.road.b))
      }).d < 1.5 || world.nearCrossing(x, z, 5)
    const lane = (r.w - 0.6) / r.lanes
    for (let i = 0; i <= r.lanes; i++) {
      const off = -r.w / 2 + 0.3 + lane * i
      const middle = !r.oneway && i === Math.floor(r.lanes / 2)
      const side = i === 0 || i === r.lanes
      const layer = middle || (side && i === r.lanes) ? L.yellow : L.paint
      const step = middle || side ? 2 : 8
      walk(
        r.pts,
        step,
        (x, z, dx, dz) => {
          const px = x - dz * off
          const pz = z + dx * off
          if (cross(px, pz, dx, dz)) return
          if (middle) {
            layer.quad(px - dz * 0.13, pz + dx * 0.13, dx, dz, 2.02, 0.12)
            layer.quad(px + dz * 0.13, pz - dx * 0.13, dx, dz, 2.02, 0.12)
          } else layer.quad(px, pz, dx, dz, side ? 2.02 : 3, 0.14)
        },
        step / 2,
      )
    }
  }
}

function paintCrossings(world: World, L: Layers): void {
  // Crosswalks and stop lines
  const done: P2[] = []
  for (const c of world.crossings) {
    const { d, seg } = world.road(...c.p)
    if (d > 0 || !seg || done.some((p) => Math.hypot(p[0] - c.p[0], p[1] - c.p[1]) < 5)) continue
    done.push(c.p)
    const l = Math.hypot(seg.b[0] - seg.a[0], seg.b[1] - seg.a[1])
    const [dx, dz] = [(seg.b[0] - seg.a[0]) / l, (seg.b[1] - seg.a[1]) / l]
    // Even if the point is on one side of the road, move it to the center line.
    const off = (c.p[0] - seg.a[0]) * -dz + (c.p[1] - seg.a[1]) * dx
    const [cx, cz] = [c.p[0] + dz * off, c.p[1] - dx * off]
    const half = seg.road.w / 2 - 0.5
    for (let s = -half; s <= half; s += 1) L.paint.quad(cx - dz * s, cz + dx * s, dx, dz, 4.2, 0.55)
    for (const e of [1, -1]) {
      const from = seg.road.oneway ? -half : e > 0 ? -half : 0.3
      const to = seg.road.oneway ? half : e > 0 ? -0.3 : half
      if (seg.road.oneway && e > 0) continue
      const m = (from + to) / 2
      L.paint.quad(cx + dx * e * 4.6 - dz * m, cz + dz * e * 4.6 + dx * m, -dz, dx, to - from, 0.5)
    }
  }
}

function makeGlow(glows: Glow[]): THREE.Mesh {
  // Glow of street lamps and shop lights spread on the ground
  const gg = new THREE.BufferGeometry()
  const pos: number[] = []
  const uv: number[] = []
  const col: number[] = []
  for (const g of glows) {
    const c = new THREE.Color(g.color)
    const [hx, hz, sx, sz] = [(g.dx * g.len) / 2, (g.dz * g.len) / 2, (-g.dz * g.wid) / 2, (g.dx * g.wid) / 2]
    const P = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ].map(([a, b]) => [g.x + hx * a + sx * b, 0, g.z + hz * a + sz * b, a, b])
    for (const i of [0, 2, 1, 0, 3, 2]) {
      pos.push(P[i][0], 0, P[i][2])
      uv.push(P[i][3], P[i][4])
      col.push(c.r * g.k, c.g * g.k, c.b * g.k)
    }
  }
  gg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  gg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  gg.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  const glow = new THREE.Mesh(
    gg,
    new THREE.ShaderMaterial({
      vertexColors: true,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
      vertexShader: `varying vec2 vUv; varying vec3 vC; varying float vD; void main(){ vUv=uv; vC=color; vec4 p=viewMatrix*vec4(position,1.); vD=length(p.xyz); gl_Position=projectionMatrix*p; }`,
      fragmentShader: `varying vec2 vUv; varying vec3 vC; varying float vD; void main(){ float a=max(0.,1.-dot(vUv,vUv)); gl_FragColor=vec4(vC*a*a*exp(-vD*.004),0.); }`,
    }),
  )
  glow.renderOrder = -40
  return glow
}

// Snow banks pushed beside the curb
export function makeSnowbanks(world: World): THREE.Mesh {
  const pos: number[] = []
  for (const r of world.data.roads) {
    for (const s of [1, -1]) {
      let prev: number[][] | null = null
      walk(r.pts, 1.2, (x, z, dx, dz, at) => {
        const o = (r.w / 2 + 0.55) * s
        const [px, pz] = [x - dz * o, z + dx * o]
        const n = Math.sin(at * 0.21 + (r.a % 7)) + Math.sin(at * 0.57 + 2) * 0.7 + Math.sin(at * 1.7) * 0.4
        const ok = world.road(px, pz).d > 0.35 && !world.house(px, pz) && !world.nearCrossing(px, pz, 6) && n > -1.25
        const h = 0.13 + 0.09 * (n + 1.2)
        const w = 0.42 + 0.12 * Math.sin(at * 0.9)
        const cut = ok
          ? [
              [-w, 0],
              [-w * 0.45, h * 0.75],
              [w * 0.1, h],
              [w * 0.8, h * 0.45],
              [w * 1.4, 0],
            ].map(([a, y]) => [px - dz * a * s, y, pz + dx * a * s])
          : null
        if (cut && prev)
          for (let i = 0; i < 4; i++) {
            const [a, b, c, d] = [prev[i], prev[i + 1], cut[i + 1], cut[i]]
            for (const t of s > 0 ? [a, b, c, a, c, d] : [a, c, b, a, d, c]) pos.push(...t)
          }
        prev = cut
      })
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.computeVertexNormals()
  const m = new THREE.Mesh(
    g,
    new THREE.MeshStandardMaterial({ color: 0xb9bccb, roughness: 0.95, side: THREE.DoubleSide, envMapIntensity: 0.8 }),
  )
  m.receiveShadow = true
  return m
}
