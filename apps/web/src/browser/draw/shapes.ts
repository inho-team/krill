// 페이지 위에 그린 표시. orca(MIT)의 browser-pane/annotate/drawing을 옮겨 줄였다(출처: packages/orca-client/NOTICE.md).
// 자리는 화면의 CSS px이고, 화면에 보일 때와 그림으로 만들 때 같은 코드로 그린다.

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
/** 그림에 남는 색이라 화면의 색 구성을 따르지 않는다. */
export const COLORS = ['#ef4444', '#f97316', '#eab308', '#22c55e', '#3b82f6', '#111827', '#ffffff']
export const WIDTHS = [2, 4, 8]
export const TEXT_SIZES = [14, 18, 24, 32, 48]
export const FONT = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif'

const HIGHLIGHT_WIDER = 4
const HIGHLIGHT_ALPHA = 0.35
/** 지우개가 선에서 이만큼 안에 들면 지운다. */
const ERASER = 8
/** 이보다 적게 움직이면 끈 것이 아니라 누른 것이다. 누르면 맨 위의 하나만 지운다. */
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

/** 선이 지나는 길. 네모와 동그라미는 테두리만 있다. */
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
      // 바탕이 어떤 색이어도 읽히게 둘레를 두른다.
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
    // 한 번 찍은 점도 보이게 한다.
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
/** 글이 실제로 덮는 자리. */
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

/** a에서 b로 지나간 지우개가 닿는지. */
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

/** 그림과 지금 하는 동작. 되돌리기는 목록 전체를 되돌린다. */
export type Drawing = {
  shapes: Shape[]
  past: Shape[][]
  future: Shape[][]
  /** 먼저 누른 손가락 하나만 받는다. */
  hold?:
    | { pointer: number; shape: Drag }
    | { pointer: number; start: Point; last: Point; dragging: boolean; erased: ReadonlySet<number> }
}
export const EMPTY: Drawing = { shapes: [], past: [], future: [] }

const set = (d: Drawing, shapes: Shape[]): Drawing => ({ shapes, past: [...d.past, d.shapes], future: [] })
export const add = (d: Drawing, s: Shape): Drawing => set(d, [...d.shapes, s])
export const clear = (d: Drawing): Drawing => (d.shapes.length ? set(d, []) : d)
export function undo(d: Drawing): Drawing {
  // 그리던 것이 있으면 그것부터 없앤다.
  if (d.hold) return { shapes: d.shapes, past: d.past, future: d.future }
  const prev = d.past.at(-1)
  return prev ? { shapes: prev, past: d.past.slice(0, -1), future: [d.shapes, ...d.future] } : d
}
export function redo(d: Drawing): Drawing {
  const next = d.future[0]
  return next ? { shapes: next, past: [...d.past, d.shapes], future: d.future.slice(1) } : d
}
/** 지금 화면에 보일 것. 지우는 중인 것은 뺀다. */
export const visible = ({ shapes, hold }: Drawing): Shape[] =>
  hold && 'erased' in hold ? shapes.filter((s) => !hold.erased.has(s.id)) : shapes

export function press(d: Drawing, pointer: number, what: Drag | Point, measure: Measure): Drawing {
  // 같은 손가락이 다시 눌렀으면 뗀 것을 놓친 것이다.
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
  // 빠르게 지나가면 움직임이 드문드문 오므로 지나온 길 전체를 본다.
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

/** 이보다 큰 그림은 줄인다. */
const MAX_PIXELS = 16_000_000
/** 바탕 그림에 표시를 얹어 PNG(base64)로 만든다. */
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
