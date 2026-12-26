// Car models made in code. +x is the front.
import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { merge, paint } from './parts.js'

type Geo = THREE.BufferGeometry
export type CarModel = { len: number; body: Geo; trim: Geo; front: Geo; rear: Geo }

const slab = (shape: number[][], w: number, bevel: number, y = 0) => {
  const s = new THREE.Shape(shape.map((p) => new THREE.Vector2(p[0], p[1])))
  return new THREE.ExtrudeGeometry(s, {
    depth: w - bevel * 2,
    bevelEnabled: true,
    bevelSize: bevel,
    bevelThickness: bevel,
    bevelSegments: 2,
    steps: 1,
  }).translate(0, y, -(w - bevel * 2) / 2)
}
function wheels(xs: number[], r: number, w: number) {
  return xs.flatMap((x) =>
    [1, -1].flatMap((s) => [
      paint(
        new THREE.CylinderGeometry(r, r, 0.22, 16).rotateX(Math.PI / 2).translate(x, r, s * (w / 2 - 0.1)),
        0x0d0d10,
      ),
      paint(
        new THREE.CylinderGeometry(r * 0.62, r * 0.62, 0.24, 10)
          .rotateX(Math.PI / 2)
          .translate(x, r, s * (w / 2 - 0.1)),
        0x77777f,
      ),
    ]),
  )
}
const lampBox = (w: number, h: number, d: number, x: number, y: number, z: number, c: number) =>
  paint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), c)
export function car(suv: boolean): CarModel {
  const h = suv ? 0.2 : 0
  const body = slab(
    [
      [-2.2, 0.38],
      [2.15, 0.38],
      [2.22, 0.62],
      [2.05, 0.82 + h * 0.6],
      [0.95, 0.96 + h],
      [-1.75, 1.0 + h],
      [-2.2, 0.92 + h],
    ],
    1.82,
    0.07,
  )
  const glass = slab(
    suv
      ? [
          [1.0, 0.98 + h],
          [0.25, 1.52 + h],
          [-1.75, 1.55 + h],
          [-2.08, 1.0 + h],
        ]
      : [
          [1.0, 0.96],
          [0.2, 1.4],
          [-0.95, 1.42],
          [-1.8, 1.0],
        ],
    1.6,
    0.09,
  )
  const roof = slab(
    suv
      ? [
          [0.2, 1.56 + h],
          [-1.7, 1.59 + h],
          [-1.7, 1.63 + h],
          [0.15, 1.6 + h],
        ]
      : [
          [0.12, 1.44],
          [-0.9, 1.46],
          [-0.9, 1.5],
          [0.08, 1.48],
        ],
    1.45,
    0.03,
  )
  return {
    len: 4.6,
    body: merge([paint(body, 0xffffff), paint(roof, 0xffffff)]),
    trim: merge([
      paint(glass, 0x0b0e13),
      ...wheels([1.35, -1.35], 0.33, 1.84),
      lampBox(0.06, 0.13, 0.5, 2.26, 0.5, 0, 0x111114),
      lampBox(0.04, 0.12, 0.5, -2.3, 0.62, 0, 0xbdbdb8),
      ...[1, -1].map((s) => lampBox(0.14, 0.12, 0.2, 0.75, 1.03 + h, s * 1.0, 0x18181c)),
    ]),
    front: merge([1, -1].map((s) => lampBox(0.1, 0.1, 0.42, 2.2, 0.7 + h * 0.6, s * 0.64, 0xffffff))),
    rear: merge([
      lampBox(0.08, 0.07, 1.5, -2.27, 0.88 + h, 0, 0x999999),
      ...[1, -1].map((s) => lampBox(0.1, 0.13, 0.36, -2.27, 0.86 + h, s * 0.68, 0xffffff)),
    ]),
  }
}
export function bus(): CarModel {
  const b = new RoundedBoxGeometry(11, 2.7, 2.5, 3, 0.16).translate(0, 1.75, 0)
  return {
    len: 11.4,
    body: paint(b, 0xffffff),
    trim: merge([
      lampBox(10.2, 0.98, 2.53, -0.2, 2.05, 0, 0x0b0e13),
      lampBox(0.06, 1.45, 2.2, 5.5, 1.95, 0, 0x0b0e13),
      lampBox(3, 0.25, 1.6, -1, 3.2, 0, 0xc6c8d0),
      ...wheels([3.3, -3], 0.48, 2.52),
    ]),
    front: merge([
      ...[1, -1].map((s) => lampBox(0.08, 0.16, 0.4, 5.53, 0.85, s * 0.9, 0xffffff)),
      lampBox(0.05, 0.22, 1.5, 5.55, 2.82, 0, 0xff9a30),
    ]),
    rear: merge([1, -1].map((s) => lampBox(0.08, 0.4, 0.16, -5.53, 1.1, s * 1.05, 0xffffff))),
  }
}
