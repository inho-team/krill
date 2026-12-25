// 장면 키트의 입구. 틀이 이 파일 하나를 받아 실행한다. 장면의 코드는 `three`와 `@pitter/scene`을 이 파일에서 받는다.
import * as THREE from 'three'
import { Bike } from './bike.js'
import { makeBuildings } from './buildings.js'
import { SceneFiles } from './files.js'
import { makeGround, makeSnowbanks } from './ground.js'
import { Hud } from './hud.js'
import type { SceneFrameMessage, SceneHostMessage } from './index.js'
import { Network } from './network.js'
import { makePeople } from './people.js'
import { makeProps } from './props.js'
import { Ride } from './ride.js'
import { makeSigns } from './signs.js'
import { makeSnow } from './snow.js'
import { Stage } from './stage.js'
import { makeTraffic } from './traffic.js'
import { emptyPlace, type Glow, type ScenePayload } from './types.js'
import { World } from './world.js'

export * from 'three'

type Frame = (time: number, dt: number) => void
/** 장면의 main.js가 받는 것. */
export type SceneContext = {
  THREE: typeof THREE
  scene: THREE.Scene
  camera: THREE.PerspectiveCamera
  renderer: THREE.WebGLRenderer
  sun: THREE.DirectionalLight
  /** 지도로 만든 것. 동네가 없는 장면에서는 비어 있다. */
  city: {
    buildings: THREE.Object3D
    signs: THREE.Object3D
    props: THREE.Object3D
    ground: THREE.Object3D
    people: THREE.Object3D
    traffic: THREE.Object3D
    data: World['data']
    /** 그 자리가 건물 안인지. */
    inside(x: number, z: number): boolean
  }
  /** 사용자가 있는 자리. */
  rider: Ride
  /** 장면 폴더의 파일. */
  files: SceneFiles
  /** 매 장면마다 부른다. 초 단위다. */
  onFrame(fn: Frame): void
}
export type SceneMain = (ctx: SceneContext) => void | Promise<void>

export async function startScene(
  payload: ScenePayload,
  main: unknown,
  say: (m: SceneFrameMessage) => void,
): Promise<void> {
  const { settings } = payload
  const low = payload.low === true
  const amount = (v: number | undefined, base: number) => Math.round(base * (v ?? 1))
  const world = new World(payload.place ?? emptyPlace())
  const hud = new Hud({
    title: settings.title,
    credits: payload.credits,
    lang: payload.lang ?? 'ko',
    shot: payload.shot === true,
    world,
    onLeave: () => say({ kind: 'leave' }),
  })
  const stage = new Stage(hud.canvas, low)

  const glows: Glow[] = []
  const { mesh: buildings, walls } = makeBuildings(world)
  const signs = makeSigns(world, walls, glows, settings.signs ?? 1)
  const props = makeProps(world, glows)
  const ground = makeGround(world, glows)
  const people = makePeople(world, amount(settings.people, low ? 120 : 320))
  const net = new Network(world.data)
  const traffic = makeTraffic(net, amount(settings.traffic, low ? 34 : 70))
  const snow = makeSnow(amount(settings.snow, low ? 5000 : 13_000))
  const bike = new Bike()
  const { scene, camera } = stage
  camera.add(bike.group)
  scene.add(buildings, signs.group, props.group, ground, makeSnowbanks(world), people.group, traffic.group, snow)
  stage.unmirrored.push(ground, snow, bike.group)

  const ride = new Ride(world, net, () => traffic.cars)
  ride.home(settings.start)
  if (payload.view) ride.put(payload.view)
  stage.onPass = (mirror) => {
    const far = mirror ? (ride.drone ? 0 : 130) : ride.drone ? 450 : 330
    props.cull(ride.x, ride.z, far)
  }

  const frames: Frame[] = []
  let time = 0
  const step = (dt: number) => {
    time += dt
    ride.step(dt, hud.held, hud.looking)
    traffic.update(dt, ride.drone ? null : ride)
    people.update(time, dt)
    const bob = ride.drone ? 0 : Math.sin(time * 7) * 0.008 * Math.min(1, ride.v / 4)
    camera.position.set(ride.x, ride.y + bob, ride.z)
    camera.rotation.set(ride.pitch, ride.yaw + ride.look, ride.lean)
    bike.group.rotation.y = -ride.look
    bike.group.visible = !ride.drone && !payload.shot
    snow.material.uniforms.uTime.value = stage.sky.material.uniforms.uTime.value = time
    snow.material.uniforms.uPx.value = stage.pixelsPerMeter
    stage.lightAt(ride.x + ride.dx * 75, ride.z + ride.dz * 75)
    for (const f of frames) f(time, dt)
  }

  if (main !== undefined) {
    if (typeof main !== 'function') throw new Error('main.js는 함수를 export default로 내보내야 한다.')
    await (main as SceneMain)({
      THREE,
      scene,
      camera,
      renderer: stage.renderer,
      sun: stage.sun,
      city: {
        buildings,
        signs: signs.group,
        props: props.group,
        ground,
        people: people.group,
        traffic: traffic.group,
        data: world.data,
        inside: (x, z) => world.house(x, z) !== null,
      },
      rider: ride,
      files: new SceneFiles(payload.files),
      onFrame: (fn) => void frames.push(fn),
    })
  }

  stage.resize()
  addEventListener('resize', () => stage.resize())
  hud.bind(ride)
  // 차와 사람이 자리를 잡은 뒤의 모습을 첫 화면으로 한다.
  for (let i = 0; i < 30; i++) step(1 / 60)
  const redraw = () => {
    stage.draw()
    hud.drawPlace(ride)
    hud.drawMap(ride)
  }
  redraw()

  let active = true
  let last = performance.now()
  let count = 0
  let spent = 0
  let slow = 0
  const report = () => {
    const fps = count / spent
    count = spent = 0
    hud.drawPlace(ride)
    say({ kind: 'stats', fps, view: ride.view })
    document.documentElement.dataset.fps = fps.toFixed(1)
    slow = fps < 40 ? slow + 1 : 0
    if (slow > 5 && stage.coarser()) slow = 0
  }
  const loop = (now: number) => {
    if (!active) return
    requestAnimationFrame(loop)
    const raw = (now - last) / 1000
    last = now
    step(Math.min(raw, 0.05))
    stage.draw()
    count++
    spent += Math.min(raw, 1)
    if (count % 6 === 0) {
      hud.drawMap(ride)
      bike.show(Math.abs(ride.v))
    }
    if (spent > 0.5) report()
  }
  addEventListener('message', (e) => {
    if (e.source !== parent) return
    const m = (e.data as { pitterScene?: SceneHostMessage } | null)?.pitterScene
    if (m?.kind === 'home') {
      ride.home(settings.start)
      hud.sync(ride)
    } else if (m?.kind === 'view') {
      ride.put(m.view)
      hud.sync(ride)
    } else if (m?.kind === 'active' && m.on !== active) {
      active = m.on
      last = performance.now()
      count = spent = 0
      if (active) requestAnimationFrame(loop)
    }
  })
  requestAnimationFrame(loop)
  // 한 장이 실제로 화면에 나간 뒤에 준비됐다고 알린다.
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      document.documentElement.dataset.scene ??= 'ready'
      say({ kind: 'ready' })
    }),
  )
}
