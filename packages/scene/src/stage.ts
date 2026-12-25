// 카메라, 빛, 젖은 길의 거울, 화면 효과. 한 장을 그리는 일을 맡는다.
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
  /** 거울에 비치지 않는 것(땅, 눈, 핸들). */
  readonly unmirrored: THREE.Object3D[] = []
  /** 거울을 그리기 전과 본 화면을 그리기 전에 부른다. */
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

  /** 눈송이의 크기를 정할 때 쓰는, 1m 앞의 1m가 차지하는 화소 수. */
  pixelsPerMeter = 1

  resize(): void {
    const w = Math.max(1, innerWidth)
    const h = Math.max(1, innerHeight)
    const { camera, ratio } = this
    camera.aspect = w / h
    // 세로 화면에서는 위아래로 더 넓게 봐야 핸들이 잘리지 않는다.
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

  /** 계속 느리면 해상도를 한 단계 낮춘다. 더 낮출 수 없으면 false. */
  coarser(): boolean {
    if (this.ratio <= 0.7) return false
    this.ratio *= 0.85
    this.resize()
    return true
  }

  /** 그림자 영역을 띄엄띄엄 옮겨 가장자리가 떨리지 않게 한다. */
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
    // 그림자는 거울을 그릴 때 이미 만들었다.
    renderer.shadowMap.autoUpdate = false
    this.onPass(false)
    this.composer.render()
  }

  /** 젖은 길에 비칠 장면을 땅을 기준으로 뒤집어 한 번 더 그린다. */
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
