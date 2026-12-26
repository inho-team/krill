// Tools that paint and merge shapes and place them at many spots.
import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

export function paint(g: THREE.BufferGeometry, color: THREE.ColorRepresentation): THREE.BufferGeometry {
  const out = g.index ? g.toNonIndexed() : g
  const c = new THREE.Color(color)
  const n = out.attributes.position.count
  out.setAttribute(
    'color',
    new THREE.Float32BufferAttribute(
      Array.from({ length: n * 3 }, (_, i) => [c.r, c.g, c.b][i % 3]),
      3,
    ),
  )
  for (const k of Object.keys(out.attributes)) if (!/position|normal|color/.test(k)) out.deleteAttribute(k)
  return out
}
export const merge = (list: THREE.BufferGeometry[]) => mergeGeometries(list)
export const box = (w: number, h: number, d: number, x: number, y: number, z: number, c: number) =>
  paint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), c)
export const tube = (r0: number, r1: number, h: number, x: number, y: number, z: number, c: number, seg = 8) =>
  paint(new THREE.CylinderGeometry(r1, r0, h, seg).translate(x, y + h / 2, z), c)

/** Where to place copies of the same model. r is the rotation angle and s is the size. */
export type Put = { x: number; y?: number; z: number; r?: number; s?: number }

export function instances(
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  list: Put[],
  shadow = true,
): THREE.InstancedMesh {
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
