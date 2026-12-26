import { clamp, CURSOR_REST_HEADING_DEG, projectedProgress, samplePath, type CursorPoint } from './path.js'
import {
  HEADING,
  LEAN,
  planCursorMotion,
  POSITION,
  Spring,
  SQUASH_SPRING,
  STRETCH,
  VISIBILITY,
  type CursorMotion,
} from './spring.js'

// The cursor that shows where the agent will press. Ported and trimmed from orca's (MIT) agent-cursor (source: packages/orca-client/NOTICE.md).

export type AgentCursor = {
  /** Moves to layer coordinates. Calls onArrived(n) on arrival. */
  moveTo(target: CursorPoint, n: number): void
  /** A ring spreads from the pressed spot. */
  press(target: CursorPoint): void
  /** Shows or hides it. A hidden cursor appears directly at the next position. */
  setVisible(visible: boolean): void
  destroy(): void
}
type Options = { onArrived(n: number): void; reducedMotion(): boolean }

/** The arrow's tip is at (3, 2) in the 22×24 box. */
const GLYPH =
  'M3 2.6v16.1c0 .6.7.9 1.1.5l3.9-3.6 2.5 5.8c.2.4.6.6 1 .4l2.4-1c.4-.2.6-.6.4-1l-2.5-5.7 5.3-.3c.6 0 .9-.8.4-1.2L4.1 2.1C3.6 1.7 3 2 3 2.6Z'

const PRESS_RING_MS = 450
const HIDDEN_SCALE = 0.4
const HIDDEN_BLUR_PX = 5

const round3 = (value: number): number => Math.round(value * 1000) / 1000
const AGENT_CURSOR_SVG = `<svg width="22" height="24" viewBox="0 0 22 24" aria-hidden="true" focusable="false" style="position:absolute;left:-3px;top:-2px;overflow:visible"><path d="${GLYPH}" fill="var(--agent-cursor-fill)" stroke="var(--agent-cursor-outline)" stroke-width="1.5" stroke-linejoin="round"/></svg>`

function createCursorElement(layer: HTMLElement): {
  cursor: HTMLDivElement
  glyph: HTMLDivElement
} {
  const cursor = document.createElement('div')
  cursor.className = 'agent-cursor'
  const glyph = document.createElement('div')
  glyph.className = 'agent-cursor-glyph'
  glyph.innerHTML = AGENT_CURSOR_SVG
  cursor.appendChild(glyph)
  layer.appendChild(cursor)
  return { cursor, glyph }
}
/** A ring that spreads once from the pressed spot and disappears. */
function playPressRing(layer: HTMLElement, at: CursorPoint, reducedMotion: boolean): void {
  const ring = document.createElement('div')
  ring.className = 'agent-cursor-ring'
  ring.style.translate = `${at.x}px ${at.y}px`
  layer.appendChild(ring)
  const from = { opacity: 0.6, ...(reducedMotion ? {} : { scale: '0.35' }) }
  const to = { opacity: 0, ...(reducedMotion ? {} : { scale: '1.6' }) }
  const moving = ring.animate?.([from, to], { duration: PRESS_RING_MS, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)' })
  if (!moving) return ring.remove()
  moving.onfinish = moving.oncancel = () => ring.remove()
}

/** Emerges from a small, faint cursor, squashes in the direction of travel, and turns toward its heading. */
function writeCursorFrame(
  cursor: HTMLElement,
  frame: {
    point: CursorPoint
    headingDeg: number
    stretch: number
    squash: number
    squashAxisDeg: number
    shown: number
  },
): void {
  const scale = HIDDEN_SCALE + (1 - HIDDEN_SCALE) * frame.shown
  const blur = HIDDEN_BLUR_PX * (1 - frame.shown)
  const parts = [`translate3d(${round3(frame.point.x)}px, ${round3(frame.point.y)}px, 0)`]
  if (Math.abs(frame.squash - 1) > 0.001) {
    parts.push(
      `rotate(${round3(frame.squashAxisDeg)}deg)`,
      `scale(1, ${round3(frame.squash)})`,
      `rotate(${round3(-frame.squashAxisDeg)}deg)`,
    )
  }
  parts.push(
    `rotate(${round3(frame.headingDeg)}deg)`,
    `scale(${round3(frame.stretch * scale)}, ${round3(scale)})`,
    `rotate(${-CURSOR_REST_HEADING_DEG}deg)`,
  )
  cursor.style.transform = parts.join(' ')
  cursor.style.opacity = `${round3(frame.shown)}`
  cursor.style.filter = blur > 0.01 ? `blur(${round3(blur)}px)` : ''
}

const STEP_S = 1 / 240
const MAX_FRAME_S = 1 / 15
const ARRIVED_PX = 0.85
const ARRIVED_SPEED = 12
const WOBBLE_S = 1.41
const WOBBLE_PERIOD_S = 0.66
const WOBBLE_DEG = 12.5
const SQUASH = 0.15
/** On first appearance, counts as arrived after being visible this long. */
const APPEARED_VISIBILITY = 0.9
const IDLE_DIM_DELAY_MS = 1500
const IDLE_OPACITY = '0.5'
/** Creates the cursor inside a layer. The layer must exactly cover the page. Draws only while moving and rests when still. */
export function createAgentCursor(layer: HTMLElement, options: Options): AgentCursor {
  const { cursor, glyph } = createCursorElement(layer)

  const x = new Spring(0, POSITION)
  const y = new Spring(0, POSITION)
  const heading = new Spring(CURSOR_REST_HEADING_DEG, HEADING)
  const stretch = new Spring(1, STRETCH)
  const lean = new Spring(0, LEAN)
  const squash = new Spring(1, SQUASH_SPRING)
  const visibility = new Spring(0, VISIBILITY)
  const springs = [x, y, heading, stretch, lean, squash, visibility]

  let point: CursorPoint = { x: 0, y: 0 }
  let squashAxisDeg = 0
  let motion: CursorMotion | null = null
  let pendingArrival: number | null = null
  let wobbleElapsed: number | null = null
  let frame: number | null = null
  let lastFrameAt = 0
  let idleTimer: ReturnType<typeof setTimeout> | null = null
  let destroyed = false

  const setPosition = (target: CursorPoint): void => {
    x.snap(target.x)
    y.snap(target.y)
    point = { ...target }
  }

  const resetLeanAndSquash = (): void => {
    lean.snap(0)
    squash.snap(1)
    stretch.snap(1)
    squashAxisDeg = 0
  }

  const jumpTo = (target: CursorPoint): void => {
    motion = null
    setPosition(target)
    resetLeanAndSquash()
    heading.snap(CURSOR_REST_HEADING_DEG)
  }

  const clearIdleTimer = (): void => {
    if (idleTimer) {
      clearTimeout(idleTimer)
      idleTimer = null
    }
  }

  const markActive = (): void => {
    clearIdleTimer()
    glyph.style.opacity = '1'
  }

  const arrive = (): void => {
    if (pendingArrival === null) {
      return
    }
    const sequence = pendingArrival
    pendingArrival = null
    wobbleElapsed = options.reducedMotion() ? null : 0
    idleTimer = setTimeout(() => {
      glyph.style.opacity = IDLE_OPACITY
    }, IDLE_DIM_DELAY_MS)
    options.onArrived(sequence)
  }

  const render = (): void => {
    const wobble =
      wobbleElapsed === null
        ? 0
        : WOBBLE_DEG *
          Math.sin((wobbleElapsed / WOBBLE_PERIOD_S) * Math.PI * 2) *
          Math.sin(Math.min(1, wobbleElapsed / WOBBLE_S) * Math.PI)
    writeCursorFrame(cursor, {
      point,
      headingDeg: heading.value + lean.value + wobble,
      stretch: stretch.value,
      squash: squash.value,
      squashAxisDeg,
      shown: clamp(visibility.value, 0, 1),
    })
  }

  const advanceMotion = (dt: number): void => {
    const before = point
    if (!motion) {
      stretch.target = 1
      squash.target = 1
      lean.target = 0
    } else if (motion.mode === 'path') {
      motion.progress.tick(dt)
      const sample = samplePath(motion.path, motion.progress.value)
      x.target = sample.point.x
      y.target = sample.point.y
      heading.aimAngle(sample.heading)
    } else {
      x.target = motion.end.x
      y.target = motion.end.y
      heading.aimAngle(CURSOR_REST_HEADING_DEG)
    }
    x.tick(dt)
    y.tick(dt)
    heading.tick(dt)
    point = { x: x.value, y: y.value }
    if (motion?.mode === 'path') {
      const speed = Math.hypot(point.x - before.x, point.y - before.y) / dt
      stretch.target = clamp(1 - speed / 5500, 0.65, 1)
      const finished = motion.progress.value >= 0.999 && Math.abs(motion.progress.velocity) < 0.01
      if (finished && hasLanded(motion.end)) {
        setPosition(motion.end)
        heading.aimAngle(CURSOR_REST_HEADING_DEG)
        stretch.snap(1)
        motion = null
        arrive()
      }
    } else if (motion?.mode === 'scoot') {
      const travelled = projectedProgress(point, motion.start, motion.end)
      const swing = Math.sin(Math.min(1, travelled) * Math.PI)
      squash.target = 1 - SQUASH * swing
      lean.target = motion.leanDeg * swing
      if (travelled >= 0.999 && hasLanded(motion.end)) {
        setPosition(motion.end)
        resetLeanAndSquash()
        motion = null
        arrive()
      }
    }
    stretch.tick(dt)
    lean.tick(dt)
    squash.tick(dt)
    visibility.tick(dt)
    if (wobbleElapsed !== null) {
      wobbleElapsed += dt
      if (wobbleElapsed >= WOBBLE_S) {
        wobbleElapsed = null
      }
    }
    if (motion === null && pendingArrival !== null && visibility.value >= APPEARED_VISIBILITY) {
      arrive()
    }
  }

  const hasLanded = (end: CursorPoint): boolean =>
    Math.hypot(point.x - end.x, point.y - end.y) <= ARRIVED_PX &&
    Math.abs(x.velocity) <= ARRIVED_SPEED &&
    Math.abs(y.velocity) <= ARRIVED_SPEED

  const isMoving = (): boolean =>
    motion !== null ||
    pendingArrival !== null ||
    wobbleElapsed !== null ||
    springs.some((spring) => !spring.settled() || spring.value !== spring.target)

  const finishHidden = (): void => {
    motion = null
    wobbleElapsed = null
    if (frame !== null) {
      cancelAnimationFrame(frame)
      frame = null
    }
  }

  const loop = (now: number): void => {
    frame = null
    if (destroyed) {
      return
    }
    let remaining = Math.min(MAX_FRAME_S, Math.max(STEP_S, (now - lastFrameAt) / 1000))
    lastFrameAt = now
    while (remaining > 1e-6) {
      advanceMotion(STEP_S)
      remaining -= STEP_S
    }
    render()
    if (visibility.target === 0 && visibility.value === 0 && visibility.settled()) {
      finishHidden()
      return
    }
    if (isMoving()) {
      frame = requestAnimationFrame(loop)
    }
  }

  const start = (): void => {
    if (frame === null && !destroyed) {
      lastFrameAt = performance.now()
      frame = requestAnimationFrame(loop)
    }
  }

  render()

  return {
    moveTo(target, sequence) {
      markActive()
      wobbleElapsed = null
      const hidden = visibility.target === 0 && visibility.value < 0.001
      visibility.target = 1
      if (options.reducedMotion()) {
        jumpTo(target)
        visibility.snap(1)
        pendingArrival = sequence
        render()
        arrive()
        return
      }
      if (hidden) {
        // Appears where it will press instead of flying in from the old position.
        jumpTo(target)
      } else if (motion?.end.x !== target.x || motion.end.y !== target.y) {
        motion = planCursorMotion(point, target, {
          width: layer.clientWidth,
          height: layer.clientHeight,
        })
        x.config = motion?.mode === 'path' ? motion.position : POSITION
        y.config = x.config
        squashAxisDeg = motion?.mode === 'scoot' ? motion.axisDeg : 0
      }
      pendingArrival = sequence
      start()
    },
    press(target) {
      markActive()
      playPressRing(layer, target, options.reducedMotion())
    },
    setVisible(visible) {
      visibility.target = visible ? 1 : 0
      if (!visible) {
        markActive()
        arrive()
      }
      if (options.reducedMotion()) {
        visibility.snap(visibility.target)
        render()
        if (!visible) {
          finishHidden()
        }
        return
      }
      if (!visible && visibility.value === 0 && visibility.settled()) {
        finishHidden()
        return
      }
      start()
    },
    destroy() {
      destroyed = true
      finishHidden()
      clearIdleTimer()
      cursor.remove()
    },
  }
}
