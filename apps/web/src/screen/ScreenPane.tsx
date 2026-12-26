import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { PitterStore, ScreenTab } from '../api/store.js'
import { containRect, type Size } from '../device/device-input.js'
import { browserDeps, type DeviceStreamDeps } from '../device/device-stream.js'
import { useI18n } from '../i18n/index.js'
import type { MessageKey } from '../i18n/en.js'
import { MonitorIcon } from '../theme/icons.js'
import { SHORTCUTS } from './screen-input.js'
import { useScreen, type ScreenState } from './use-screen.js'

/** The guidance that covers the screen. Absent when live. */
const NOTES: Record<Exclude<ScreenState, 'live'>, MessageKey> = {
  starting: 'screen.starting',
  reconnecting: 'device.status.reconnecting',
  disabled: 'screen.disabled',
  unavailable: 'screen.unavailable',
  disconnected: 'device.status.disconnected',
  decode_failed: 'screen.decode_failed',
  unsupported: 'screen.unsupported',
  no_screen_permission: 'screen.no_screen_permission',
  helper_failed: 'screen.helper_failed',
}
const REOPENABLE = new Set<ScreenState>([
  'no_screen_permission',
  'helper_failed',
  'decode_failed',
  'disconnected',
  'disabled',
  'unavailable',
])
/** The monitor ratio used when the size is unknown. */
const DEFAULT_SCREEN: Size = { width: 16, height: 9 }

/**
 * Screen tab body: views and operates another computer's screen. While the pane has focus and control is possible, every key goes to that computer.
 * With mobile, only viewing and one-finger press and drag work. deps is where tests and the fake API replace the decoder.
 */
export function ScreenPane({
  store,
  tab,
  active,
  mobile = false,
  deps,
}: {
  store: PitterStore
  tab: ScreenTab
  active: boolean
  mobile?: boolean
  deps?: DeviceStreamDeps
}) {
  const { t } = useI18n()
  const resolved = useMemo(() => deps ?? browserDeps(), [deps])
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const { state, viewOnly, size, keys, pointer, reopen } = useScreen({
    store,
    hostId: tab.hostId,
    active,
    deps: resolved,
    canvas: canvasRef,
  })
  const [focused, setFocused] = useState(false)
  const [stageSize, setStageSize] = useState<Size>()
  // A hidden pane may lose focus without a blur event.
  if (!active && focused) setFocused(false)
  const control = state === 'live' && !viewOnly
  /** Also blocks keys while control is about to be possible, so a Cmd+W during a brief drop does not close a Pitter tab. */
  const captures = control || state === 'starting' || state === 'reconnecting'

  // Measures the pane and fits the screen at its ratio.
  useEffect(() => {
    const el = stageRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(([entry]) => {
      if (entry) setStageSize({ width: entry.contentRect.width, height: entry.contentRect.height })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // ── Input ──
  /** The pointer held down on the screen. Only one is accepted. */
  const pressed = useRef<{ id: number; x: number; y: number; buttons: number } | undefined>(undefined)
  const captureTimeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const release = useCallback(() => {
    clearTimeout(captureTimeout.current)
    pressed.current = undefined
    keys.release()
  }, [keys])
  // If only the window loses focus, keeps the connection and releases what is held.
  useEffect(() => {
    window.addEventListener('blur', release)
    return () => {
      clearTimeout(captureTimeout.current)
      window.removeEventListener('blur', release)
    }
  }, [release])
  // Forgets the drag when control is lost. It starts unpressed when control returns.
  useEffect(() => {
    if (!control) {
      clearTimeout(captureTimeout.current)
      pressed.current = undefined
    }
  }, [control])
  // React's onWheel is passive, so it cannot block the browser's zoom and back navigation.
  useEffect(() => {
    const el = canvasRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      pointer.wheel(e)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [pointer])

  const onPointer = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    const at = (buttons: number) => ({ clientX: e.clientX, clientY: e.clientY, timeStamp: e.timeStamp, buttons })
    const current = { id: e.pointerId, x: e.clientX, y: e.clientY, buttons: e.buttons }
    if (e.type === 'pointerdown') {
      if (!mobile) stageRef.current?.focus({ preventScroll: true })
      if (!control || pressed.current !== undefined) return
      pressed.current = current
      e.currentTarget.setPointerCapture?.(e.pointerId)
      return pointer.down(at(e.buttons), box)
    }
    // A pointer that enters already pressed elsewhere only passes over without pressing.
    if (pressed.current === undefined) return e.type === 'pointermove' ? pointer.move(at(0), box) : undefined
    const last = pressed.current
    if (last.id !== e.pointerId) return
    if (e.type === 'pointerup') {
      clearTimeout(captureTimeout.current)
      pressed.current = undefined
      // If the last move event was skipped, first drags to where it is released.
      if (last.buttons && (last.x !== current.x || last.y !== current.y)) pointer.move(at(last.buttons), box)
    } else {
      // Some mice do not report buttons in move events during capture.
      current.buttons ||= last.buttons
      pressed.current = current
    }
    pointer.move(at(current.buttons), box)
  }
  /** Intercepts only when the pane itself has focus (the "Reopen" button inside still works). Without control, keys belong to Pitter. */
  const onKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!captures || e.target !== e.currentTarget) return
    e.preventDefault()
    e.stopPropagation()
    if (e.type === 'keydown') keys.down(e)
    else keys.up(e)
  }

  // ── Layout ──
  const fit = stageSize ? containRect(stageSize, size ?? DEFAULT_SCREEN) : undefined

  return (
    <div
      data-screen-pane={tab.id}
      data-screen-state={state}
      data-active={active || undefined}
      style={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column' }}
    >
      {!mobile && (
        <div
          role="toolbar"
          aria-label={tab.title}
          style={{
            flex: 'none',
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            height: 40,
            padding: '0 10px',
            background: 'var(--panel)',
            borderBottom: '1px solid var(--line)',
          }}
        >
          <MonitorIcon size={15} style={{ color: 'var(--accent)' }} />
          <span style={{ fontSize: 13, fontWeight: 600, ...ellipsis }}>{tab.title}</span>
          {focused && control && (
            <span style={{ fontSize: 11.5, color: 'var(--muted)', ...ellipsis }}>{t('screen.inputOn')}</span>
          )}
          <div style={{ flex: 1 }} />
          {SHORTCUTS.map(({ id, codes }) => (
            <button
              key={id}
              disabled={!control}
              // Keeps focus on the screen even during a press.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                keys.press(codes, id === 'hangul')
                stageRef.current?.focus({ preventScroll: true })
              }}
              style={buttonStyle}
            >
              {t(`screen.key.${id}`)}
            </button>
          ))}
        </div>
      )}
      {viewOnly && (
        <div
          style={{
            flex: 'none',
            padding: '8px 12px',
            fontSize: 12.5,
            lineHeight: 1.5,
            wordBreak: 'keep-all',
            color: 'var(--text3)',
            background: 'var(--menu)',
            borderBottom: '1px solid var(--line)',
          }}
        >
          {t('screen.viewOnly')}
        </div>
      )}
      <div
        ref={stageRef}
        {...(mobile ? {} : { tabIndex: 0, role: 'application', 'aria-label': tab.title })}
        onKeyDown={onKey}
        onKeyUp={onKey}
        onFocus={(e) => e.target === e.currentTarget && setFocused(true)}
        onBlur={(e) => {
          if (e.target !== e.currentTarget) return
          setFocused(false)
          release()
        }}
        style={{
          position: 'relative',
          flex: 1,
          minHeight: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          overflow: 'hidden',
          background: 'var(--bg)',
          border: mobile ? 'none' : `2px solid ${focused && control ? 'var(--accent)' : 'transparent'}`,
          borderRadius: 0,
          outline: 'none',
        }}
      >
        <canvas
          ref={canvasRef}
          onPointerDown={onPointer}
          onPointerMove={onPointer}
          onPointerUp={onPointer}
          onPointerCancel={release}
          onLostPointerCapture={(e) => {
            // On macOS, capture loss can arrive before the last move and pointerup.
            if (pressed.current?.id !== e.pointerId) return
            clearTimeout(captureTimeout.current)
            captureTimeout.current = setTimeout(release, 100)
          }}
          onContextMenu={(e) => e.preventDefault()}
          style={{
            display: 'block',
            width: fit ? fit.width : '100%',
            height: fit ? fit.height : '100%',
            background: '#000',
            touchAction: 'none',
            userSelect: 'none',
            WebkitUserSelect: 'none',
            WebkitTouchCallout: 'none',
            // The video already contains that computer's cursor.
            cursor: control ? 'none' : 'default',
          }}
        />
        {state !== 'live' && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 12,
              padding: 24,
              textAlign: 'center',
              background: 'rgba(0,0,0,.62)',
              color: '#F2F2F0',
              fontSize: 13,
              lineHeight: 1.6,
              wordBreak: 'keep-all',
              overflowWrap: 'anywhere',
            }}
          >
            <span role="status" style={{ maxWidth: 440 }}>
              {t(NOTES[state])}
            </span>
            {REOPENABLE.has(state) && (
              <button
                onClick={reopen}
                style={{
                  ...buttonStyle,
                  height: 32,
                  padding: '0 14px',
                  color: 'inherit',
                  border: '1px solid currentColor',
                }}
              >
                {t('device.reopen')}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

const ellipsis = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as const

const buttonStyle = {
  flex: 'none',
  height: 26,
  padding: '0 9px',
  borderRadius: 6,
  border: '1px solid var(--line2)',
  fontSize: 12,
  whiteSpace: 'nowrap',
  color: 'var(--text3)',
} as const
