import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { PitterStore, ScreenTab } from '../api/store.js'
import { containRect, type Size } from '../device/device-input.js'
import { browserDeps, type DeviceStreamDeps } from '../device/device-stream.js'
import { useI18n } from '../i18n/index.js'
import type { MessageKey } from '../i18n/en.js'
import { MonitorIcon } from '../theme/icons.js'
import { SHORTCUTS } from './screen-input.js'
import { useScreen, type ScreenState } from './use-screen.js'

/** 화면 위에 덮는 안내. live에는 없다. */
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
/** 크기를 모를 때 쓰는 모니터 비율. */
const DEFAULT_SCREEN: Size = { width: 16, height: 9 }

/**
 * 화면 탭 본문: 다른 컴퓨터의 화면을 보고 조작한다. 칸이 초점을 가지고 조작할 수 있으면 모든 키가 그 컴퓨터로 간다.
 * mobile이면 보기와 한 손가락 누르기·끌기만 된다. deps는 시험과 가짜 API가 디코더를 바꾸는 자리다.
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
  // 숨은 칸은 초점을 잃어도 blur가 오지 않을 수 있다.
  if (!active && focused) setFocused(false)
  const control = state === 'live' && !viewOnly
  /** 곧 조작할 수 있는 동안에도 키를 막는다. 잠깐 끊긴 사이의 Cmd+W가 Pitter 탭을 닫지 않게 한다. */
  const captures = control || state === 'starting' || state === 'reconnecting'

  // 칸 크기를 재서 화면을 비율대로 맞춘다.
  useEffect(() => {
    const el = stageRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(([entry]) => {
      if (entry) setStageSize({ width: entry.contentRect.width, height: entry.contentRect.height })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // ── 입력 ──
  /** 화면에서 누르고 있는 포인터. 하나만 받는다. */
  const pressed = useRef<{ id: number; x: number; y: number; buttons: number } | undefined>(undefined)
  const captureTimeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const release = useCallback(() => {
    clearTimeout(captureTimeout.current)
    pressed.current = undefined
    keys.release()
  }, [keys])
  // 창만 초점을 잃으면 연결은 두고 눌린 것만 뗀다.
  useEffect(() => {
    window.addEventListener('blur', release)
    return () => {
      clearTimeout(captureTimeout.current)
      window.removeEventListener('blur', release)
    }
  }, [release])
  // 조작할 수 없게 되면 끌기를 잊는다. 되돌아와도 누르지 않은 채로 시작한다.
  useEffect(() => {
    if (!control) {
      clearTimeout(captureTimeout.current)
      pressed.current = undefined
    }
  }, [control])
  // React의 onWheel은 passive라 브라우저의 확대와 뒤로 가기를 막지 못한다.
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
    // 다른 곳에서 누른 채 들어온 포인터는 누르지 않고 지나가기만 한다.
    if (pressed.current === undefined) return e.type === 'pointermove' ? pointer.move(at(0), box) : undefined
    const last = pressed.current
    if (last.id !== e.pointerId) return
    if (e.type === 'pointerup') {
      clearTimeout(captureTimeout.current)
      pressed.current = undefined
      // 마지막 이동 이벤트가 생략되면 놓는 위치까지 먼저 끌어 준다.
      if (last.buttons && (last.x !== current.x || last.y !== current.y)) pointer.move(at(last.buttons), box)
    } else {
      // 캡처 중 일부 마우스는 이동 이벤트에 buttons를 싣지 않는다.
      current.buttons ||= last.buttons
      pressed.current = current
    }
    pointer.move(at(current.buttons), box)
  }
  /** 칸 자신이 초점을 가졌을 때만 가로챈다(안의 "다시 열기" 단추는 그대로 눌린다). 조작할 수 없으면 Pitter의 키다. */
  const onKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!captures || e.target !== e.currentTarget) return
    e.preventDefault()
    e.stopPropagation()
    if (e.type === 'keydown') keys.down(e)
    else keys.up(e)
  }

  // ── 배치 ──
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
              // 누르는 동안에도 초점을 화면에 둔다.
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
            // macOS에서 마지막 이동과 pointerup보다 캡처 해제가 먼저 올 수 있다.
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
            // 영상에 그 컴퓨터의 커서가 들어 있다.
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
