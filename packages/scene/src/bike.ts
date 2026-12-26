// The bicycle handlebar and speedometer that follow the camera.
import * as THREE from 'three'
import { merge, paint } from './parts.js'

const FONT = '"Pretendard","Apple SD Gothic Neo",sans-serif'

export class Bike {
  readonly group = new THREE.Group()
  private readonly canvas = document.createElement('canvas')
  private readonly texture: THREE.CanvasTexture

  constructor() {
    this.canvas.width = 256
    this.canvas.height = 200
    this.texture = new THREE.CanvasTexture(this.canvas)
    this.texture.colorSpace = THREE.SRGBColorSpace
    const curve = [
      [-0.33, 0, 0.09],
      [-0.2, 0.02, 0],
      [-0.07, -0.01, -0.03],
      [0.07, -0.01, -0.03],
      [0.2, 0.02, 0],
      [0.33, 0, 0.09],
    ].map(([x, y, z]) => new THREE.Vector3(x, y, z))
    const parts = [
      paint(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(curve), 40, 0.0125, 8), 0x1a1a1e),
      paint(new THREE.CylinderGeometry(0.02, 0.024, 0.3, 8).rotateX(0.5).translate(0, -0.15, 0.03), 0x1a1a1e),
      paint(new THREE.BoxGeometry(0.118, 0.092, 0.012).rotateX(-0.6).translate(0, 0.036, -0.006), 0x08080a),
    ]
    for (const s of [1, -1]) parts.push(...hand(s))
    const solid = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 })
    const screen = new THREE.PlaneGeometry(0.108, 0.083).rotateX(-0.6).translate(0, 0.0415, -0.0005)
    this.group.add(
      new THREE.Mesh(merge(parts), solid),
      new THREE.Mesh(screen, new THREE.MeshBasicMaterial({ map: this.texture, fog: false })),
    )
    this.group.position.set(0, -0.33, -0.52)
    this.show(0)
  }

  /** Writes the speed (m/s) on the display. */
  show(speed: number): void {
    const c = this.canvas.getContext('2d')!
    c.fillStyle = '#0b1220'
    c.fillRect(0, 0, 256, 200)
    c.textAlign = 'center'
    c.fillStyle = '#f4f1e6'
    c.font = `800 104px ${FONT}`
    c.fillText(String(Math.round(speed * 3.6)), 92, 118)
    c.font = `600 28px ${FONT}`
    c.fillStyle = '#7fe0b0'
    c.fillText('km/h', 206, 116)
    c.fillStyle = '#c4c9d6'
    c.fillText('-2°C     17:14', 128, 176)
    this.texture.needsUpdate = true
  }
}

function hand(s: number): THREE.BufferGeometry[] {
  const palm = new THREE.CapsuleGeometry(0.033, 0.055, 4, 10).rotateZ(Math.PI / 2).rotateY(-s * 0.55)
  const sleeve = new THREE.CylinderGeometry(0.036, 0.055, 0.34, 10).rotateX(Math.PI / 2 - 0.45).rotateY(s * 0.12)
  const brake = new THREE.CylinderGeometry(0.005, 0.005, 0.13, 5).rotateZ(Math.PI / 2 - s * 0.12)
  return [
    paint(palm.translate(s * 0.272, 0.03, 0.045), 0x3a2a24),
    paint(sleeve.translate(s * 0.3, -0.045, 0.24), 0x1d2230),
    paint(brake.translate(s * 0.19, 0.012, -0.035), 0x55555c),
    ...[0, 1, 2, 3].map((i) =>
      paint(
        new THREE.CapsuleGeometry(0.0115, 0.035, 3, 6)
          .rotateX(1.2)
          .translate(s * (0.238 + i * 0.022), 0.026, 0.004 + i * 0.012),
        0x33241f,
      ),
    ),
  ]
}
