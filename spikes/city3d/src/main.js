import * as THREE from 'three'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { makeBuildings, makeSigns } from './buildings.js'
import { makeGround, makeSnowbanks, mirror } from './ground.js'
import { makePeople, makeProps, makeSnow, merge, paint } from './props.js'
import { SUN, bakeEnv, installFog, makeSky } from './sky.js'
import { Network, makeTraffic } from './traffic.js'
import { World, rng } from './world.js'

const $ = (s) => document.querySelector(s)
const fail = (e) => { $('#load').hidden = false; $('#load').style.display = 'grid'; $('#load').textContent = `Could not open the 3D screen.\n${e?.message ?? e}`; console.error(e) }
addEventListener('error', (e) => fail(e.error ?? e.message))
addEventListener('unhandledrejection', (e) => fail(e.reason))

const query = new URLSearchParams(location.search)
const LOW = query.get('q') ? query.get('q') === 'low' : matchMedia('(pointer: coarse)').matches
const data = await (await fetch(`./data/${(query.get('place') ?? 'pangyo').replace(/[^a-z0-9-]/g, '')}.json`)).json()
const world = new World(data)

installFog()
const renderer = new THREE.WebGLRenderer({ canvas: $('#view'), powerPreference: 'high-performance' })
renderer.toneMapping = THREE.ACESFilmicToneMapping
renderer.toneMappingExposure = 1.12
renderer.shadowMap.enabled = true
renderer.shadowMap.type = THREE.PCFShadowMap
renderer.info.autoReset = false

const scene = new THREE.Scene()
scene.fog = new THREE.FogExp2(0x5a4456, 0.00155)
const camera = new THREE.PerspectiveCamera(66, 1, 0.12, 3500)
camera.rotation.order = 'YXZ'
scene.add(camera)

const sky = makeSky()
scene.add(sky)
scene.environment = bakeEnv(renderer, sky)
scene.environmentIntensity = 0.75
scene.add(new THREE.HemisphereLight(0x8d86b5, 0x4a3a3e, 0.55))
const sun = new THREE.DirectionalLight(0xff9550, 5.2)
sun.castShadow = true
sun.shadow.mapSize.setScalar(LOW ? 1536 : 3072)
Object.assign(sun.shadow.camera, { left: -130, right: 130, top: 130, bottom: -130, near: 1, far: 1500 })
sun.shadow.bias = -0.0006
sun.shadow.normalBias = 0.12
scene.add(sun, sun.target)

const glows = []
const { mesh: houses, walls } = makeBuildings(world)
const signs = makeSigns(world, walls, glows)
const props = makeProps(world, glows)
const ground = makeGround(world, glows)
const people = makePeople(world, LOW ? 120 : 320)
const net = new Network(data)
const traffic = makeTraffic(world, net, LOW ? 34 : 70)
const snow = makeSnow(LOW ? 5000 : 13000)
scene.add(houses, signs.group, props.group, ground, makeSnowbanks(world), people.group, traffic.group, snow)

// Bicycle handlebar and speedometer. They stay attached to the camera.
const bike = new THREE.Group()
const dash = document.createElement('canvas')
dash.width = 256
dash.height = 200
const dashTex = new THREE.CanvasTexture(dash)
dashTex.colorSpace = THREE.SRGBColorSpace
{
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 })
  const bar = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([[-0.33, 0.0, 0.09], [-0.2, 0.02, 0.0], [-0.07, -0.01, -0.03], [0.07, -0.01, -0.03], [0.2, 0.02, 0.0], [0.33, 0.0, 0.09]].map((p) => new THREE.Vector3(...p))), 40, 0.0125, 8)
  const parts = [paint(bar, 0x1a1a1e), paint(new THREE.CylinderGeometry(0.02, 0.024, 0.3, 8).rotateX(0.5).translate(0, -0.15, 0.03), 0x1a1a1e), paint(new THREE.BoxGeometry(0.118, 0.092, 0.012).rotateX(-0.6).translate(0, 0.036, -0.006), 0x08080a)]
  for (const s of [1, -1]) {
    parts.push(paint(new THREE.CapsuleGeometry(0.033, 0.055, 4, 10).rotateZ(Math.PI / 2).rotateY(-s * 0.55).translate(s * 0.272, 0.03, 0.045), 0x3a2a24))
    for (let i = 0; i < 4; i++) parts.push(paint(new THREE.CapsuleGeometry(0.0115, 0.035, 3, 6).rotateX(1.2).translate(s * (0.238 + i * 0.022), 0.026, 0.004 + i * 0.012), 0x33241f))
    parts.push(paint(new THREE.CylinderGeometry(0.036, 0.055, 0.34, 10).rotateX(Math.PI / 2 - 0.45).rotateY(s * 0.12).translate(s * 0.3, -0.045, 0.24), 0x1d2230))
    parts.push(paint(new THREE.CylinderGeometry(0.005, 0.005, 0.13, 5).rotateZ(Math.PI / 2 - s * 0.12).translate(s * 0.19, 0.012, -0.035), 0x55555c))
  }
  bike.add(new THREE.Mesh(merge(parts), m))
  bike.add(new THREE.Mesh(new THREE.PlaneGeometry(0.108, 0.083).rotateX(-0.6).translate(0, 0.0415, -0.0005), new THREE.MeshBasicMaterial({ map: dashTex, fog: false })))
  bike.position.set(0, -0.33, -0.52)
  camera.add(bike)
}
function drawDash(speed) {
  const c = dash.getContext('2d')
  c.fillStyle = '#0b1220'
  c.fillRect(0, 0, 256, 200)
  c.fillStyle = '#f4f1e6'
  c.textAlign = 'center'
  c.font = '800 104px "Pretendard","Apple SD Gothic Neo",sans-serif'
  c.fillText(String(Math.round(speed * 3.6)), 92, 118)
  c.font = '600 28px "Pretendard","Apple SD Gothic Neo",sans-serif'
  c.fillStyle = '#7fe0b0'
  c.fillText('km/h', 206, 116)
  c.fillStyle = '#c4c9d6'
  c.fillText('-2°C     17:14', 128, 176)
  dashTex.needsUpdate = true
}

// Draws the scene once more, flipped about the ground, to reflect on wet roads.
const mirrorCam = new THREE.PerspectiveCamera()
const mirrorRT = new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType })
mirror.tMirror.value = mirrorRT.texture
const [mp, mt, mu] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]
function renderMirror() {
  camera.updateMatrixWorld()
  mp.setFromMatrixPosition(camera.matrixWorld)
  mt.set(0, 0, -1).transformDirection(camera.matrixWorld).add(mp)
  mu.set(0, 1, 0).transformDirection(camera.matrixWorld)
  mirrorCam.position.set(mp.x, -mp.y, mp.z)
  mirrorCam.up.set(mu.x, -mu.y, mu.z).negate()
  mirrorCam.lookAt(mt.x, -mt.y, mt.z)
  mirrorCam.projectionMatrix.copy(camera.projectionMatrix)
  mirrorCam.projectionMatrixInverse.copy(camera.projectionMatrixInverse)
  mirrorCam.updateMatrixWorld()
  mirror.uMirrorM.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(mirrorCam.projectionMatrix).multiply(mirrorCam.matrixWorldInverse)
  ground.visible = snow.visible = bike.visible = false
  props.cull(me.x, me.z, me.drone ? 0 : 130)
  renderer.setRenderTarget(mirrorRT)
  renderer.clear()
  renderer.render(scene, mirrorCam)
  renderer.setRenderTarget(null)
  ground.visible = snow.visible = true
  bike.visible = !me.drone
  props.cull(me.x, me.z, me.drone ? 450 : 330)
}

const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType, samples: LOW ? 2 : 4 }))
composer.addPass(new RenderPass(scene, camera))
const bloom = new UnrealBloomPass(new THREE.Vector2(16, 16), 0.30, 0.55, 1.15)
composer.addPass(bloom)
composer.addPass(new OutputPass())
composer.addPass(new ShaderPass({
  uniforms: { tDiffuse: { value: null }, uT: { value: 0 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }',
  fragmentShader: `varying vec2 vUv; uniform sampler2D tDiffuse; void main(){ vec3 c=texture2D(tDiffuse,vUv).rgb; vec2 p=vUv-.5;
    float l=dot(c,vec3(.3,.6,.1)); c=mix(vec3(l),c,1.08); c+=mix(vec3(.018,.008,.035),vec3(0.),smoothstep(0.,.45,l));
    c*=1.-dot(p,p)*.55; c+=(fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453)-.5)/255.; gl_FragColor=vec4(c,1.); }`,
}))

let ratio = Math.min(devicePixelRatio, LOW ? 1.25 : 1.5)
function resize() {
  const [w, h] = [innerWidth, innerHeight]
  camera.aspect = w / h
  // On a portrait screen the vertical view must be wider so that the handlebar is not cut off.
  camera.fov = w < h ? 78 : 66
  camera.updateProjectionMatrix()
  renderer.setPixelRatio(ratio)
  renderer.setSize(w, h, false)
  composer.setPixelRatio(ratio)
  composer.setSize(w, h)
  const k = LOW ? 0.4 : 0.55
  mirrorRT.setSize(Math.round(w * ratio * k), Math.round(h * ratio * k))
  snow.material.uniforms.uPx.value = (h * ratio) / (2 * Math.tan((camera.fov * Math.PI) / 360))
}
addEventListener('resize', resize)

// Bicycle and drone controls
const random = rng(8)
const me = { x: 470, z: -160.6, yaw: Math.PI / 2, v: 0, dx: -1, dz: 0, len: 2, look: 0, pitch: -0.045, lean: 0, y: 1.62, drone: false, auto: null }
if (data.name !== 'pangyo') {
  // Other neighborhoods start from the main road nearest the center.
  const e = net.edges.filter((v) => v.total > 60).sort((a, b) => Math.hypot(...a.pts[0]) - Math.hypot(...b.pts[0]))[0]
  if (!e) throw new Error('There is no road to ride on.')
  const s = net.spot(e, 5, 9, {})
  Object.assign(me, { x: s.x, z: s.z, yaw: Math.atan2(-s.dx, -s.dz) })
}
const held = new Set()
const CONTROL = { ArrowUp: 'KeyW', ArrowDown: 'KeyS', ArrowLeft: 'KeyA', ArrowRight: 'KeyD' }
const show = () => {
  for (const b of document.querySelectorAll('#keys button')) b.classList.toggle('on', held.has(b.dataset.k))
  for (const [id, on] of [['#auto', !!me.auto], ['#drone', me.drone]]) { $(id).classList.toggle('on', on); $(id).setAttribute('aria-pressed', on) }
}
function toggleAuto(on = !me.auto) {
  me.auto = null
  if (on) {
    if (me.drone) toggleDrone(false)
    let best = null
    const s = {}
    for (const e of net.edges) for (let at = 0; at < e.total; at += 4) {
      net.spot(e, at, 9, s)
      const d = Math.hypot(s.x - me.x, s.z - me.z) + (s.dx * me.dx + s.dz * me.dz < 0.3 ? 60 : 0)
      if (!best || d < best.d) best = { d, e, at }
    }
    me.auto = best
  }
  show()
}
function toggleDrone(on = !me.drone) {
  me.drone = on
  me.auto = null
  me.v = 0
  if (on) { me.y = Math.max(me.y, 38); me.pitch = -0.28 } else {
    me.y = 1.62
    me.pitch = -0.045
    // If you come down on a building, move to the nearest road.
    if (world.blocked(me.x, me.z)) {
      let best = null
      const s = {}
      for (const e of net.edges) for (let at = 0; at < e.total; at += 5) { net.spot(e, at, 9, s); const d = Math.hypot(s.x - me.x, s.z - me.z); if (!best || d < best.d) best = { d, ...s } }
      Object.assign(me, { x: best.x, z: best.z })
    }
  }
  me.yaw += me.look
  me.look = 0
  show()
}
addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return
  const k = CONTROL[e.code] ?? e.code
  if (e.repeat) return
  if (k === 'KeyT') toggleAuto()
  else if (k === 'KeyF') toggleDrone()
  else if (/^Key[WASDQE]$/.test(k)) { held.add(k); if (me.auto) toggleAuto(false); show() }
  else return
  e.preventDefault()
})
addEventListener('keyup', (e) => { held.delete(CONTROL[e.code] ?? e.code); show() })
addEventListener('blur', () => { held.clear(); show() })
for (const b of document.querySelectorAll('#keys button')) {
  b.addEventListener('pointerdown', (e) => { b.setPointerCapture(e.pointerId); held.add(b.dataset.k); if (me.auto) toggleAuto(false); show() })
  for (const t of ['pointerup', 'pointercancel']) b.addEventListener(t, () => { held.delete(b.dataset.k); show() })
}
$('#auto').onclick = (e) => { toggleAuto(); e.currentTarget.blur() }
$('#drone').onclick = (e) => { toggleDrone(); e.currentTarget.blur() }
let drag = false
$('#view').addEventListener('pointerdown', (e) => { drag = true; e.target.setPointerCapture(e.pointerId) })
$('#view').addEventListener('pointermove', (e) => {
  if (!drag) return
  const k = 0.0032
  if (me.drone) me.yaw -= e.movementX * k
  else me.look = Math.max(-2.6, Math.min(2.6, me.look - e.movementX * k))
  me.pitch = Math.max(-1.35, Math.min(0.9, me.pitch - e.movementY * k))
})
for (const t of ['pointerup', 'pointercancel']) $('#view').addEventListener(t, () => (drag = false))

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a))
const aim = {}
function drive(dt) {
  const f = (held.has('KeyW') ? 1 : 0) - (held.has('KeyS') ? 1 : 0)
  const s = (held.has('KeyD') ? 1 : 0) - (held.has('KeyA') ? 1 : 0)
  if (me.drone) {
    const up = (held.has('KeyE') ? 1 : 0) - (held.has('KeyQ') ? 1 : 0)
    me.v += (f * 34 - me.v) * Math.min(1, dt * 2.5)
    me.yaw -= s * dt * 1.1
    me.x -= Math.sin(me.yaw) * me.v * dt
    me.z -= Math.cos(me.yaw) * me.v * dt
    me.y = Math.max(3, Math.min(320, me.y + up * 22 * dt))
  } else {
    let turn = -s * 1.15 * Math.min(1, 0.25 + Math.abs(me.v) / 5)
    if (me.auto) {
      const a = me.auto
      const was = net.spot(a.e, a.at, 9, aim)
      // Move the target point forward by the distance ridden.
      const ahead = Math.hypot(was.x - me.x, was.z - me.z)
      if (ahead < 9) a.at += (9 - ahead) + me.v * dt
      if (a.at > a.e.total) {
        const n = net.pick(a.e, random)
        if (n && Math.hypot(...n.pts.at(-1)) < 700) { a.at -= a.e.total; a.e = n } else { toggleAuto(false); return }
      }
      net.spot(a.e, a.at, 9, aim)
      const err = wrap(Math.atan2(-(aim.x - me.x), -(aim.z - me.z)) - me.yaw)
      turn = Math.max(-1.5, Math.min(1.5, err * 2))
      let want = 6.2 - Math.min(3.6, Math.abs(err) * 5)
      for (const c of traffic.cars) {
        const [rx, rz] = [c.x - me.x, c.z - me.z]
        const d = rx * me.dx + rz * me.dz
        if (d > 0 && d < 14 && Math.abs(rx * me.dz - rz * me.dx) < 1.8) want = Math.min(want, Math.max(0, (d - 6) * 0.8))
      }
      me.v += Math.max(-7 * dt, Math.min(2.4 * dt, want - me.v))
    } else {
      if (f > 0) me.v = Math.min(9.2, me.v + 3.1 * dt)
      else if (f < 0) me.v = Math.max(-1.6, me.v - (me.v > 0 ? 8 : 2) * dt)
      else me.v *= Math.exp(-dt * 0.55)
      if (Math.abs(me.v) < 0.05 && !f) me.v = 0
    }
    me.yaw += turn * dt
    me.lean += (turn * Math.min(1, Math.abs(me.v) / 6) * 0.1 - me.lean) * Math.min(1, dt * 5)
    const [nx, nz] = [me.x - Math.sin(me.yaw) * me.v * dt, me.z - Math.cos(me.yaw) * me.v * dt]
    // On touching a wall, slide only along the axis that is not blocked.
    if (!world.blocked(nx, nz)) { me.x = nx; me.z = nz }
    else if (!world.blocked(nx, me.z)) { me.x = nx; me.v *= 0.96 }
    else if (!world.blocked(me.x, nz)) { me.z = nz; me.v *= 0.96 }
    else me.v = 0
    if (!drag && Math.abs(me.v) > 1) me.look *= Math.exp(-dt * 1.6)
  }
  const R = data.radius + 150
  me.x = Math.max(-R, Math.min(R, me.x))
  me.z = Math.max(-R, Math.min(R, me.z))
  me.dx = -Math.sin(me.yaw)
  me.dz = -Math.cos(me.yaw)
}

// Small map
const plan = document.createElement('canvas')
const PS = 1.2
plan.width = plan.height = 1900 * PS
{
  const c = plan.getContext('2d')
  c.scale(PS, PS)
  c.translate(950, 950)
  const path = (pts) => { c.beginPath(); pts.forEach((p, i) => (i ? c.lineTo(...p) : c.moveTo(...p))) }
  c.lineCap = c.lineJoin = 'round'
  for (const a of data.areas) { path(a.ring); c.fillStyle = a.kind === 'water' ? '#2b4a66' : '#2a3a37'; c.fill() }
  for (const r of data.roads) { path(r.pts); c.lineWidth = r.w; c.strokeStyle = '#8f8ba0'; c.stroke() }
  for (const b of data.buildings) { path(b.ring); c.fillStyle = '#4b4860'; c.fill() }
}
const mini = $('#map').getContext('2d')
function drawMap() {
  mini.setTransform(1, 0, 0, 1, 0, 0)
  mini.fillStyle = '#1c1b28'
  mini.fillRect(0, 0, 296, 296)
  mini.translate(148, 148)
  mini.save()
  mini.scale(1.15, 1.15)
  mini.rotate(me.yaw)
  mini.drawImage(plan, (-950 - me.x), (-950 - me.z), 1900, 1900)
  mini.restore()
  mini.fillStyle = '#ff8b2c'
  mini.beginPath()
  mini.moveTo(0, -15)
  mini.lineTo(11, 12)
  mini.lineTo(0, 6)
  mini.lineTo(-11, 12)
  mini.fill()
}
function drawPlace() {
  const { d, seg } = world.road(me.x, me.z)
  $('#place b').textContent = (d < 12 && seg?.road.name) || (data.name === 'pangyo' ? 'Around Pangyo Station' : data.name)
  $('#place span').textContent = me.drone ? `Drone · height ${Math.round(me.y)}m · Q/E to go down and up` : 'Snow · -2°C · drag the screen to look around'
}

const clock = { t: 0, last: performance.now(), n: 0, sum: 0, slow: 0 }
const snapT = (260 / sun.shadow.mapSize.x) * 4
function step(dt) {
  clock.t += dt
  drive(dt)
  traffic.update(dt, me.drone ? null : me)
  people.update(clock.t, dt)
  const bob = me.drone ? 0 : Math.sin(clock.t * 7) * 0.008 * Math.min(1, me.v / 4)
  camera.position.set(me.x, me.y + bob, me.z)
  camera.rotation.set(me.pitch, me.yaw + me.look, me.lean)
  bike.rotation.y = -me.look
  bike.visible = !me.drone
  snow.material.uniforms.uTime.value = sky.material.uniforms.uTime.value = clock.t
  // Move the shadow area in steps so that its edges do not shake.
  const [ax, az] = [me.x + me.dx * 75, me.z + me.dz * 75].map((v) => Math.round(v / snapT) * snapT)
  sun.target.position.set(ax, 0, az)
  sun.position.copy(SUN).multiplyScalar(750).add(sun.target.position)
}
function draw() {
  renderer.info.reset()
  renderer.shadowMap.autoUpdate = true
  renderMirror()
  renderer.shadowMap.autoUpdate = false
  composer.render()
}
function frame(now) {
  requestAnimationFrame(frame)
  const raw = (now - clock.last) / 1000
  clock.last = now
  step(Math.min(raw, 0.05))
  draw()
  clock.sum += raw
  if (++clock.n % 6 === 0) { drawMap(); drawDash(Math.abs(me.v)) }
  if (clock.sum > 0.5) {
    const fps = clock.n / clock.sum
    $('#stat').textContent = `${Math.round(fps)} fps`
    drawPlace()
    // If it stays slow, lower the resolution one step at a time.
    clock.slow = fps < 40 && raw < 0.5 ? clock.slow + 1 : 0
    if (clock.slow > 5 && ratio > 0.7) { ratio *= 0.85; clock.slow = 0; resize() }
    clock.n = clock.sum = 0
  }
}

resize()
// For tests: moves the position and measures the time to draw one frame, waiting until the GPU finishes.
window.city = {
  me, renderer, camera, toggleAuto, toggleDrone, step, draw,
  counts: { buildings: data.buildings.length, signs: signs.total, realSigns: signs.real, ...props.count, cars: traffic.cars.length },
  bench(n = 60) {
    const gl = renderer.getContext()
    const px = new Uint8Array(4)
    const ms = []
    for (let i = 0; i < n; i++) {
      const t = performance.now()
      step(1 / 60)
      draw()
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px)
      ms.push(performance.now() - t)
    }
    ms.sort((a, b) => a - b)
    const ext = gl.getExtension('WEBGL_debug_renderer_info')
    return { median: ms[n >> 1], p95: ms[Math.floor(n * 0.95)], calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, size: renderer.getDrawingBufferSize(new THREE.Vector2()).toArray(), gpu: ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) }
  },
}
step(0)
draw()
$('#load').style.display = 'none'
show()
if (query.has('auto')) toggleAuto(true)
requestAnimationFrame(frame)
