import type { BrowserPage, BrowserPrompt, BrowserScreenInput } from '@pitter/protocol'
import {
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent,
  type Ref,
} from 'react'
import type { BrowserScreenConnection, PitterClient } from '../api/client.js'
import { createDeviceStream } from '../device/device-stream.js'
import { KeySink, splitText, type KeySinkHandle } from '../device/KeySink.js'
import { useI18n } from '../i18n/index.js'
import { AgentCursorLayer, type AgentCursorHandle } from './agent-cursor/AgentCursorLayer.js'
import { PromptSheet } from './PromptSheet.js'

/** No page (4404) or an unregistered device (4401): reconnecting will not help. */
const FINAL_CLOSE = new Set([4404, 4401])
const RETRY_DELAYS = [1000, 2000, 3000, 5000, 5000, 7000, 7000]
const NOTICE_MS = 4000
/** When the size keeps changing, as while the keyboard slides up, reports after it settles. */
const SIZE_MS = 150
const TEXT_MAX = 5000
const SIDE = { min: 200, max: 2000 }
const side = (n: number) => Math.round(Math.min(SIDE.max, Math.max(SIDE.min, n)))
const ratio = (n: number, all: number) => (all > 0 ? Math.min(1, Math.max(0, n / all)) : 0)
const step = (n: number) => Math.min(5000, Math.max(-5000, n))

export type ScreenHandle = {
  /** Opens or closes the keyboard. On phones it appears only if called at the moment of the press. */
  keys(on: boolean): void
  paste(text: string): void
}

const watchVisible = (cb: () => void) => {
  document.addEventListener('visibilitychange', cb)
  return () => document.removeEventListener('visibilitychange', cb)
}
const isVisible = () => document.visibilityState !== 'hidden'

/**
 * Screen streaming of one page. With control it is operated here, so the pane size and input are sent and the page's prompts are shown.
 * Otherwise it is view-only, and pressing calls onBlocked.
 */
export function ScreenView({
  client,
  page,
  control,
  driving = false,
  mobile = false,
  point,
  onBlocked,
  onTyping,
  ref,
}: {
  client: PitterClient['browser']
  page: BrowserPage
  control: boolean
  /** An agent is operating it. */
  driving?: boolean
  mobile?: boolean
  /** Where the agent last pressed (0..1). */
  point?: { x: number; y: number } | undefined
  onBlocked(): void
  onTyping?(on: boolean): void
  ref?: Ref<ScreenHandle>
}) {
  const { t } = useI18n()
  const visible = useSyncExternalStore(watchVisible, isVisible)
  const [epoch, setEpoch] = useState(0)
  const [link, setLink] = useState<'opening' | 'open' | 'retrying' | 'lost'>('opening')
  const [image, setImage] = useState<{ width: number; height: number }>()
  const [prompt, setPrompt] = useState<BrowserPrompt | null>(null)
  const [notice, setNotice] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const keys = useRef<KeySinkHandle>(null)
  const cursor = useRef<AgentCursorHandle>(null)
  const conn = useRef<BrowserScreenConnection | undefined>(undefined)
  const retries = useRef(0)
  const pageId = page.id
  const on = control && link === 'open'
  const send = (m: BrowserScreenInput) => {
    if (on) conn.current?.send(m)
  }

  useEffect(() => {
    if (!visible) return
    let retry: ReturnType<typeof setTimeout> | undefined
    const stream = createDeviceStream({
      connect: (h) => {
        const c = client.watch(pageId, {
          opened: () => setLink('open'),
          message: (m) => {
            if (m.type === 'prompt') setPrompt(m.prompt)
            else if (m.type === 'cursor') cursor.current?.show(m)
            else setNotice(true)
          },
          frame: h.frame,
          closed: h.closed,
        })
        conn.current = c
        // Input is sent directly through conn.
        return { send: () => {}, close: c.close }
      },
      deps: { createImageBitmap: (b) => createImageBitmap(b) },
      sink: {
        status: () => {},
        notice: () => {},
        draw: (img, width, height) => {
          retries.current = 0
          const el = canvas.current
          if (!el) return
          if (el.width !== width) el.width = width
          if (el.height !== height) el.height = height
          el.getContext('2d')?.drawImage(img, 0, 0)
          setImage((old) => (old?.width === width && old.height === height ? old : { width, height }))
        },
        closed: (code) => {
          const delay = FINAL_CLOSE.has(code) ? undefined : RETRY_DELAYS[retries.current++]
          setPrompt(null)
          setLink(delay === undefined ? 'lost' : 'retrying')
          if (delay !== undefined) retry = setTimeout(() => setEpoch((n) => n + 1), delay)
        },
      },
    })
    return () => {
      clearTimeout(retry)
      stream.close()
      conn.current = undefined
      setLink('opening')
      setPrompt(null)
    }
  }, [client, pageId, visible, epoch])

  // Reports the pane size only while operating, so a view-only screen does not change the operator's size.
  useEffect(() => {
    const el = box.current
    if (!on || !el) return
    let last = ''
    let timer: ReturnType<typeof setTimeout> | undefined
    const tell = () => {
      const r = el.getBoundingClientRect()
      const size = { width: side(r.width), height: side(r.height) }
      const key = `${size.width}x${size.height}`
      if (key === last || !r.width) return
      last = key
      conn.current?.send({ type: 'size', ...size })
    }
    tell()
    if (typeof ResizeObserver === 'undefined') return
    const watch = new ResizeObserver(() => {
      clearTimeout(timer)
      timer = setTimeout(tell, SIZE_MS)
    })
    watch.observe(el)
    return () => {
      clearTimeout(timer)
      watch.disconnect()
    }
  }, [on])

  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(false), NOTICE_MS)
    return () => clearTimeout(timer)
  }, [notice])

  useImperativeHandle(ref, () => ({
    keys: (open) => (open ? keys.current?.focus() : keys.current?.blur()),
    paste: (text) => {
      keys.current?.clear()
      splitText(text, TEXT_MAX).forEach((part) => send({ type: 'text', text: part }))
    },
  }))

  // Listens to one finger only.
  const pointer = useRef<number | undefined>(undefined)
  const at = (e: { clientX: number; clientY: number; currentTarget: Element }) => {
    const r = e.currentTarget.getBoundingClientRect()
    return { x: ratio(e.clientX - r.left, r.width), y: ratio(e.clientY - r.top, r.height) }
  }
  const onPointer = (phase: 'begin' | 'move' | 'end' | 'cancel') => (e: PointerEvent<HTMLCanvasElement>) => {
    if (!on) {
      pointer.current = undefined
      return
    }
    if (phase === 'begin') {
      if (pointer.current !== undefined || e.button !== 0) return
      pointer.current = e.pointerId
      e.currentTarget.setPointerCapture?.(e.pointerId)
      // On phones, opened only with the button so the keyboard does not appear on every press.
      if (!mobile) keys.current?.focus()
      keys.current?.clear()
    } else if (pointer.current !== e.pointerId) return
    if (phase === 'end' || phase === 'cancel') pointer.current = undefined
    e.preventDefault()
    send({ type: 'touch', phase, ...at(e) })
  }

  // When viewing starts, puts the cursor where the last press was. Later positions arrive first through the screen stream.
  const seen = image !== undefined
  const [px, py] = [point?.x, point?.y]
  useEffect(() => {
    if (seen && px !== undefined && py !== undefined) cursor.current?.show({ n: 0, x: px, y: py })
  }, [seen, px, py])

  const status =
    link === 'retrying'
      ? t('device.status.reconnecting')
      : link === 'lost'
        ? t('device.status.disconnected')
        : notice
          ? t('space.fileOnMac')
          : undefined
  const width = image?.width ?? 1
  const height = image?.height ?? 1
  return (
    <div
      ref={box}
      style={{
        position: 'absolute',
        inset: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        containerType: 'size',
      }}
    >
      {control && (
        <KeySink
          ref={keys}
          live={on}
          label={t('space.keyboard')}
          textMax={TEXT_MAX}
          onInput={send}
          {...(onTyping ? { onTyping } : {})}
        />
      )}
      <div
        style={{
          position: 'relative',
          // Shrinks to fit the pane while keeping the page's ratio, so press positions stay correct.
          width: `min(100cqw, calc(100cqh * ${width / height}))`,
          aspectRatio: `${width} / ${height}`,
          overflow: 'hidden',
          borderRadius: mobile ? 12 : 8,
          visibility: image ? 'visible' : 'hidden',
        }}
      >
        <canvas
          ref={canvas}
          role="img"
          aria-label={page.title || page.url}
          onClick={() => !control && onBlocked()}
          onPointerDown={onPointer('begin')}
          onPointerMove={onPointer('move')}
          onPointerUp={onPointer('end')}
          onPointerCancel={onPointer('cancel')}
          onContextMenu={(e) => control && e.preventDefault()}
          onWheel={(e) => {
            const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? height : 1
            send({ type: 'wheel', ...at(e), dx: step(e.deltaX * unit), dy: step(e.deltaY * unit) })
          }}
          style={{
            display: 'block',
            width: '100%',
            height: '100%',
            touchAction: control ? 'none' : 'auto',
            userSelect: 'none',
            WebkitUserSelect: 'none',
            WebkitTouchCallout: 'none',
          }}
        />
        <AgentCursorLayer
          ref={cursor}
          driving={driving && !control}
          hidden={control}
          onArrived={(n) => n && conn.current?.send({ type: 'arrived', n })}
        />
      </div>
      {status && (
        <div
          role="status"
          style={{
            position: 'absolute',
            left: 12,
            right: 12,
            bottom: 12,
            margin: '0 auto',
            width: 'fit-content',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '8px 12px',
            borderRadius: 8,
            fontSize: 12.5,
            color: 'var(--text)',
            background: 'var(--menu)',
            border: '1px solid var(--line3)',
          }}
        >
          {status}
          {link === 'lost' && (
            <button
              onClick={() => {
                retries.current = 0
                setEpoch((n) => n + 1)
              }}
              style={{ minHeight: mobile ? 44 : 24, padding: '0 8px', color: 'var(--accent)', fontWeight: 600 }}
            >
              {t('space.reconnect')}
            </button>
          )}
        </div>
      )}
      {on && prompt && (
        <PromptSheet
          key={prompt.id}
          prompt={prompt}
          host={URL.parse(page.url)?.host ?? page.url}
          onAnswer={(value) => send({ type: 'answer', id: prompt.id, value })}
        />
      )}
    </div>
  )
}
