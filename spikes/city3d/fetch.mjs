// OpenStreetMap에서 한 동네를 받아 3D 화면이 쓰는 작은 JSON으로 바꾼다.
// 사용: node fetch.mjs [위도] [경도] [반경 m] [이름]
import { writeFileSync } from 'node:fs'

const [lat0 = 37.3948, lon0 = 127.1112, radius = 650] = process.argv.slice(2, 5).map(Number)
const name = process.argv[5] ?? 'pangyo'
if (!/^[a-z0-9-]+$/.test(name)) throw new Error(`이름은 영문 소문자·숫자·-만 쓴다: ${name}`)
const a = (r) => `(around:${r},${lat0},${lon0})`
const query = `[out:json][timeout:90];(
way["building"]${a(radius)};relation["building"]${a(radius)};
way["highway"]${a(radius + 100)};way["natural"="water"]${a(radius + 100)};
way["leisure"="park"]${a(radius + 100)};way["landuse"="grass"]${a(radius + 100)};
node["highway"~"traffic_signals|crossing|bus_stop"]${a(radius + 50)};
node["shop"]${a(radius)};node["amenity"]${a(radius)};
);out geom;`

const res = await fetch('https://overpass-api.de/api/interpreter', {
  method: 'POST',
  headers: { 'User-Agent': 'city3d-spike/0.1' },
  body: new URLSearchParams({ data: query }),
})
if (!res.ok) throw new Error(`Overpass 응답 ${res.status}: ${(await res.text()).slice(0, 300)}`)
const osm = await res.json()

// 화면 좌표: x는 동쪽, z는 남쪽(+), 단위 m.
const K = (Math.PI / 180) * 6378137
const cos = Math.cos((lat0 * Math.PI) / 180)
const r2 = (v) => Math.round(v * 100) / 100
const xz = (p) => [r2((p.lon - lon0) * K * cos), r2(-(p.lat - lat0) * K)]
const num = (v) => {
  const n = Number.parseFloat(v)
  return Number.isFinite(n) ? n : undefined
}

// 여러 조각으로 나뉜 외곽선을 닫힌 고리로 잇는다.
function rings(parts) {
  const left = parts.map((p) => p.map(xz))
  const same = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.05
  const out = []
  while (left.length) {
    const ring = left.shift()
    while (!same(ring[0], ring.at(-1))) {
      const i = left.findIndex((s) => same(s[0], ring.at(-1)) || same(s.at(-1), ring.at(-1)))
      if (i < 0) break
      const [s] = left.splice(i, 1)
      if (!same(s[0], ring.at(-1))) s.reverse()
      ring.push(...s.slice(1))
    }
    if (ring.length > 3 && same(ring[0], ring.at(-1))) out.push(ring.slice(0, -1))
  }
  return out
}

const LANES = { motorway: 4, trunk: 4, primary: 4, secondary: 3, tertiary: 2, motorway_link: 1, trunk_link: 1, primary_link: 1 }
const DRIVE = /^(motorway|trunk|primary|secondary|tertiary|unclassified|residential)(_link)?$/
const out = { name, lat: lat0, lon: lon0, radius, fetched: new Date().toISOString().slice(0, 10), buildings: [], roads: [], paths: [], areas: [], nodes: [] }
let measured = 0

// 도로는 서로 만나는 점에서 잘라 차가 다음 길을 고를 수 있게 한다.
const uses = new Map()
const drives = osm.elements.filter((e) => e.type === 'way' && DRIVE.test(e.tags?.highway ?? '') && e.tags.tunnel !== 'yes')
for (const w of drives) for (const n of w.nodes) uses.set(n, (uses.get(n) ?? 0) + 1)

for (const e of osm.elements) {
  const t = e.tags ?? {}
  if (e.type === 'node') {
    const kind = t.highway ?? (t.shop ? 'shop' : 'amenity')
    out.nodes.push({ kind, p: xz(e), ...(t.name && { name: t.name }), sub: t.shop ?? t.amenity })
  } else if (t.building) {
    const outer = e.type === 'way' ? [e.geometry] : e.members.filter((m) => m.role !== 'inner' && m.geometry).map((m) => m.geometry)
    const inner = e.type === 'way' ? [] : e.members.filter((m) => m.role === 'inner' && m.geometry).map((m) => m.geometry)
    const h = num(t.height) ?? (num(t['building:levels']) ? num(t['building:levels']) * 3.2 : undefined)
    const holes = rings(inner)
    rings(outer).forEach((ring, i) => {
      if (h) measured++
      out.buildings.push({ type: t.building, ring, holes: i ? [] : holes, h: h ?? 9, guessed: !h, ...(t.name && { name: t.name }) })
    })
  } else if (drives.includes(e)) {
    const cls = t.highway
    const base = cls.replace('_link', '')
    const oneway = t.oneway === 'yes' || base === 'motorway'
    const lanes = num(t.lanes) ?? LANES[cls] ?? 2
    let from = 0
    e.nodes.forEach((n, i) => {
      if (i === 0 || (i < e.nodes.length - 1 && uses.get(n) < 2)) return
      const pts = e.geometry.slice(from, i + 1).map(xz)
      out.roads.push({ cls, lanes, oneway, w: Math.max(5.5, lanes * 3.2 + 0.6), a: e.nodes[from], b: n, pts, ...(t.name && { name: t.name }) })
      from = i
    })
  } else if (t.highway && t.tunnel !== 'yes' && !t.indoor && t.highway !== 'steps') {
    if (/^(footway|pedestrian|cycleway|path|service)$/.test(t.highway) && t.area !== 'yes') {
      out.paths.push({ cls: t.highway, w: { service: 5, pedestrian: 6, cycleway: 2.6 }[t.highway] ?? 2.4, cross: t.footway === 'crossing', pts: e.geometry.map(xz) })
    }
  } else if (e.type === 'way' && !t.highway) {
    const ring = rings([e.geometry])[0]
    if (ring) out.areas.push({ kind: t.natural === 'water' ? 'water' : 'park', ring })
  }
}

writeFileSync(new URL(`./data/${name}.json`, import.meta.url), JSON.stringify(out))
console.log(`건물 ${out.buildings.length}동(높이 자료 있음 ${measured}), 도로 ${out.roads.length}구간, 길 ${out.paths.length}, 점 ${out.nodes.length}`)
