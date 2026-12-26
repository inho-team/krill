// Signs: shops named on the map go on the nearest wall, and the rest are filled with invented business names.
import * as THREE from 'three'
import type { House, Wall } from './buildings.js'
import type { Glow, P2 } from './types.js'
import { rng, type World } from './world.js'

/** Without plate, the letters are written directly on the wall. With paint, they do not glow. */
type Sign = {
  x: number
  z: number
  w: Wall
  y: number
  text: string
  h: number
  max: number
  ink: string
  paint: boolean
  plate?: string[]
}

const FILL = [
  '약국',
  '카페',
  '김밥',
  '안경',
  '치과의원',
  '헤어살롱',
  '부동산',
  '편의점',
  '베이커리',
  '칼국수',
  '꽃집',
  '서점',
  '문구',
  '세탁소',
  '국밥',
  '피자',
  '내과의원',
  '필라테스',
  '떡볶이',
  '커피 로스터스',
  '초밥',
  '한의원',
  '와인바',
  '분식',
  'BAKERY',
  'COFFEE',
  '스터디카페',
  '돈까스',
  '정육식당',
  '샐러드',
]
const PLATES = [
  ['#0c7a46', '#fff'],
  ['#f3efe6', '#1f1c1a'],
  ['#b3261e', '#fff'],
  ['#15233f', '#ffe9c2'],
  ['#f2b21b', '#2a1b00'],
  ['#1b1b1d', '#ffd9a0'],
  ['#2458a6', '#fff'],
  ['#5b2a1d', '#ffe6cf'],
  ['#e9f3ee', '#0c6b45'],
  ['#e85d1f', '#fff'],
]

function planSigns(world: World, walls: Wall[], glows: Glow[]) {
  const random = rng(21)
  const jobs: Sign[] = []
  const taken: P2[] = []
  const free = (x: number, z: number, r: number) => !taken.some((t) => Math.hypot(t[0] - x, t[1] - z) < r)
  const shopWalls = walls.filter((w) => w.b.shops && w.len > 5)
  const place = (w: Wall, t: number, text: string, y = 3.95) => {
    const [x, z] = [w.a[0] + w.dx * t, w.a[1] + w.dz * t]
    if (!free(x, z, 5.4)) return false
    taken.push([x, z])
    jobs.push({
      x,
      z,
      w,
      y,
      text,
      h: 0.95,
      max: 5,
      ink: '',
      paint: false,
      plate: PLATES[Math.floor(random() * PLATES.length)],
    })
    return true
  }
  for (const n of world.data.nodes) {
    if (!n.name || !/shop|amenity/.test(n.kind) || n.name.length > 14) continue
    let best: { d: number; w: Wall; t: number } | null = null
    for (const w of shopWalls) {
      const t = Math.max(2.6, Math.min(w.len - 2.6, (n.p[0] - w.a[0]) * w.dx + (n.p[1] - w.a[1]) * w.dz))
      const d = Math.hypot(w.a[0] + w.dx * t - n.p[0], w.a[1] + w.dz * t - n.p[1])
      if (d < 22 && (!best || d < best.d)) best = { d, w, t }
    }
    if (best) place(best.w, best.t, n.name)
  }
  const real = jobs.length
  for (const w of shopWalls) {
    const mid = [w.a[0] + (w.dx * w.len) / 2, w.a[1] + (w.dz * w.len) / 2]
    const near = world.road(mid[0] + w.n[0] * 8, mid[1] + w.n[2] * 8).d < 16
    for (let t = 3; t < w.len - 2.4; t += 5.6)
      if (random() < (near ? 0.85 : 0.3)) place(w, t, FILL[Math.floor(random() * FILL.length)])
    if (near || random() < 0.5)
      for (let t = 5; t < w.len; t += 10)
        glows.push({
          x: w.a[0] + w.dx * t + w.n[0] * 2.2,
          z: w.a[1] + w.dz * t + w.n[2] * 2.2,
          dx: w.dx,
          dz: w.dz,
          len: 13,
          wid: 11,
          color: '#ffc07a',
          k: 0.17,
        })
  }
  jobs.push(...nameSigns(world, walls))
  return { jobs, real }
}

/** Writes the name of a large building at the top, and apartment building numbers on the side wall. */
function nameSigns(world: World, walls: Wall[]): Sign[] {
  const jobs: Sign[] = []
  for (const b of world.data.buildings) {
    if (!b.name || b.h < 25) continue
    const mine = walls.filter((w) => w.b === b && w.len > 7)
    if (!mine.length) continue
    const apt = (b as House).look === 1
    const label = apt ? (b.name.match(/\d{3,4}/)?.[0] ?? '') : b.name
    if (!label || label.length > 14) continue
    const w = mine.sort((p, q) => (apt ? p.len - q.len : q.len - p.len))[0]
    jobs.push({
      x: w.a[0] + (w.dx * w.len) / 2,
      z: w.a[1] + (w.dz * w.len) / 2,
      w,
      y: b.h - (apt ? 6 : 3.2),
      text: label,
      h: apt ? 3 : 2.6,
      max: w.len * 0.85,
      ink: apt ? '#4a4246' : '#fff1dc',
      paint: apt,
    })
  }
  return jobs
}

/** glow is the brightness of the signs. 1 is the default. */
export function makeSigns(world: World, walls: Wall[], glows: Glow[], glow: number) {
  const { jobs, real } = planSigns(world, walls, glows)
  return { group: drawSigns(jobs, glow), real, total: jobs.length }
}

function drawSigns(jobs: Sign[], glow: number): THREE.Group {
  // Collect the letters into several large images and draw them.
  const [W, H, RH] = [2048, 4096, 80]
  const pages: { canvas: HTMLCanvasElement; light: number[]; paint: number[] }[] = []
  let ctx!: CanvasRenderingContext2D
  let [px, py] = [W, H]
  const newPage = () => {
    const c = document.createElement('canvas')
    c.width = W
    c.height = H
    ctx = c.getContext('2d')!
    pages.push({ canvas: c, light: [], paint: [] })
    px = py = 0
  }
  newPage()
  for (const j of jobs) {
    const font = `700 ${RH * 0.62}px "Pretendard","Apple SD Gothic Neo","Noto Sans KR",sans-serif`
    ctx.font = font
    const tw = Math.min(1000, Math.ceil(ctx.measureText(j.text).width + RH * (!j.plate ? 0.2 : 1)))
    if (px + tw > W) {
      px = 0
      py += RH + 2
    }
    if (py + RH > H) newPage()
    ctx.font = font
    if (j.plate) {
      ctx.fillStyle = j.plate[0]
      ctx.fillRect(px, py, tw, RH)
    }
    ctx.fillStyle = j.plate ? j.plate[1] : j.ink
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(j.text, px + tw / 2, py + RH * 0.54, tw - 8)
    let h = j.h
    let w = (h * tw) / RH
    const max = j.max
    if (w > max) {
      h *= max / w
      w = max
    }
    const uv = [px / W, 1 - (py + RH) / H, (px + tw) / W, 1 - py / H]
    const list = pages.at(-1)![j.paint ? 'paint' : 'light']
    const D = !j.plate ? 0.12 : 0.28
    const at = (s: number, y: number, o: number) => [
      j.x + j.w.dx * s + j.w.n[0] * o,
      j.y + y,
      j.z + j.w.dz * s + j.w.n[2] * o,
    ]
    const [l, r, b, t] = [-w / 2, w / 2, -h / 2, h / 2]
    const face = (a: number[], bb: number[], c: number[], d: number[], u: number[][]) => {
      for (const [p, k] of [
        [a, 0],
        [bb, 1],
        [c, 2],
        [a, 0],
        [c, 2],
        [d, 3],
      ] as const)
        list.push(...p, ...u[k])
    }
    face(at(l, b, D), at(r, b, D), at(r, t, D), at(l, t, D), [
      [uv[0], uv[1]],
      [uv[2], uv[1]],
      [uv[2], uv[3]],
      [uv[0], uv[3]],
    ])
    if (j.plate) {
      const e = [uv[0] + 4 / W, uv[1] + 4 / H]
      const flat = [e, e, e, e]
      face(at(l, b, 0), at(l, b, D), at(l, t, D), at(l, t, 0), flat)
      face(at(r, b, D), at(r, b, 0), at(r, t, 0), at(r, t, D), flat)
      face(at(l, b, 0), at(r, b, 0), at(r, b, D), at(l, b, D), flat)
      face(at(l, t, D), at(r, t, D), at(r, t, 0), at(l, t, 0), flat)
    }
    px += tw + 2
  }
  const group = new THREE.Group()
  for (const page of pages) {
    const map = new THREE.CanvasTexture(page.canvas)
    map.colorSpace = THREE.SRGBColorSpace
    map.anisotropy = 8
    for (const kind of ['light', 'paint'] as const) {
      const v = page[kind]
      if (!v.length) continue
      const ib = new THREE.InterleavedBuffer(new Float32Array(v), 5)
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.InterleavedBufferAttribute(ib, 3, 0))
      g.setAttribute('uv', new THREE.InterleavedBufferAttribute(ib, 2, 3))
      const mat = new THREE.MeshBasicMaterial({ map, transparent: true, alphaTest: 0.3, side: THREE.DoubleSide })
      if (kind === 'light') mat.color.setScalar(1.15 * glow)
      group.add(new THREE.Mesh(g, mat))
    }
  }
  return group
}
