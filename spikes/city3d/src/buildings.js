// Buildings: map outlines raised to their height, with windows, lights and shop glass drawn by a shader.
import * as THREE from 'three'
import { NOISE } from './sky.js'
import { rng } from './world.js'

// 0 glass curtain wall, 1 apartment, 2 stone or panel shops, 9 roof
const CELL_W = { 0: 1.5, 1: 4.2, 2: 3.2 }

const area = (r) => r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p[0] * -q[1] - q[0] * -p[1] }, 0) / 2

export function makeBuildings(world) {
  const random = rng(7)
  const A = { pos: [], nor: [], uv: [], info: [], wall: [] }
  const walls = []
  const put = (p, n, u, v, info, y0) => {
    A.pos.push(...p); A.nor.push(...n); A.uv.push(u, v); A.info.push(...info); A.wall.push(y0)
  }

  const raise = (ring, y0, y1, info, cell, note) => {
    let u = 0
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length]
      const [dx, dz] = [b[0] - a[0], b[1] - a[1]]
      const len = Math.hypot(dx, dz)
      if (len < 0.02) return
      // Long walls fit the number of bays so that windows are not cut at the wall's end.
      const long = len > cell * 1.5
      const u0 = long ? Math.ceil(u) : u
      const u1 = u0 + (long ? Math.round(len / cell) : len / cell)
      u = u1
      const n = [-dz / len, 0, dx / len]
      const P = [[a[0], y0, a[1], u0, y0], [b[0], y0, b[1], u1, y0], [b[0], y1, b[1], u1, y1], [a[0], y1, a[1], u0, y1]]
      for (const k of [0, 1, 2, 0, 2, 3]) put(P[k].slice(0, 3), n, P[k][3], P[k][4], info, y1)
      note?.({ a, b, len, n, dx: dx / len, dz: dz / len })
    })
  }
  const lid = (ring, holes, y, info) => {
    const V = (r) => r.map((p) => new THREE.Vector2(p[0], -p[1]))
    const all = [ring, ...holes].flat()
    for (const f of THREE.ShapeUtils.triangulateShape(V(ring), holes.map(V)))
      for (const i of f) put([all[i][0], y, all[i][1]], [0, 1, 0], all[i][0], all[i][1], [info[0], 9, info[2], 0], y)
  }

  for (const b of world.data.buildings) {
    // Outlines must be counterclockwise and holes clockwise for walls to face outward.
    if (area(b.ring) < 0) b.ring.reverse()
    for (const h of b.holes) if (area(h) > 0) h.reverse()
    const seed = random()
    const size = Math.abs(area(b.ring))
    b.kind = /apartments|residential/.test(b.type) ? 1 : (b.h > 26 && seed < 0.72) || b.type === 'office' ? 0 : 2
    if (b.guessed) b.h = size < 60 ? 4 : 8 + Math.round(seed * 3) * 3.6
    b.shops = b.kind !== 1 && b.type !== 'school' && size > 90 ? 1 : 0
    const info = [seed, b.kind, b.h, b.shops]
    if (b.type === 'roof') {
      raise(b.ring, 4.6, 5.2, [seed, 8, 5, 0], 3)
      lid(b.ring, b.holes, 5.2, info)
      continue
    }
    const cell = CELL_W[b.kind]
    raise(b.ring, 0, b.h, info, cell, (w) => walls.push({ ...w, b }))
    for (const h of b.holes) raise(h, 0, b.h, info, cell)
    lid(b.ring, b.holes, b.h - 0.9, info)
    // Inner wall of the parapet
    raise([...b.ring].reverse(), b.h - 0.9, b.h, [seed, 8, b.h, 0], 3)
    // Rooftop machine room
    const [cx, cz] = [(b.box[0] + b.box[2]) / 2, (b.box[1] + b.box[3]) / 2]
    const n = b.kind === 1 ? 1 : 2 + Math.floor(random() * 3)
    if (size > 200)
      for (let i = 0; i < n; i++) {
        const [x, z] = [cx + (random() - 0.5) * (b.box[2] - b.box[0]) * 0.5, cz + (random() - 0.5) * (b.box[3] - b.box[1]) * 0.5]
        const [w, d, h] = [2 + random() * 3, 2 + random() * 2.5, 2.2 + random() * 2.4]
        const r = [[x - w, z + d], [x + w, z + d], [x + w, z - d], [x - w, z - d]]
        if (!r.every((p) => world.house(...p) === b)) continue
        raise(r, b.h - 0.9, b.h + h, [seed, 8, b.h, 0], 3)
        lid(r, [], b.h + h, info)
      }
  }

  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(A.pos, 3))
  g.setAttribute('normal', new THREE.Float32BufferAttribute(A.nor, 3))
  g.setAttribute('aCell', new THREE.Float32BufferAttribute(A.uv, 2))
  g.setAttribute('aInfo', new THREE.Float32BufferAttribute(A.info, 4))
  g.setAttribute('aTop', new THREE.Float32BufferAttribute(A.wall, 1))

  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, metalness: 0 })
  mat.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aCell; attribute vec4 aInfo; attribute float aTop; varying vec2 vCell; varying vec4 vInfo; varying float vTop; varying vec3 vW; varying vec3 vN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCell=aCell; vInfo=aInfo; vTop=aTop; vW=position; vN=normal;')
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${NOISE}
        varying vec2 vCell; varying vec4 vInfo; varying float vTop; varying vec3 vW; varying vec3 vN;
        float gRough; float gMetal; vec3 gGlow;
        float band(float x,float a,float b,float w){ return smoothstep(a-w,a+w,x)*(1.-smoothstep(b-w,b+w,x)); }
        // Extends the line of sight to the inner walls of a box, as if there were a room behind the window.
        vec3 room(vec2 f,vec2 size,float depth,float id,vec3 warm){
          vec3 t=vec3(-vN.z,0.,vN.x)*-1.; vec3 d=normalize(vW-cameraPosition);
          vec3 r=vec3(dot(d,t),d.y,max(-dot(d,vN),.02)); vec3 p=vec3(f*size,0.);
          vec3 k=(vec3(step(0.,r.x)*size.x,step(0.,r.y)*size.y,depth)-p)/(r+vec3(1e-4)); float m=min(min(k.x,k.y),k.z);
          vec3 h=p+r*m; float back=step(k.z,m+1e-4); float ceilv=step(k.y,m+1e-4)*step(0.,r.y); float flo=step(k.y,m+1e-4)*step(r.y,0.);
          vec3 c=warm*(.75-.35*h.z/depth); c*=mix(1.,.55,flo); c+=warm*ceilv*smoothstep(.12,.05,abs(fract(h.z*.6)-.5))*1.6;
          float shelf=step(.12,fract(h.y*2.1))*step(.06,fract(h.x*.9+id)); vec3 goods=vec3(.5,.36,.24)+.42*vec3(h21(floor(vec2(h.x*6.,h.y*2.1))+id),h21(floor(vec2(h.x*6.,h.y*2.1))+id+3.),h21(floor(vec2(h.x*6.,h.y*2.1))+id+5.));
          c*=mix(vec3(1.),goods*shelf+.12,back*step(h.y,size.y*.66)*step(.12,fract(id*7.3)));
          return c; }`)
      .replace('#include <color_fragment>', `
        float seed=vInfo.x, kind=vInfo.y, H=vInfo.z; gRough=.88; gMetal=0.; gGlow=vec3(0.); vec3 base; float y=vCell.y;
        float grime=mix(fbm(vW.xz*.35+vW.y*.21),.5,.35);
        if(kind>8.5){ float sn=smoothstep(.34,.52,fbm(vW.xz*.22)+.12); base=mix(vec3(.17,.16,.17),vec3(.60,.62,.72),sn); }
        else if(kind>7.5){ base=vec3(.30,.29,.31)*(.7+.6*grime); }
        else {
          float fh=kind<.5?3.9:kind<1.5?2.9:3.8; float shopH=4.6;
          float yy=vInfo.w>.5?(y-shopH):y; float fl=floor(yy/fh); float fy=fract(yy/fh); float cu=floor(vCell.x); float fx=fract(vCell.x);
          float wx=fwidth(vCell.x)*.7+.004, wy=fwidth(yy/fh)*.7+.004; float lod=smoothstep(.35,1.1,max(wx,wy)*2.);
          float r=h21(vec2(cu,fl)+seed*91.); float rf=h21(vec2(fl,seed*57.)); float win; vec3 glass=vec3(.05,.06,.08); vec3 warm; float litP;
          if(kind<.5){
            vec3 fr=seed<.3?vec3(.10,.11,.13):seed<.6?vec3(.34,.35,.38):vec3(.20,.22,.25); base=fr;
            win=band(fx,.045,.955,wx)*band(fy,seed<.45?.05:.24,.97,wy); litP=.20+.30*rf; float g2=h21(vec2(floor(cu/4.),fl)+seed*13.); r=mix(r,g2,.75);
            warm=mix(vec3(1.,.66,.34),vec3(.72,.84,1.),step(.78,h21(vec2(fl,seed*7.))))*.95;
            glass=mix(vec3(.035,.05,.07),vec3(.05,.075,.085),seed);
          } else if(kind<1.5){
            base=mix(vec3(.62,.58,.53),vec3(.52,.51,.52),step(.5,seed)); base=mix(base,vec3(.30,.26,.25),band(mod(cu,5.),3.5,4.5,.01)*.55);
            if(y<8.7) base=vec3(.27,.24,.23);
            float type=h21(vec2(cu,seed*31.)); float wd=type<.55?.86:.62; win=band(fx,.5-wd*.5,.5+wd*.5,wx)*band(fy,type<.55?.20:.36,.84,wy);
            base*=1.-.35*band(fy,.0,.05,wy); win*=1.-.7*band(fx,.485,.515,wx); litP=.36; warm=mix(vec3(1.,.47,.17),vec3(1.,.72,.42),h21(vec2(cu+9.,fl)));
          } else {
            vec3 st=seed<.35?vec3(.36,.22,.16):seed<.7?vec3(.45,.40,.35):vec3(.27,.27,.29); base=st;
            vec2 pn=vec2(vCell.x*2.,yy/1.9); base*=.9+.18*h21(floor(pn)+seed*9.); base*=1.-.25*(1.-band(fract(pn.x),.02,.98,wx*2.))*(1.-lod);
            win=band(fx,.12,.88,wx)*band(fy,.24,.80,wy); win*=1.-.6*band(fx,.49,.51,wx); litP=.42; warm=mix(vec3(1.,.56,.24),vec3(1.,.84,.62),step(.3,r));
          }
          base*=.72+.55*grime; base*=mix(.55,1.,smoothstep(0.,3.,y));
          float on=step(r,litP); float dim=.35+.9*h21(vec2(fl+3.,cu)+seed); float edge=.75+.25*fy;
          float curtain=kind>.5&&kind<1.5?mix(1.,.45,step(.5,h21(vec2(cu,fl)+4.))*step(fx,.5)):1.;
          vec3 glow=warm*on*dim*edge*curtain; vec3 avg=warm*litP*.62; glow=mix(glow,avg,lod);
          if(yy>H-fh*.35-(vInfo.w>.5?shopH:0.)) win=0.;
          if(vInfo.w>.5&&y<shopH){ // ground-floor shop
            float su=vCell.x*(kind<.5?1.5:3.2)/4.8; float sc=floor(su), sf=fract(su); float sw=fwidth(su)+.002; float yw=fwidth(y)+.002; float id=h21(vec2(sc,seed*77.));
            win=band(sf,.03,.97,sw)*band(y,.35,3.25,yw); win*=1.-.8*band(fract(sf*3.),.985,1.02,sw*3.)-.0; base=vec3(.11,.105,.11);
            float open=step(id,.74); vec3 w2=id<.25?vec3(1.,.70,.40):id<.5?vec3(1.,.90,.76):vec3(.92,.97,1.);
            glow=open*room(vec2(sf,(y-.1)/3.4),vec2(4.8,3.4),5.,id,w2)*.46+(1.-open)*vec3(.02);
          }
          base=mix(base,glass,win); gRough=mix(gRough,.07,win); gMetal=win*.55; gGlow=glow*win*(vInfo.w>.5&&y<shopH?1.:.55);
          if(kind<.5&&vInfo.w>.5&&y>=shopH) gRough=mix(gRough,.35,(1.-win)*.8);
          // Snow on window sills and parapets
          base=mix(base,vec3(.62,.64,.74),smoothstep(H-.22,H-.1,y)*.9);
        }
        diffuseColor.rgb=base;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=gRough;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor=gMetal;')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance+=gGlow;')
  }
  const mesh = new THREE.Mesh(g, mat)
  mesh.castShadow = mesh.receiveShadow = true
  return { mesh, walls }
}

const FILL = ['약국', '카페', '김밥', '안경', '치과의원', '헤어살롱', '부동산', '편의점', '베이커리', '칼국수', '꽃집', '서점', '문구', '세탁소', '국밥', '피자', '내과의원', '필라테스', '떡볶이', '커피 로스터스', '초밥', '한의원', '와인바', '분식', 'BAKERY', 'COFFEE', '스터디카페', '돈까스', '정육식당', '샐러드']
const PLATES = [['#0c7a46', '#fff'], ['#f3efe6', '#1f1c1a'], ['#b3261e', '#fff'], ['#15233f', '#ffe9c2'], ['#f2b21b', '#2a1b00'], ['#1b1b1d', '#ffd9a0'], ['#2458a6', '#fff'], ['#5b2a1d', '#ffe6cf'], ['#e9f3ee', '#0c6b45'], ['#e85d1f', '#fff']]

// Signs: shops with a name on the map go on the nearest wall, and the rest are filled with made-up business names.
export function makeSigns(world, walls, glows) {
  const random = rng(21)
  const jobs = []
  const taken = []
  const free = (x, z, r) => !taken.some((t) => Math.hypot(t[0] - x, t[1] - z) < r)
  const shopWalls = walls.filter((w) => w.b.shops && w.len > 5)
  const place = (w, t, text, y = 3.95) => {
    const [x, z] = [w.a[0] + w.dx * t, w.a[1] + w.dz * t]
    if (!free(x, z, 5.4)) return false
    taken.push([x, z])
    jobs.push({ x, z, w, y, text, h: 0.95, plate: PLATES[Math.floor(random() * PLATES.length)] })
    return true
  }
  for (const n of world.data.nodes) {
    if (!n.name || !/shop|amenity/.test(n.kind) || n.name.length > 14) continue
    let best = null
    for (const w of shopWalls) {
      const t = Math.max(2.6, Math.min(w.len - 2.6, (n.p[0] - w.a[0]) * w.dx + (n.p[1] - w.a[1]) * w.dz))
      const d = Math.hypot(w.a[0] + w.dx * t - n.p[0], w.a[1] + w.dz * t - n.p[1])
      if (d < 22 && (!best || d < best.d)) best = { d, w, t }
    }
    if (best) place(best.w, best.t, n.name)
  }
  const real = jobs.length
  for (const w of shopWalls) {
    const mid = [(w.a[0] + w.b2?.[0] || w.a[0] + (w.dx * w.len) / 2), w.a[1] + (w.dz * w.len) / 2]
    const near = world.road(mid[0] + w.n[0] * 8, mid[1] + w.n[2] * 8).d < 16
    for (let t = 3; t < w.len - 2.4; t += 5.6) if (random() < (near ? 0.85 : 0.3)) place(w, t, FILL[Math.floor(random() * FILL.length)])
    if (near || random() < 0.5)
      for (let t = 5; t < w.len; t += 10)
        glows.push({ x: w.a[0] + w.dx * t + w.n[0] * 2.2, z: w.a[1] + w.dz * t + w.n[2] * 2.2, dx: w.dx, dz: w.dz, len: 13, wid: 11, color: '#ffc07a', k: 0.17 })
  }
  // Names of large buildings go at the top, and apartment block numbers on the side wall.
  for (const b of world.data.buildings) {
    if (!b.name || b.h < 25) continue
    const mine = walls.filter((w) => w.b === b && w.len > 7)
    if (!mine.length) continue
    const apt = b.kind === 1
    const label = apt ? (b.name.match(/\d{3,4}/)?.[0] ?? '') : b.name
    if (!label || label.length > 14) continue
    const w = mine.sort((p, q) => (apt ? p.len - q.len : q.len - p.len))[0]
    jobs.push({ x: w.a[0] + (w.dx * w.len) / 2, z: w.a[1] + (w.dz * w.len) / 2, w, y: b.h - (apt ? 6 : 3.2), text: label, h: apt ? 3 : 2.6, bare: true, max: w.len * 0.85, ink: apt ? '#4a4246' : '#fff1dc', paint: apt })
  }

  // Text is drawn gathered into several large pictures.
  const [W, H, RH] = [2048, 4096, 80]
  const pages = []
  let ctx = null
  let [px, py] = [W, H]
  const newPage = () => {
    const c = document.createElement('canvas')
    c.width = W
    c.height = H
    ctx = c.getContext('2d')
    pages.push({ canvas: c, light: [], paint: [] })
    px = py = 0
  }
  newPage()
  for (const j of jobs) {
    const font = `700 ${RH * 0.62}px "Pretendard","Apple SD Gothic Neo","Noto Sans KR",sans-serif`
    ctx.font = font
    const tw = Math.min(1000, Math.ceil(ctx.measureText(j.text).width + RH * (j.bare ? 0.2 : 1)))
    if (px + tw > W) { px = 0; py += RH + 2 }
    if (py + RH > H) newPage()
    ctx.font = font
    if (!j.bare) { ctx.fillStyle = j.plate[0]; ctx.fillRect(px, py, tw, RH) }
    ctx.fillStyle = j.bare ? j.ink : j.plate[1]
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(j.text, px + tw / 2, py + RH * 0.54, tw - 8)
    let h = j.h
    let w = (h * tw) / RH
    const max = j.bare ? j.max : 5
    if (w > max) { h *= max / w; w = max }
    const uv = [px / W, 1 - (py + RH) / H, (px + tw) / W, 1 - py / H]
    const list = pages.at(-1)[j.paint ? 'paint' : 'light']
    const D = j.bare ? 0.12 : 0.28
    const at = (s, y, o) => [j.x + j.w.dx * s + j.w.n[0] * o, j.y + y, j.z + j.w.dz * s + j.w.n[2] * o]
    const [l, r, b, t] = [-w / 2, w / 2, -h / 2, h / 2]
    const face = (a, bb, c, d, u) => { for (const [p, k] of [[a, 0], [bb, 1], [c, 2], [a, 0], [c, 2], [d, 3]]) list.push(...p, ...u[k]) }
    face(at(l, b, D), at(r, b, D), at(r, t, D), at(l, t, D), [[uv[0], uv[1]], [uv[2], uv[1]], [uv[2], uv[3]], [uv[0], uv[3]]])
    if (!j.bare) {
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
    for (const kind of ['light', 'paint']) {
      const v = page[kind]
      if (!v.length) continue
      const ib = new THREE.InterleavedBuffer(new Float32Array(v), 5)
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.InterleavedBufferAttribute(ib, 3, 0))
      g.setAttribute('uv', new THREE.InterleavedBufferAttribute(ib, 2, 3))
      const mat = new THREE.MeshBasicMaterial({ map, transparent: true, alphaTest: 0.3, side: THREE.DoubleSide })
      if (kind === 'light') mat.color.setScalar(1.15)
      group.add(new THREE.Mesh(g, mat))
    }
  }
  return { group, real, total: jobs.length }
}
