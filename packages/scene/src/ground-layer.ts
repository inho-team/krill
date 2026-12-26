import * as THREE from 'three'
import { groundMaterial, type Kind } from './ground-material.js'
import type { P2 } from './types.js'

// Collects the shapes to draw on the ground into one mesh.
export class Layer {
  private readonly pos: number[] = []
  private readonly edge: number[] = []

  get empty(): boolean {
    return this.pos.length === 0
  }
  tri(a: P2, b: P2, c: P2, ea = 0, eb = 0, ec = 0): void {
    // Fix the winding so that the front faces up when seen from above.
    const up = (b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1])
    if (up < 0) [b, c, eb, ec] = [c, b, ec, eb]
    this.pos.push(a[0], 0, a[1], b[0], 0, b[1], c[0], 0, c[1])
    this.edge.push(ea, eb, ec)
  }
  quad(x: number, z: number, dx: number, dz: number, len: number, wid: number): void {
    const [hx, hz, sx, sz] = [(dx * len) / 2, (dz * len) / 2, (-dz * wid) / 2, (dx * wid) / 2]
    const p: P2[] = [
      [x - hx - sx, z - hz - sz],
      [x + hx - sx, z + hz - sz],
      [x + hx + sx, z + hz + sz],
      [x - hx + sx, z - hz + sz],
    ]
    this.tri(p[0], p[1], p[2])
    this.tri(p[0], p[2], p[3])
  }
  ribbon(pts: P2[], w: number): void {
    for (let i = 1; i < pts.length; i++) {
      const [a, b] = [pts[i - 1], pts[i]]
      const l = Math.hypot(b[0] - a[0], b[1] - a[1])
      if (l < 0.01) continue
      const nx = (-(b[1] - a[1]) / l) * (w / 2)
      const nz = ((b[0] - a[0]) / l) * (w / 2)
      for (const s of [1, -1]) {
        const a1: P2 = [a[0] + nx * s, a[1] + nz * s]
        const b1: P2 = [b[0] + nx * s, b[1] + nz * s]
        this.tri(a, b, b1, 0, 0, 1)
        this.tri(a, b1, a1, 0, 1, 1)
      }
    }
    for (const p of pts.length > 2 ? pts.slice(1, -1) : []) this.disc(p, w / 2)
  }
  disc(p: P2, r: number): void {
    for (let i = 0; i < 16; i++) {
      const [t, u] = [(i / 16) * Math.PI * 2, ((i + 1) / 16) * Math.PI * 2]
      this.tri(p, [p[0] + Math.cos(t) * r, p[1] + Math.sin(t) * r], [p[0] + Math.cos(u) * r, p[1] + Math.sin(u) * r])
    }
  }
  poly(ring: P2[]): void {
    const v = ring.map((p) => new THREE.Vector2(p[0], p[1]))
    for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(v, [])) this.tri(ring[a], ring[b], ring[c])
  }
  mesh(kind: Kind, order: number): THREE.Mesh {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3))
    g.setAttribute(
      'normal',
      new THREE.Float32BufferAttribute(
        this.pos.map((_, i) => (i % 3 === 1 ? 1 : 0)),
        3,
      ),
    )
    g.setAttribute('aEdge', new THREE.Float32BufferAttribute(this.edge, 1))
    const m = new THREE.Mesh(g, groundMaterial(kind))
    m.renderOrder = order
    m.receiveShadow = true
    return m
  }
}
