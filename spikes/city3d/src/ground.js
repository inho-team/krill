// Ground: sidewalks, wet asphalt, lane lines, crosswalks, roadside snow. All are y=0 planes, so they are painted over in order without using depth.
import * as THREE from 'three'
import { NOISE } from './sky.js'
import { walk } from './world.js'

export const mirror = { tMirror: { value: null }, uMirrorM: { value: new THREE.Matrix4() }, uWet: { value: 1 } }

const LOOK = {
  snow: { color: 0x9a9cae, wet: 0.05 },
  park: { color: 0x8f93a6, wet: 0.05 },
  water: { color: 0x2a2c3c, wet: 0.9 },
  paver: { color: 0x6d6468, wet: 0.45 },
  bike: { color: 0x6a4340, wet: 0.5 },
  asphalt: { color: 0x34323b, wet: 1 },
  paint: { color: 0xc9c6c8, wet: 0.65 },
  yellow: { color: 0xc98a1c, wet: 0.65 },
}

function material(kind) {
  const look = LOOK[kind]
  const mat = new THREE.MeshStandardMaterial({ color: look.color, roughness: 0.92, metalness: 0, envMapIntensity: 0.55, depthTest: false, depthWrite: false })
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, mirror)
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aEdge; varying float vEdge; varying vec3 vW;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvEdge=aEdge; vW=position;')
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${NOISE}
        varying float vEdge; varying vec3 vW; uniform sampler2D tMirror; uniform mat4 uMirrorM; uniform float uWet; float gSnow; float gPud;`)
      .replace('#include <color_fragment>', `
        vec2 q=vW.xz; float far=smoothstep(30.,160.,length(vW-cameraPosition));
        float big=fbm(q*.09), fine=mix(fbm(q*1.7),.48,far);
        gPud=smoothstep(.50,.66,big*.8+fine*.25); gSnow=0.;
        diffuseColor.rgb*=.72+.56*fine;
        ${kind === 'asphalt' ? `
          float grain=mix(h21(floor(q*55.)),.5,smoothstep(4.,22.,length(vW-cameraPosition))); diffuseColor.rgb*=.8+.4*grain;
          gSnow=smoothstep(.78,1.,vEdge+(fine-.5)*.5)*.85; gSnow=max(gSnow,smoothstep(.62,.74,fbm(q*.33+9.)*.7+fine*.3)*.35);` : ''}
        ${kind === 'paver' || kind === 'bike' ? `
          vec2 br=q/vec2(.4,.2); br.x+=.5*mod(floor(br.y),2.); vec2 bf=abs(fract(br)-.5);
          float px=length(fwidth(br)); float joint=smoothstep(.5-.04-px,.5,max(bf.x,bf.y));
          diffuseColor.rgb*=mix(1.-.45*joint,.85,smoothstep(.3,1.,px)); diffuseColor.rgb*=mix(.85+.3*h21(floor(br)),1.,smoothstep(.3,1.,px));
          gSnow=smoothstep(.50,.63,big*.55+fine*.5+vEdge*.05);` : ''}
        ${kind === 'paint' || kind === 'yellow' ? `if(fbm(q*3.1)*.6+fbm(q*.7+3.)*.55<.40) discard; gSnow=0.;` : ''}
        ${kind === 'snow' || kind === 'park' ? `diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.13,.115,.10),smoothstep(.60,.72,fine*.7+big*.38)*${kind === 'park' ? '.75' : '.35'});` : ''}
        ${kind === 'water' ? `gSnow=smoothstep(.5,.62,big)*.8;` : ''}
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.60,.62,.72),gSnow);`)
      .replace('#include <opaque_fragment>', `
        { vec3 V=normalize(cameraPosition-vW); float dist=length(cameraPosition-vW);
          vec2 wob=(vec2(vnoise(vW.xz*5.),vnoise(vW.zx*5.+11.))-.5);
          vec4 mp=uMirrorM*vec4(vW,1.); vec2 uv=mp.xy/mp.w;
          float rough=mix(.10,.014,gPud); vec3 r=vec3(0.); float ws=0.; float j=h21(gl_FragCoord.xy*.71);
          uv+=wob*vec2(.03,.02)*(1.-gPud*.7)/(1.+dist*.05);
          for(int i=0;i<7;i++){ float t=(float(i)+j)/7.-.5; float w=1.-abs(t)*1.4; vec2 o=vec2((h21(gl_FragCoord.xy+float(i))-.5)*rough*.22,t*rough*2.2);
            r+=min(texture2D(tMirror,clamp(uv+o,.002,.998)).rgb,vec3(6.))*w; ws+=w; }
          r/=ws; float fr=.035+.965*pow(1.-max(V.y,0.),5.);
          float k=uWet*${look.wet.toFixed(2)}*mix(.30,1.,gPud)*(1.-gSnow*.92)*clamp(fr*1.35+.04,0.,.8);
          outgoingLight=mix(outgoingLight,r,k); }
        #include <opaque_fragment>`)
  }
  mat.customProgramCacheKey = () => `ground-${kind}`
  return mat
}

class Layer {
  constructor() {
    this.pos = []
    this.edge = []
  }
  tri(a, b, c, ea = 0, eb = 0, ec = 0) {
    // Fix the direction so that the front face is seen from above.
    const up = (b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1])
    if (up < 0) [b, c, eb, ec] = [c, b, ec, eb]
    this.pos.push(a[0], 0, a[1], b[0], 0, b[1], c[0], 0, c[1])
    this.edge.push(ea, eb, ec)
  }
  quad(x, z, dx, dz, len, wid) {
    const [hx, hz, sx, sz] = [(dx * len) / 2, (dz * len) / 2, (-dz * wid) / 2, (dx * wid) / 2]
    const p = [[x - hx - sx, z - hz - sz], [x + hx - sx, z + hz - sz], [x + hx + sx, z + hz + sz], [x - hx + sx, z - hz + sz]]
    this.tri(p[0], p[1], p[2])
    this.tri(p[0], p[2], p[3])
  }
  ribbon(pts, w) {
    for (let i = 1; i < pts.length; i++) {
      const [a, b] = [pts[i - 1], pts[i]]
      const l = Math.hypot(b[0] - a[0], b[1] - a[1])
      if (l < 0.01) continue
      const nx = (-(b[1] - a[1]) / l) * (w / 2)
      const nz = ((b[0] - a[0]) / l) * (w / 2)
      for (const s of [1, -1]) {
        const a1 = [a[0] + nx * s, a[1] + nz * s]
        const b1 = [b[0] + nx * s, b[1] + nz * s]
        this.tri(a, b, b1, 0, 0, 1)
        this.tri(a, b1, a1, 0, 1, 1)
      }
    }
    for (const p of pts.length > 2 ? pts.slice(1, -1) : []) this.disc(p, w / 2)
  }
  disc(p, r) {
    for (let i = 0; i < 16; i++) {
      const [t, u] = [(i / 16) * Math.PI * 2, ((i + 1) / 16) * Math.PI * 2]
      this.tri(p, [p[0] + Math.cos(t) * r, p[1] + Math.sin(t) * r], [p[0] + Math.cos(u) * r, p[1] + Math.sin(u) * r])
    }
  }
  poly(ring) {
    const v = ring.map((p) => new THREE.Vector2(p[0], p[1]))
    for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(v, [])) this.tri(ring[a], ring[b], ring[c])
  }
  mesh(kind, order) {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3))
    g.setAttribute('aEdge', new THREE.Float32BufferAttribute(this.edge, 1))
    const m = new THREE.Mesh(g, material(kind))
    m.renderOrder = order
    m.receiveShadow = true
    return m
  }
}

export const isLink = (r) => /_link|motorway/.test(r.cls)

export function makeGround(world, glows) {
  const { data } = world
  const group = new THREE.Group()
  const L = Object.fromEntries(['snow', 'park', 'water', 'service', 'paver', 'bike', 'asphalt', 'paint', 'yellow'].map((k) => [k, new Layer()]))
  L.snow.quad(0, 0, 1, 0, 6000, 6000)
  for (const a of data.areas) L[a.kind].poly(a.ring)
  // Paving around buildings
  for (const b of data.buildings) if (b.type !== 'apartments') L.paver.ribbon([...b.ring, b.ring[0]], 11)
  for (const p of data.paths) (p.cls === 'service' ? L.service : p.cls === 'cycleway' ? L.bike : L.paver).ribbon(p.pts, p.w)
  for (const r of data.roads) if (!isLink(r)) L.paver.ribbon(r.pts, r.w + 11)
  for (const r of data.roads) {
    L.asphalt.ribbon(r.pts, r.w)
    if (r.pts.length > 1) for (const p of [r.pts[0], r.pts.at(-1)]) L.asphalt.disc(p, r.w / 2)
  }

  // Lane lines. Not drawn where another road overlaps (intersections).
  for (const r of data.roads) {
    if (r.w < 6) continue
    const ends = new Set([r.a, r.b])
    const cross = (x, z, dx, dz) =>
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
      walk(r.pts, step, (x, z, dx, dz) => {
        const px = x - dz * off
        const pz = z + dx * off
        if (cross(px, pz, dx, dz)) return
        if (middle) {
          layer.quad(px - dz * 0.13, pz + dx * 0.13, dx, dz, 2.02, 0.12)
          layer.quad(px + dz * 0.13, pz - dx * 0.13, dx, dz, 2.02, 0.12)
        } else layer.quad(px, pz, dx, dz, side ? 2.02 : 3, 0.14)
      }, step / 2)
    }
  }
  // Crosswalks and stop lines
  const done = []
  for (const c of world.crossings) {
    const { d, seg } = world.road(...c.p)
    if (d > 0 || !seg || done.some((p) => Math.hypot(p[0] - c.p[0], p[1] - c.p[1]) < 5)) continue
    done.push(c.p)
    const l = Math.hypot(seg.b[0] - seg.a[0], seg.b[1] - seg.a[1])
    const [dx, dz] = [(seg.b[0] - seg.a[0]) / l, (seg.b[1] - seg.a[1]) / l]
    // Move the point to the road's center line even if it is on one side of the road.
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

  const order = { snow: ['snow', 0], park: ['park', 1], water: ['water', 2], service: ['asphalt', 3], paver: ['paver', 4], bike: ['bike', 5], asphalt: ['asphalt', 6], paint: ['paint', 7], yellow: ['yellow', 8] }
  for (const [name, [kind, i]] of Object.entries(order)) if (L[name].pos.length) group.add(L[name].mesh(kind, -50 + i))

  // Marks of street lamps and shop lights spread on the ground
  const gg = new THREE.BufferGeometry()
  const [pos, uv, col] = [[], [], []]
  for (const g of glows) {
    const c = new THREE.Color(g.color)
    const [hx, hz, sx, sz] = [g.dx * g.len / 2, g.dz * g.len / 2, -g.dz * g.wid / 2, g.dx * g.wid / 2]
    const P = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [g.x + hx * a + sx * b, 0, g.z + hz * a + sz * b, a, b])
    for (const i of [0, 2, 1, 0, 3, 2]) {
      pos.push(P[i][0], 0, P[i][2])
      uv.push(P[i][3], P[i][4])
      col.push(c.r * g.k, c.g * g.k, c.b * g.k)
    }
  }
  gg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  gg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  gg.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  const glow = new THREE.Mesh(gg, new THREE.ShaderMaterial({
    vertexColors: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
    vertexShader: `varying vec2 vUv; varying vec3 vC; varying float vD; void main(){ vUv=uv; vC=color; vec4 p=viewMatrix*vec4(position,1.); vD=length(p.xyz); gl_Position=projectionMatrix*p; }`,
    fragmentShader: `varying vec2 vUv; varying vec3 vC; varying float vD; void main(){ float a=max(0.,1.-dot(vUv,vUv)); gl_FragColor=vec4(vC*a*a*exp(-vD*.004),0.); }`,
  }))
  glow.renderOrder = -40
  group.add(glow)

  // At the end, write only the ground's depth so that nothing below the ground shows through.
  const depth = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ colorWrite: false, fog: false }))
  depth.renderOrder = -39
  group.add(depth)
  return group
}

// Snow banks pushed beside the curb
export function makeSnowbanks(world) {
  const pos = []
  for (const r of world.data.roads) {
    for (const s of [1, -1]) {
      let prev = null
      walk(r.pts, 1.2, (x, z, dx, dz, at) => {
        const o = (r.w / 2 + 0.55) * s
        const [px, pz] = [x - dz * o, z + dx * o]
        const n = Math.sin(at * 0.21 + r.a % 7) + Math.sin(at * 0.57 + 2) * 0.7 + Math.sin(at * 1.7) * 0.4
        const ok = world.road(px, pz).d > 0.35 && !world.house(px, pz) && !world.nearCrossing(px, pz, 6) && n > -1.25
        const h = 0.13 + 0.09 * (n + 1.2)
        const w = 0.42 + 0.12 * Math.sin(at * 0.9)
        const cut = ok ? [[-w, 0], [-w * 0.45, h * 0.75], [w * 0.1, h], [w * 0.8, h * 0.45], [w * 1.4, 0]].map(([a, y]) => [px - dz * a * s, y, pz + dx * a * s]) : null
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
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0xb9bccb, roughness: 0.95, side: THREE.DoubleSide, envMapIntensity: 0.8 }))
  m.receiveShadow = true
  return m
}
