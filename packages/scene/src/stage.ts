// Camera, light, the wet-road mirror and screen effects. Responsible for drawing one frame.
import * as THREE from 'three'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { mirror } from './ground-material.js'
import { bakeEnv, installFog, makeSky, SUN } from './sky.js'

const SHADOW_M = 260

const grade = {
  uniforms: { tDiffuse: { value: null } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }',
  fragmentShader: `varying vec2 vUv; uniform sampler2D tDiffuse; void main(){ vec3 c=texture2D(tDiffuse,vUv).rgb; vec2 p=vUv-.5;
    float l=dot(c,vec3(.3,.6,.1)); c=mix(vec3(l),c,1.08); c+=mix(vec3(.018,.008,.035),vec3(0.),smoothstep(0.,.45,l));
    c*=1.-dot(p,p)*.55; c+=(fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453)-.5)/255.; gl_FragColor=vec4(c,1.); }`,
}

export class Stage {
  readonly renderer: THREE.WebGLRenderer
  readonly scene = new THREE.Scene()
  readonly camera = new THREE.PerspectiveCamera(66, 1, 0.12, 3500)
  readonly sky = makeSky()
  readonly sun = new THREE.DirectionalLight(0xff9550, 5.2)
  /** Things not reflected in the mirror (ground, snow, handlebar). */
  readonly unmirrored: THREE.Object3D[] = []
  /** Called before drawing the mirror and before drawing the main screen. */
  onPass: (mirror: boolean) => void = () => {}
  private readonly composer: EffectComposer
  private readonly mirrorCamera = new THREE.PerspectiveCamera()
  private readonly mirrorTarget = new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType })
  private ratio: number

  constructor(
    canvas: HTMLCanvasElement,
    private readonly low: boolean,
  ) {
    installFog()
    this.ratio = Math.min(devicePixelRatio, low ? 1.25 : 1.5)
    const r = new THREE.WebGLRenderer({ canvas, powerPreference: 'high-performance' })
    r.toneMapping = THREE.ACESFilmicToneMapping
    r.toneMappingExposure = 1.12
    r.shadowMap.enabled = true
    r.shadowMap.type = THREE.PCFShadowMap
    r.info.autoReset = false
    this.renderer = r
    mirror.tMirror.value = this.mirrorTarget.texture

    const { scene, camera, sky, sun } = this
    scene.fog = new THREE.FogExp2(0x5a4456, 0.00155)
    camera.rotation.order = 'YXZ'
    scene.add(camera, sky)
    scene.environment = bakeEnv(r, sky)
    scene.environmentIntensity = 0.75
    scene.add(new THREE.HemisphereLight(0x8d86b5, 0x4a3a3e, 0.55))
    sun.castShadow = true
    sun.shadow.mapSize.setScalar(low ? 1536 : 3072)
    const half = SHADOW_M / 2
    Object.assign(sun.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: 1, far: 1500 })
    sun.shadow.bias = -0.0006
    sun.shadow.normalBias = 0.12
    scene.add(sun, sun.target)

    const target = new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType, samples: low ? 2 : 4 })
    this.composer = new EffectComposer(r, target)
    this.composer.addPass(new RenderPass(scene, camera))
    this.composer.addPass(new UnrealBloomPass(new THREE.Vector2(16, 16), 0.3, 0.55, 1.15))
    this.composer.addPass(new OutputPass())
    this.composer.addPass(new ShaderPass(grade))
  }

  /** How many pixels 1m takes up at a distance of 1m. Used to set the size of snowflakes. */
  pixelsPerMeter = 1

  resize(): void {
    const w = Math.max(1, innerWidth)
    const h = Math.max(1, innerHeight)
    const { camera, ratio } = this
    camera.aspect = w / h
    // A portrait screen needs a wider vertical view so that the handlebar is not cut off.
    camera.fov = w < h ? 78 : 66
    camera.updateProjectionMatrix()
    this.renderer.setPixelRatio(ratio)
    this.renderer.setSize(w, h, false)
    this.composer.setPixelRatio(ratio)
    this.composer.setSize(w, h)
    const k = ratio * (this.low ? 0.4 : 0.55)
    this.mirrorTarget.setSize(Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)))
    this.pixelsPerMeter = (h * ratio) / (2 * Math.tan((camera.fov * Math.PI) / 360))
  }

  /** If it stays slow, lowers the resolution by one step. false if it cannot go lower. */
  coarser(): boolean {
    if (this.ratio <= 0.7) return false
    this.ratio *= 0.85
    this.resize()
    return true
  }

  /** Moves the shadow area in coarse steps so that its edges do not flicker. */
  lightAt(x: number, z: number): void {
    const step = (SHADOW_M / this.sun.shadow.mapSize.x) * 4
    this.sun.target.position.set(Math.round(x / step) * step, 0, Math.round(z / step) * step)
    this.sun.position.copy(SUN).multiplyScalar(750).add(this.sun.target.position)
  }

  draw(): void {
    const { renderer } = this
    renderer.info.reset()
    renderer.shadowMap.autoUpdate = true
    this.drawMirror()
    // The shadows were already made when drawing the mirror.
    renderer.shadowMap.autoUpdate = false
    this.onPass(false)
    this.composer.render()
  }

  /** Draws the scene to reflect on the wet road once more, flipped about the ground. */
  private drawMirror(): void {
    const { camera, mirrorCamera: m, renderer } = this
    camera.updateMatrixWorld()
    const at = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld)
    const ahead = new THREE.Vector3(0, 0, -1).transformDirection(camera.matrixWorld).add(at)
    const up = new THREE.Vector3(0, 1, 0).transformDirection(camera.matrixWorld)
    m.position.set(at.x, -at.y, at.z)
    m.up.set(-up.x, up.y, -up.z)
    m.lookAt(ahead.x, -ahead.y, ahead.z)
    m.projectionMatrix.copy(camera.projectionMatrix)
    m.projectionMatrixInverse.copy(camera.projectionMatrixInverse)
    m.updateMatrixWorld()
    mirror.uMirrorM.value
      .set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
      .multiply(m.projectionMatrix)
      .multiply(m.matrixWorldInverse)
    const shown = this.unmirrored.filter((o) => o.visible)
    for (const o of shown) o.visible = false
    this.onPass(true)
    renderer.setRenderTarget(this.mirrorTarget)
    renderer.clear()
    renderer.render(this.scene, m)
    renderer.setRenderTarget(null)
    for (const o of shown) o.visible = true
  }
}
