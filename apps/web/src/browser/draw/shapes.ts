// Marks drawn on the page. Ported and trimmed from orca's (MIT) browser-pane/annotate/drawing (source: packages/orca-client/NOTICE.md).
// Positions are CSS px on screen, and the same code draws them on screen and into the image.

export type Point = { x: number; y: number }
export type Box = Point & { width: number; height: number }
export type Shape = { id: number; color: string } & (
  | { kind: 'pen' | 'highlight'; points: Point[]; width: number }
  | { kind: 'arrow' | 'rect' | 'ellipse'; from: Point; to: Point; width: number }
  | { kind: 'text'; at: Point; text: string; size: number }
)
export type Drag = Exclude<Shape, { kind: 'text' }>
export type Tool = Shape['kind'] | 'eraser'

export const TOOLS: Tool[] = ['pen', 'highlight', 'arrow', 'rect', 'ellipse', 'text', 'eraser']
/** These colors stay in the image, so they do not follow the screen's color scheme. */
export const COLORS = ['#ef4444', '#f97316', '#eab308', '#22c55e', '#3b82f6', '#111827', '#ffffff']
export const WIDTHS = [2, 4, 8]
export const TEXT_SIZES = [14, 18, 24, 32, 48]
export const FONT = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif'

const HIGHLIGHT_WIDER = 4
const HIGHLIGHT_ALPHA = 0.35
/** The eraser removes a line within this distance. */
const ERASER = 8
/** Moving less than this is a press, not a drag. A press erases only the topmost one. */
const CLICK_SLOP = 4

const boxOf = (a: Point, b: Point): Box => ({
  x: Math.min(a.x, b.x),
  y: Math.min(a.y, b.y),
  width: Math.abs(a.x - b.x),
  height: Math.abs(a.y - b.y),
})
const inkWidth = (s: Drag) => (s.kind === 'highlight' ? s.width * HIGHLIGHT_WIDER : s.width)

function arrowHead(from: Point, to: Point, width: number): Point[] {
  if (from.x === to.x && from.y === to.y) return []
  const angle = Math.atan2(to.y - from.y, to.x - from.x) + Math.PI
  const size = Math.max(10, width * 3.5)
  const side = (a: number) => ({ x: to.x + size * Math.cos(angle + a), y: to.y + size * Math.sin(angle + a) })
  return [side(-0.45), to, side(0.45)]
}

/** The path a line follows. Rectangles and circles have only outlines. */
function paths(s: Drag): Point[][] {
  if ('points' in s) return [s.points]
  if (s.kind === 'arrow') return [[s.from, s.to], arrowHead(s.from, s.to, s.width)]
  const { x, y, width, height } = boxOf(s.from, s.to)
  if (s.kind === 'rect') return [outline({ x, y, width, height })]
  const n = Math.max(16, Math.ceil((Math.PI * Math.max(width, height)) / 12))
  return [
    Array.from({ length: n + 1 }, (_, i) => {
      const a = (i / n) * 2 * Math.PI
      return { x: x + (width / 2) * (1 + Math.cos(a)), y: y + (height / 2) * (1 + Math.sin(a)) }
    }),
  ]
}
const outline = ({ x, y, width, height }: Box): Point[] => [
  { x, y },
  { x: x + width, y },
  { x: x + width, y: y + height },
  { x, y: y + height },
  { x, y },
]

export function draw(ctx: CanvasRenderingContext2D, shapes: readonly Shape[]): void {
  for (const s of shapes) {
    ctx.save()
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.strokeStyle = s.color
    ctx.fillStyle = s.color
    if (s.kind === 'text') {
      textStyle(ctx, s.size)
      // Adds an outline so it is readable on any background color.
      ctx.strokeStyle = s.color === '#ffffff' ? 'rgba(0,0,0,0.65)' : 'rgba(255,255,255,0.85)'
      ctx.strokeText(s.text, s.at.x, s.at.y)
      ctx.fillText(s.text, s.at.x, s.at.y)
    } else {
      if (s.kind === 'highlight') ctx.globalAlpha = HIGHLIGHT_ALPHA
      ctx.lineWidth = inkWidth(s)
      if (s.kind === 'ellipse') {
        const b = boxOf(s.from, s.to)
        ctx.beginPath()
        ctx.ellipse(b.x + b.width / 2, b.y + b.height / 2, b.width / 2, b.height / 2, 0, 0, Math.PI * 2)
        ctx.stroke()
      } else for (const path of paths(s)) stroke(ctx, path, inkWidth(s))
    }
    ctx.restore()
  }
}
function stroke(ctx: CanvasRenderingContext2D, path: Point[], width: number) {
  const [first, ...rest] = path
  if (!first) return
  ctx.beginPath()
  if (!rest.length) {
    // Makes a single dot visible too.
    ctx.arc(first.x, first.y, Math.max(width / 2, 1), 0, Math.PI * 2)
    return ctx.fill()
  }
  ctx.moveTo(first.x, first.y)
  for (const p of rest) ctx.lineTo(p.x, p.y)
  ctx.stroke()
}
function textStyle(ctx: CanvasRenderingContext2D, size: number) {
  ctx.font = `600 ${size}px ${FONT}`
  ctx.textBaseline = 'top'
  ctx.lineWidth = Math.max(size / 6, 2)
}
/** The area the text really covers. */
export function textBox(ctx: CanvasRenderingContext2D, s: Extract<Shape, { kind: 'text' }>): Box {
  ctx.save()
  textStyle(ctx, s.size)
  const m = ctx.measureText(s.text)
  const halo = ctx.lineWidth
  ctx.restore()
  return {
    x: s.at.x - m.actualBoundingBoxLeft - halo / 2,
    y: s.at.y - m.actualBoundingBoxAscent - halo / 2,
    width: m.actualBoundingBoxLeft + m.actualBoundingBoxRight + halo,
    height: m.actualBoundingBoxAscent + m.actualBoundingBoxDescent + halo,
  }
}

export type Measure = (s: Extract<Shape, { kind: 'text' }>) => Box | undefined

/** Whether an eraser moving from a to b touches it. */
function touches(s: Shape, a: Point, b: Point, measure: Measure): boolean {
  if (s.kind !== 'text') return paths(s).some((p) => distance(a, b, p) <= inkWidth(s) / 2 + ERASER)
  const box = measure(s)
  if (!box) return false
  const inside = a.x >= box.x && a.x <= box.x + box.width && a.y >= box.y && a.y <= box.y + box.height
  return inside || distance(a, b, outline(box)) <= ERASER
}
function distance(a: Point, b: Point, path: Point[]): number {
  if (path.length === 1) return toSegment(path[0]!, a, b)
  let min = Infinity
  for (let i = 1; i < path.length; i++) {
    const [c, d] = [path[i - 1]!, path[i]!]
    if (cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0) return 0
    min = Math.min(min, toSegment(a, c, d), toSegment(b, c, d), toSegment(c, a, b), toSegment(d, a, b))
  }
  return min
}
const cross = (o: Point, a: Point, b: Point) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
function toSegment(p: Point, a: Point, b: Point): number {
  const [dx, dy] = [b.x - a.x, b.y - a.y]
  const len = dx * dx + dy * dy
  const t = len ? Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len)) : 0
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy)
}

/** The drawing and the current action. Undo restores the whole list. */
export type Drawing = {
  shapes: Shape[]
  past: Shape[][]
  future: Shape[][]
  /** Accepts only the finger pressed first. */
  hold?:
    | { pointer: number; shape: Drag }
    | { pointer: number; start: Point; last: Point; dragging: boolean; erased: ReadonlySet<number> }
}
export const EMPTY: Drawing = { shapes: [], past: [], future: [] }

const set = (d: Drawing, shapes: Shape[]): Drawing => ({ shapes, past: [...d.past, d.shapes], future: [] })
export const add = (d: Drawing, s: Shape): Drawing => set(d, [...d.shapes, s])
export const clear = (d: Drawing): Drawing => (d.shapes.length ? set(d, []) : d)
export function undo(d: Drawing): Drawing {
  // If something is being drawn, removes that first.
  if (d.hold) return { shapes: d.shapes, past: d.past, future: d.future }
  const prev = d.past.at(-1)
  return prev ? { shapes: prev, past: d.past.slice(0, -1), future: [d.shapes, ...d.future] } : d
}
export function redo(d: Drawing): Drawing {
  const next = d.future[0]
  return next ? { shapes: next, past: [...d.past, d.shapes], future: d.future.slice(1) } : d
}
/** What to show on screen now. Leaves out what is being erased. */
export const visible = ({ shapes, hold }: Drawing): Shape[] =>
  hold && 'erased' in hold ? shapes.filter((s) => !hold.erased.has(s.id)) : shapes

export function press(d: Drawing, pointer: number, what: Drag | Point, measure: Measure): Drawing {
  // If the same finger presses again, its release was missed.
  if (d.hold?.pointer === pointer) d = release(d, pointer)
  if (d.hold) return d
  if ('kind' in what) return { ...d, hold: { pointer, shape: what } }
  const top = d.shapes.findLast((s) => touches(s, what, what, measure))
  return { ...d, hold: { pointer, start: what, last: what, dragging: false, erased: new Set(top ? [top.id] : []) } }
}
export function move(d: Drawing, pointer: number, to: Point, measure: Measure): Drawing {
  const { hold } = d
  if (hold?.pointer !== pointer) return d
  if ('shape' in hold) {
    const s = hold.shape
    return { ...d, hold: { pointer, shape: 'points' in s ? { ...s, points: [...s.points, to] } : { ...s, to } } }
  }
  if (!hold.dragging && Math.hypot(to.x - hold.start.x, to.y - hold.start.y) < CLICK_SLOP) return d
  // Fast strokes give sparse moves, so the whole traveled path is checked.
  const hit = d.shapes.filter((s) => !hold.erased.has(s.id) && touches(s, hold.last, to, measure)).map((s) => s.id)
  return {
    ...d,
    hold: { ...hold, dragging: true, last: to, erased: hit.length ? new Set([...hold.erased, ...hit]) : hold.erased },
  }
}
export function release(d: Drawing, pointer: number): Drawing {
  const { hold, ...rest } = d
  if (hold?.pointer !== pointer) return d
  if ('shape' in hold) {
    const s = hold.shape
    const empty = 'from' in s && s.from.x === s.to.x && s.from.y === s.to.y
    return empty ? rest : add(rest, s)
  }
  const left = visible(d)
  return left.length === d.shapes.length ? rest : set(rest, left)
}
export function cancel(d: Drawing, pointer: number): Drawing {
  const { hold, ...rest } = d
  return hold?.pointer === pointer ? rest : d
}

/** Images larger than this are scaled down. */
const MAX_PIXELS = 16_000_000
/** Lays the marks over the background image and makes a PNG (base64). */
export function compose(image: HTMLImageElement, size: { width: number; height: number }, shapes: Shape[]): string {
  const scale = Math.min(window.devicePixelRatio || 1, 4, Math.sqrt(MAX_PIXELS / (size.width * size.height)))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.floor(size.width * scale))
  canvas.height = Math.max(1, Math.floor(size.height * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx) return ''
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
  ctx.scale(scale, scale)
  draw(ctx, shapes)
  return canvas.toDataURL('image/png').split(',')[1] ?? ''
}
