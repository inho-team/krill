import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { useI18n } from '../../i18n/index.js'
import {
  add,
  cancel,
  clear,
  COLORS,
  compose,
  draw,
  EMPTY,
  FONT,
  move,
  press,
  redo,
  release,
  TEXT_SIZES,
  textBox,
  TOOLS,
  undo,
  visible,
  WIDTHS,
  type Measure,
  type Point,
  type Tool,
} from './shapes.js'

let seq = 0

/** Draws over a frozen screen. Carries the marker that detaches the page, like a menu (data-over-page), and fills the page's place. */
export function DrawOverlay(p: {
  image: string
  onDone(png: string): void
  onCopy(png: string): void
  onCancel(): void
}) {
  const { t } = useI18n()
  const [d, setD] = useState(EMPTY)
  const [tool, setTool] = useState<Tool>('pen')
  const [color, setColor] = useState(COLORS[0]!)
  const [width, setWidth] = useState(4)
  const [text, setText] = useState(18)
  const [typing, setTyping] = useState<Point>()
  /** The size at which the image is laid out. An emulated screen is narrower than the pane. */
  const [size, setSize] = useState({ width: 0, height: 0 })
  const root = useRef<HTMLDivElement>(null)
  const image = useRef<HTMLImageElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)

  const fit = () => {
    const box = root.current?.getBoundingClientRect()
    const { naturalWidth: w = 0, naturalHeight: h = 0 } = image.current ?? {}
    if (!box || !w || !h) return
    const k = Math.min(box.width / w, box.height / h)
    setSize({ width: Math.floor(w * k), height: Math.floor(h * k) })
  }
  useEffect(() => {
    const watch = new ResizeObserver(fit)
    if (root.current) watch.observe(root.current)
    return () => watch.disconnect()
  }, [])

  useEffect(() => {
    const el = canvas.current
    const scale = Math.min(window.devicePixelRatio || 1, 4)
    const id = requestAnimationFrame(() => {
      const ctx = el?.getContext('2d')
      if (!el || !ctx) return
      el.width = size.width * scale
      el.height = size.height * scale
      ctx.scale(scale, scale)
      draw(ctx, visible(d))
      if (d.hold && 'shape' in d.hold) draw(ctx, [d.hold.shape])
    })
    return () => cancelAnimationFrame(id)
  }, [d, size])

  const latest = useRef({ typing, cancel: p.onCancel })
  useEffect(() => {
    latest.current = { typing, cancel: p.onCancel }
  })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Esc and Enter that end a composition belong to the input method.
      if (e.isComposing) return
      if (e.key === 'Escape') {
        e.preventDefault()
        if (latest.current.typing) setTyping(undefined)
        else latest.current.cancel()
      } else if ((e.metaKey || e.ctrlKey) && !e.altKey && e.code === 'KeyZ' && !latest.current.typing) {
        e.preventDefault()
        setD(e.shiftKey ? redo : undo)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const measure: Measure = (s) => {
    const ctx = canvas.current?.getContext('2d')
    return ctx ? textBox(ctx, s) : undefined
  }
  const at = (e: PointerEvent): Point => {
    const b = canvas.current!.getBoundingClientRect()
    return { x: e.clientX - b.left, y: e.clientY - b.top }
  }
  const down = (e: PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return
    const point = at(e)
    const id = ++seq
    if (tool === 'text') {
      // If text was being typed, this press is used to finish it.
      if (!typing) {
        e.preventDefault()
        setTyping(point)
      }
      return
    }
    e.currentTarget.setPointerCapture?.(e.pointerId)
    const what =
      tool === 'eraser'
        ? point
        : tool === 'pen' || tool === 'highlight'
          ? { id, kind: tool, color, width, points: [point] }
          : { id, kind: tool, color, width, from: point, to: point }
    setD((x) => press(x, e.pointerId, what, measure))
  }
  const write = (value: string) => {
    const point = typing
    setTyping(undefined)
    if (point && value.trim())
      setD((x) => add(x, { id: ++seq, kind: 'text', color, at: point, text: value.trim(), size: text }))
  }
  const shapes = visible(d)
  const png = () => (image.current ? compose(image.current, size, shapes) : '')
  const ready = shapes.length > 0 && size.width > 0
  const pressed = (on: boolean) => ({ type: 'button' as const, 'aria-pressed': on })

  return (
    <div ref={root} data-over-page className="browser-draw" role="group" aria-label={t('draw.title')}>
      <div style={{ position: 'relative', ...size }}>
        <img ref={image} alt="" src={p.image} draggable={false} onLoad={fit} />
        <canvas
          ref={canvas}
          onPointerDown={down}
          onPointerMove={(e) => {
            const point = at(e)
            setD((x) => move(x, e.pointerId, point, measure))
          }}
          onPointerUp={(e) => setD((x) => release(x, e.pointerId))}
          onLostPointerCapture={(e) => setD((x) => release(x, e.pointerId))}
          onPointerCancel={(e) => setD((x) => cancel(x, e.pointerId))}
        />
        {typing && (
          <input
            autoFocus
            key={`${typing.x},${typing.y}`}
            aria-label={t('draw.textInput')}
            onBlur={(e) => write(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) write(e.currentTarget.value)
            }}
            style={{ left: typing.x, top: typing.y, color, fontSize: text, fontFamily: FONT }}
          />
        )}
      </div>
      <div className="tools" role="toolbar" aria-label={t('draw.title')}>
        {TOOLS.map((x) => (
          <button key={x} {...pressed(tool === x)} onClick={() => setTool(x)}>
            {t(`draw.${x}`)}
          </button>
        ))}
        <i />
        {COLORS.map((c, i) => (
          <button
            key={c}
            {...pressed(color === c)}
            className="color"
            aria-label={t('draw.color', { n: i + 1 })}
            onClick={() => setColor(c)}
          >
            <span style={{ background: c }} />
          </button>
        ))}
        <i />
        <select
          aria-label={t(tool === 'text' ? 'draw.size' : 'draw.width')}
          value={tool === 'text' ? text : width}
          onChange={(e) => (tool === 'text' ? setText : setWidth)(Number(e.target.value))}
        >
          {(tool === 'text' ? TEXT_SIZES : WIDTHS).map((n) => (
            <option key={n} value={n}>
              {n}px
            </option>
          ))}
        </select>
        <button type="button" disabled={!d.past.length && !d.hold} onClick={() => setD(undo)}>
          {t('draw.undo')}
        </button>
        <button type="button" disabled={!d.future.length} onClick={() => setD(redo)}>
          {t('draw.redo')}
        </button>
        <button type="button" disabled={!shapes.length} onClick={() => setD(clear)}>
          {t('draw.clear')}
        </button>
        <i />
        <button type="button" onClick={p.onCancel}>
          {t('member.cancel')}
        </button>
        <button type="button" disabled={!ready} onClick={() => p.onCopy(png())}>
          {t('draw.copy')}
        </button>
        <button type="button" className="go" disabled={!ready} onClick={() => p.onDone(png())}>
          {t('draw.done')}
        </button>
      </div>
    </div>
  )
}
