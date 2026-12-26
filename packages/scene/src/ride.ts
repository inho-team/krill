// Movement of the bicycle and the drone. Does not draw anything.
import type { Edge, Network, Place } from './network.js'
import type { Rider } from './traffic.js'
import type { View } from './types.js'
import { rng, type World } from './world.js'

const EYE = 1.62
const BIKE_PITCH = -0.045
/** The outermost lane. A number larger than the road's lane count means the last lane. */
const OUTER = 9
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))

export type Keys = ReadonlySet<string>

export class Ride implements Rider {
  readonly len = 2
  x = 0
  z = 0
  y = EYE
  yaw = 0
  dx = 0
  dz = -1
  v = 0
  /** Angle of the turned head. Does not change the direction of travel. */
  look = 0
  pitch = BIKE_PITCH
  lean = 0
  drone = false
  private route: { e: Edge; at: number } | null = null
  private readonly random = rng(8)
  private readonly limit: number

  constructor(
    private readonly world: World,
    private readonly net: Network,
    /** Cars that the bicycle must avoid. */
    private readonly cars: () => Iterable<Place>,
  ) {
    this.limit = world.data.radius + 150
  }

  get auto(): boolean {
    return this.route !== null
  }

  get view(): View {
    return { x: this.x, y: this.y, z: this.z, yaw: this.yaw + this.look, pitch: this.pitch, drone: this.drone }
  }

  put(v: View): void {
    Object.assign(this, { x: v.x, y: v.drone ? v.y : EYE, z: v.z, yaw: v.yaw, pitch: clamp(v.pitch, -1.35, 0.9) })
    Object.assign(this, { drone: v.drone, look: 0, v: 0, lean: 0 })
    this.route = null
    this.head()
  }

  /** The starting position. If not set, it is the main road closest to the center. Without roads, it floats and looks at the center. */
  home(start?: { x: number; z: number; heading?: number }): void {
    const base = { y: EYE, pitch: BIKE_PITCH, drone: false }
    if (start) return this.put({ ...base, x: start.x, z: start.z, yaw: (-(start.heading ?? 0) * Math.PI) / 180 })
    const long = this.net.edges.filter((e) => e.total > 60)
    const from = (e: Edge) => Math.hypot(e.pts[0][0], e.pts[0][1])
    const e = long.sort((a, b) => from(a) - from(b))[0]
    if (!e) return this.put({ x: 0, y: 4, z: 12, yaw: 0, pitch: -0.2, drone: true })
    const s = this.net.spot(e, 5, OUTER, {})
    this.put({ ...base, x: s.x, z: s.z, yaw: Math.atan2(-s.dx, -s.dz) })
  }

  turn(dx: number, dy: number): void {
    const k = 0.0032
    if (this.drone) this.yaw -= dx * k
    else this.look = clamp(this.look - dx * k, -2.6, 2.6)
    this.pitch = clamp(this.pitch - dy * k, -1.35, 0.9)
  }

  setAuto(on: boolean): void {
    this.route = null
    if (!on) return
    if (this.drone) this.setDrone(false)
    this.route = this.nearest((s) => (s.dx * this.dx + s.dz * this.dz < 0.3 ? 60 : 0))
  }

  setDrone(on: boolean): void {
    this.drone = on
    this.route = null
    this.v = 0
    this.yaw += this.look
    this.look = 0
    this.y = on ? Math.max(this.y, 38) : EYE
    this.pitch = on ? -0.28 : BIKE_PITCH
    // When landing on top of a building, move to the nearest road.
    const road = !on && this.world.blocked(this.x, this.z) ? this.nearest(() => 0) : null
    if (road) {
      const s = this.net.spot(road.e, road.at, OUTER, {})
      this.x = s.x
      this.z = s.z
    }
  }

  step(dt: number, held: Keys, looking: boolean): void {
    const f = Number(held.has('KeyW')) - Number(held.has('KeyS'))
    const s = Number(held.has('KeyD')) - Number(held.has('KeyA'))
    if (this.drone) this.fly(dt, f, s, Number(held.has('KeyE')) - Number(held.has('KeyQ')))
    else {
      const turn = this.route ? this.follow(dt) : this.pedal(dt, f, s)
      this.roll(dt, turn)
      if (!looking && Math.abs(this.v) > 1) this.look *= Math.exp(-dt * 1.6)
    }
    this.x = clamp(this.x, -this.limit, this.limit)
    this.z = clamp(this.z, -this.limit, this.limit)
    this.head()
  }

  private head(): void {
    this.dx = -Math.sin(this.yaw)
    this.dz = -Math.cos(this.yaw)
  }

  private nearest(extra: (s: Place) => number): { e: Edge; at: number } | null {
    let best: { d: number; e: Edge; at: number } | null = null
    for (const e of this.net.edges)
      for (let at = 0; at < e.total; at += 4) {
        const s = this.net.spot(e, at, OUTER, {})
        const d = Math.hypot(s.x - this.x, s.z - this.z) + extra(s)
        if (!best || d < best.d) best = { d, e, at }
      }
    return best
  }

  private fly(dt: number, f: number, s: number, up: number): void {
    this.v += (f * 34 - this.v) * Math.min(1, dt * 2.5)
    this.yaw -= s * dt * 1.1
    this.x -= Math.sin(this.yaw) * this.v * dt
    this.z -= Math.cos(this.yaw) * this.v * dt
    this.y = clamp(this.y + up * 22 * dt, 1, 320)
  }

  private pedal(dt: number, f: number, s: number): number {
    if (f > 0) this.v = Math.min(9.2, this.v + 3.1 * dt)
    else if (f < 0) this.v = Math.max(-1.6, this.v - (this.v > 0 ? 8 : 2) * dt)
    else this.v *= Math.exp(-dt * 0.55)
    if (Math.abs(this.v) < 0.05 && !f) this.v = 0
    return -s * 1.15 * Math.min(1, 0.25 + Math.abs(this.v) / 5)
  }

  /** Auto ride. Chases a point ahead on the road. Returns the angular velocity to turn with. */
  private follow(dt: number): number {
    const a = this.route!
    const was = this.net.spot(a.e, a.at, OUTER, {})
    const ahead = Math.hypot(was.x - this.x, was.z - this.z)
    if (ahead < 9) a.at += 9 - ahead + this.v * dt
    if (a.at > a.e.total) {
      const n = this.net.pick(a.e, this.random)
      const end = n?.pts.at(-1)
      if (!n || !end || Math.hypot(end[0], end[1]) > this.limit - 100) {
        this.route = null
        return 0
      }
      a.at -= a.e.total
      a.e = n
    }
    const aim = this.net.spot(a.e, a.at, OUTER, {})
    const err = wrap(Math.atan2(-(aim.x - this.x), -(aim.z - this.z)) - this.yaw)
    let want = 6.2 - Math.min(3.6, Math.abs(err) * 5)
    for (const c of this.cars()) {
      const [rx, rz] = [c.x - this.x, c.z - this.z]
      const d = rx * this.dx + rz * this.dz
      if (d > 0 && d < 14 && Math.abs(rx * this.dz - rz * this.dx) < 1.8)
        want = Math.min(want, Math.max(0, (d - 6) * 0.8))
    }
    this.v += clamp(want - this.v, -7 * dt, 2.4 * dt)
    return clamp(err * 2, -1.5, 1.5)
  }

  /** Moves forward. On touching a wall, slides only along the axis that is not blocked. */
  private roll(dt: number, turn: number): void {
    const { world } = this
    this.yaw += turn * dt
    this.lean += (turn * Math.min(1, Math.abs(this.v) / 6) * 0.1 - this.lean) * Math.min(1, dt * 5)
    const nx = this.x - Math.sin(this.yaw) * this.v * dt
    const nz = this.z - Math.cos(this.yaw) * this.v * dt
    // If already inside a building, do not block, so that it can get out.
    if (!world.blocked(nx, nz) || world.blocked(this.x, this.z)) {
      this.x = nx
      this.z = nz
    } else if (!world.blocked(nx, this.z)) {
      this.x = nx
      this.v *= 0.96
    } else if (!world.blocked(this.x, nz)) {
      this.z = nz
      this.v *= 0.96
    } else this.v = 0
  }
}
