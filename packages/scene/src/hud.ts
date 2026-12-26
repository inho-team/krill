// The name, small map, control buttons and credits on top of the screen.
import type { Ride } from './ride.js'
import type { P2, PlaceData } from './types.js'
import type { World } from './world.js'

const TEXT = {
  ko: {
    auto: '자동 주행 (T)',
    drone: '드론 (F)',
    drag: '화면을 끌면 둘러보기',
    fly: 'Q/E로 오르내리기',
    up: '높이',
    keys: ['앞으로', '왼쪽', '뒤로', '오른쪽'],
  },
  en: {
    auto: 'Auto ride (T)',
    drone: 'Drone (F)',
    drag: 'Drag to look around',
    fly: 'Q/E to move up and down',
    up: 'Height',
    keys: ['Forward', 'Left', 'Back', 'Right'],
  },
}
const CSS = `
body{color:#fff;font:14px/1.5 "Pretendard","Apple SD Gothic Neo","Noto Sans KR",system-ui,sans-serif;word-break:keep-all}
#view{position:fixed;inset:0;width:100%;height:100%;touch-action:none;cursor:grab;outline:none}
.hud{position:fixed;z-index:2;text-shadow:0 1px 6px #0009;user-select:none;-webkit-user-select:none}
#place{left:20px;top:16px;pointer-events:none;max-width:60%}#place b{display:block;font-size:20px;line-height:1.3}
#map{right:20px;top:16px;width:132px;height:132px;border-radius:50%;border:2px solid #ffffffb0;background:#1c1b28}
#keys{left:20px;bottom:20px;display:grid;grid-template-columns:repeat(3,48px);gap:6px}
.hud button{height:44px;border:1px solid #ffffff60;background:#15131fb0;color:#fff;font:600 14px/1 inherit;font-family:inherit;border-radius:8px;padding:0 14px;touch-action:none}
#keys button{padding:0;font-size:16px;font-weight:700}#keys [data-k=KeyW]{grid-column:2}#keys [data-k=KeyA]{grid-column:1}
#keys button.on{background:#ff8b2c;border-color:#ffd2a6}#menu{right:20px;bottom:36px;display:flex;gap:6px}#menu button.on{background:#fff;color:#1b1826}
.hud button:focus-visible{outline:3px solid #ffb36b;outline-offset:2px}
#credit{right:20px;left:20px;bottom:10px;font-size:11px;text-align:right;pointer-events:none}
.shot #keys,.shot #menu,.shot #map,.shot #place{display:none}
@media(max-width:640px){#map{width:92px;height:92px;right:12px;top:12px}#place{left:12px;top:12px}#keys{left:12px;bottom:36px}#menu{right:12px;flex-direction:column}#credit{right:12px;left:12px}}
`
const MAP_PX = 264
const PLAN_SCALE = 1.2

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, id = '', text = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag)
  if (id) e.id = id
  if (id && tag !== 'button') e.className = 'hud'
  e.textContent = text
  return e
}

export class Hud {
  readonly canvas: HTMLCanvasElement
  /** Keys being held down. */
  readonly held = new Set<string>()
  looking = false
  private readonly name = el('b')
  private readonly note = el('span')
  private readonly map = el('canvas', 'map')
  private readonly plan: HTMLCanvasElement | null
  private readonly auto: HTMLButtonElement
  private readonly drone: HTMLButtonElement
  private readonly keys: HTMLButtonElement[]
  private readonly text: (typeof TEXT)['ko']

  constructor(
    private readonly o: {
      title: string
      credits: string[]
      lang: 'ko' | 'en'
      shot: boolean
      world: World
      onLeave(): void
    },
  ) {
    this.text = TEXT[o.lang]
    document.documentElement.lang = o.lang
    document.body.classList.toggle('shot', o.shot)
    const style = document.createElement('style')
    style.textContent = CSS
    this.canvas = el('canvas', 'view')
    this.canvas.className = ''
    this.canvas.tabIndex = 0
    this.canvas.setAttribute('aria-label', o.title)
    const place = el('div', 'place')
    place.append(this.name, this.note)
    this.map.width = this.map.height = MAP_PX
    this.plan = o.world.data.roads.length ? drawPlan(o.world.data) : null
    this.map.hidden = !this.plan
    const keys = el('div', 'keys')
    this.keys = ['W', 'A', 'S', 'D'].map((k, i) => {
      const b = el('button', '', k)
      b.dataset.k = `Key${k}`
      b.setAttribute('aria-label', this.text.keys[i]!)
      return b
    })
    keys.append(...this.keys)
    const menu = el('div', 'menu')
    this.auto = el('button', '', this.text.auto)
    this.drone = el('button', '', this.text.drone)
    menu.append(this.auto, this.drone)
    this.auto.hidden = !this.plan
    document.head.append(style)
    document.body.append(this.canvas, place, this.map, keys, menu, el('div', 'credit', o.credits.join(' · ')))
  }

  /** Connects the keyboard, buttons and dragging. */
  bind(ride: Ride): void {
    const arrows: Record<string, string> = { ArrowUp: 'KeyW', ArrowDown: 'KeyS', ArrowLeft: 'KeyA', ArrowRight: 'KeyD' }
    const press = (k: string) => {
      this.held.add(k)
      if (ride.auto) ride.setAuto(false)
      this.sync(ride)
    }
    const release = (k?: string) => {
      if (k) this.held.delete(k)
      else this.held.clear()
      this.sync(ride)
    }
    const toggle = (what: 'auto' | 'drone') => {
      if (what === 'auto') ride.setAuto(!ride.auto)
      else ride.setDrone(!ride.drone)
      this.sync(ride)
    }
    addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return
      const k = arrows[e.code] ?? e.code
      if (k === 'Escape') {
        release()
        return this.o.onLeave()
      }
      if (k === 'KeyT') toggle('auto')
      else if (k === 'KeyF') toggle('drone')
      else if (/^Key[WASDQE]$/.test(k)) press(k)
      else return
      e.preventDefault()
    })
    addEventListener('keyup', (e) => release(arrows[e.code] ?? e.code))
    addEventListener('blur', () => release())
    for (const b of this.keys) {
      b.addEventListener('pointerdown', (e) => {
        b.setPointerCapture(e.pointerId)
        press(b.dataset.k!)
      })
      for (const end of ['pointerup', 'pointercancel']) b.addEventListener(end, () => release(b.dataset.k))
    }
    this.auto.onclick = () => toggle('auto')
    this.drone.onclick = () => toggle('drone')
    const c = this.canvas
    c.addEventListener('pointerdown', (e) => {
      this.looking = true
      c.setPointerCapture(e.pointerId)
    })
    c.addEventListener('pointermove', (e) => this.looking && ride.turn(e.movementX, e.movementY))
    for (const end of ['pointerup', 'pointercancel']) c.addEventListener(end, () => (this.looking = false))
    this.sync(ride)
  }

  sync(ride: Ride): void {
    for (const b of this.keys) b.classList.toggle('on', this.held.has(b.dataset.k!))
    for (const [b, on] of [
      [this.auto, ride.auto],
      [this.drone, ride.drone],
    ] as const) {
      b.classList.toggle('on', on)
      b.setAttribute('aria-pressed', String(on))
    }
  }

  drawPlace(ride: Ride): void {
    const { d, seg } = this.o.world.road(ride.x, ride.z)
    this.name.textContent = (d < 12 && seg?.road.name) || this.o.title
    this.note.textContent = ride.drone ? `${this.text.up} ${Math.round(ride.y)}m · ${this.text.fly}` : this.text.drag
    this.sync(ride)
  }

  drawMap(ride: Ride): void {
    if (!this.plan) return
    const c = this.map.getContext('2d')!
    const mid = MAP_PX / 2
    const half = this.plan.width / PLAN_SCALE / 2
    c.setTransform(1, 0, 0, 1, 0, 0)
    c.fillStyle = '#1c1b28'
    c.fillRect(0, 0, MAP_PX, MAP_PX)
    c.translate(mid, mid)
    c.save()
    c.scale(1.15, 1.15)
    c.rotate(ride.yaw)
    c.drawImage(this.plan, -half - ride.x, -half - ride.z, half * 2, half * 2)
    c.restore()
    c.fillStyle = '#ff8b2c'
    c.beginPath()
    for (const [x, y] of [
      [0, -15],
      [11, 12],
      [0, 6],
      [-11, 12],
    ])
      c.lineTo(x, y)
    c.fill()
  }
}

function drawPlan(data: PlaceData): HTMLCanvasElement {
  const plan = document.createElement('canvas')
  const half = data.radius + 300
  plan.width = plan.height = half * 2 * PLAN_SCALE
  const c = plan.getContext('2d')!
  c.scale(PLAN_SCALE, PLAN_SCALE)
  c.translate(half, half)
  c.lineCap = c.lineJoin = 'round'
  const path = (pts: P2[]) => {
    c.beginPath()
    for (const [x, z] of pts) c.lineTo(x, z)
  }
  for (const a of data.areas) {
    path(a.ring)
    c.fillStyle = a.kind === 'water' ? '#2b4a66' : '#2a3a37'
    c.fill()
  }
  for (const r of data.roads) {
    path(r.pts)
    c.lineWidth = r.w
    c.strokeStyle = '#8f8ba0'
    c.stroke()
  }
  for (const b of data.buildings) {
    path(b.ring)
    c.fillStyle = '#4b4860'
    c.fill()
  }
  return plan
}
