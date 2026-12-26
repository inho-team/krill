import type { Gallery } from './image-gallery.js'
import type { AgentImage, AgentVisual } from '@pitter/protocol'
import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { UI_FONT } from '../theme/fonts.js'
import { useEscape } from '../theme/useEscape.js'
import { useI18n } from '../i18n/index.js'
import { CloseIcon, ExpandIcon, RefreshIcon } from '../theme/icons.js'
import { VisualFrame, type VisualPage } from './VisualFrame.js'

/** How to read an image. The caller knows the device and session. */
export type VisualSource = {
  viewImage?(gallery: Gallery): void
  read?(file: string, lang: 'ko' | 'en', signal: AbortSignal): Promise<AgentVisual>
  /** An image attached to a message. */
  image?(itemId: string, index: number, signal: AbortSignal): Promise<AgentImage>
  /** The element that scrolls the conversation. Images far from it are unloaded. */
  scroller?: RefObject<HTMLElement | null>
}

type State =
  | { kind: 'loading' }
  | { kind: 'ready'; visual: VisualPage; turn: number }
  | { kind: 'reason'; reason: 'missing' | 'unreadable' | 'unsupported' | 'failed' }

const FIRST_HEIGHT = 160

/** Whether the image is near the viewport (800px above or below). Keeps frames from piling up in a long chat. */
export function useNear(
  ref: RefObject<HTMLElement | null>,
  scroller: RefObject<HTMLElement | null> | undefined,
): boolean {
  const [near, setNear] = useState(typeof IntersectionObserver !== 'function')
  useEffect(() => {
    if (!ref.current || typeof IntersectionObserver !== 'function') return
    const observer = new IntersectionObserver(
      (entries) => {
        const e = entries.at(-1)!
        // A hidden tab makes the size 0. That does not mean it moved away.
        if (e.boundingClientRect.width > 0) setNear(e.isIntersecting)
      },
      { root: scroller?.current ?? null, rootMargin: '800px 0px' },
    )
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [ref, scroller])
  return near
}

/** One image in an answer: title row, isolated frame, and the reason when it cannot be shown. */
export function Visual({
  source,
  file,
  title = file,
  over = false,
  mobile,
}: {
  source: VisualSource | undefined
  file: string
  title?: string | undefined
  over?: boolean | undefined
  mobile: boolean
}) {
  const { t, lang } = useI18n()
  const [state, setState] = useState<State>({ kind: 'loading' })
  const [height, setHeight] = useState(FIRST_HEIGHT)
  const [big, setBig] = useState(false)
  const reading = useRef<AbortController>(undefined)
  const turn = useRef(0)
  const figure = useRef<HTMLElement>(null)
  const near = useNear(figure, source?.scroller)
  // Read when it first nears the viewport. After that, moving away and back does not read it again.
  const [seen, setSeen] = useState(false)
  if (near && !seen) setSeen(true)

  const load = useCallback(() => {
    reading.current?.abort()
    if (!source?.read || over) return
    const stop = new AbortController()
    reading.current = stop
    turn.current += 1
    const mine = turn.current
    source.read(file, lang, stop.signal).then(
      (v) => {
        if (stop.signal.aborted) return
        setState(v.ok ? { kind: 'ready', visual: v, turn: mine } : { kind: 'reason', reason: v.reason })
      },
      () => {
        if (!stop.signal.aborted) setState({ kind: 'reason', reason: 'failed' })
      },
    )
  }, [source, file, lang, over])
  useEffect(() => {
    if (seen) load()
    return () => reading.current?.abort()
  }, [seen, load])

  const size = mobile ? 40 : 28
  return (
    <figure ref={figure} data-item="visual" style={{ margin: 0, minWidth: 0 }}>
      <figcaption style={{ display: 'flex', alignItems: 'center', gap: 4, minHeight: size }}>
        <span
          style={{
            flex: 1,
            minWidth: 0,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            fontSize: 12.5,
            fontWeight: 600,
            color: 'var(--text3)',
          }}
        >
          {title}
        </span>
        {!over && (
          <ToolButton label={t('agent.visual.refresh')} size={size} onClick={load}>
            <RefreshIcon size={14} />
          </ToolButton>
        )}
        {state.kind === 'ready' && (
          <ToolButton label={t('agent.visual.expand')} size={size} onClick={() => setBig(true)}>
            <ExpandIcon size={14} />
          </ToolButton>
        )}
      </figcaption>
      {over || state.kind === 'reason' ? (
        <div style={{ fontSize: 12.5, color: 'var(--muted)', display: 'flex', alignItems: 'center', gap: 10 }}>
          <span>{t(`agent.visual.${over ? 'over' : (state as State & { kind: 'reason' }).reason}`)}</span>
          {!over && state.kind === 'reason' && state.reason === 'failed' && (
            <button onClick={load} style={{ color: 'var(--blue)', minHeight: size }}>
              {t('agent.visual.retry')}
            </button>
          )}
        </div>
      ) : (
        <div data-visual-space style={{ borderRadius: 8, overflow: 'hidden', minHeight: height }}>
          {state.kind === 'ready' && near && (
            <VisualFrame key={state.turn} visual={state.visual} title={title} height={height} onHeight={setHeight} />
          )}
        </div>
      )}
      {big && state.kind === 'ready' && (
        <BigView title={title} mobile={mobile} onClose={() => setBig(false)}>
          <VisualFrame visual={state.visual} title={title} height="fill" />
        </BigView>
      )}
    </figure>
  )
}

function ToolButton(p: { label: string; size: number; onClick(): void; children: ReactNode }) {
  return (
    <button
      aria-label={p.label}
      title={p.label}
      onClick={p.onClick}
      style={{
        width: p.size,
        height: p.size,
        flex: 'none',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 6,
        color: 'var(--muted)',
      }}
    >
      {p.children}
    </button>
  )
}

/** Full-screen view. After a press inside the image, key input goes to the image, so the close button is always shown. */
export function BigView({
  title,
  mobile,
  onClose,
  children,
}: {
  title: string
  mobile: boolean
  onClose(): void
  children: ReactNode
}) {
  const { t } = useI18n()
  const close = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    close.current?.focus()
  }, [])
  useEscape(onClose)
  return createPortal(
    <div
      className="kr"
      role="presentation"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 60,
        padding: mobile ? 0 : 24,
        background: 'rgba(0,0,0,.5)',
        color: 'var(--text)',
        fontFamily: UI_FONT,
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        style={{
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          borderRadius: mobile ? 0 : 14,
          border: mobile ? 0 : '1px solid var(--line3)',
          background: 'var(--bg)',
          paddingTop: mobile ? 'env(safe-area-inset-top)' : 0,
          paddingBottom: mobile ? 'env(safe-area-inset-bottom)' : 0,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 8px 6px 16px' }}>
          <span
            style={{
              flex: 1,
              minWidth: 0,
              fontWeight: 600,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {title}
          </span>
          <button
            ref={close}
            aria-label={t('add.close')}
            onClick={onClose}
            style={{
              width: 44,
              height: 44,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--muted)',
            }}
          >
            <CloseIcon size={14} stroke={2.4} />
          </button>
        </div>
        <div style={{ flex: 1, minHeight: 0 }}>{children}</div>
      </div>
    </div>,
    document.body,
  )
}
