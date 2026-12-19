import type { DeviceStatus } from '@krill/protocol'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { DeviceTab, KrillStore } from '../api/store.js'
import { useI18n, type Translate } from '../i18n/index.js'
import { en, type MessageKey } from '../i18n/en.js'
import {
  BackIcon,
  CopyIcon,
  HomeIcon,
  KeyboardIcon,
  MoreIcon,
  PhoneIcon,
  PowerIcon,
  RotateIcon,
} from '../theme/icons.js'
import {
  containRect,
  keyInput,
  pointInput,
  toDevicePoint,
  wheelDelta,
  wheelSwipe,
  type Point,
  type Size,
} from './device-input.js'
import {
  browserDeps,
  canDecodeH264,
  createDeviceStream,
  type DeviceStream,
  type DeviceStreamDeps,
} from './device-stream.js'

/** 서버가 세션을 모른다(4404)·기기 해제(4401): 다시 붙어도 소용없다. */
const FINAL_CLOSE = new Set([4404, 4401])
/** WS가 끊기면 다시 여는 간격(ms). 다 쓰면(약 30초) disconnected. */
const RETRY_DELAYS = [1000, 2000, 3000, 5000, 5000, 7000, 7000]
const BEZEL = 10
/** 폰은 화면 폭을 최대한 쓰도록 테두리를 얇게 둔다. */
const PHONE_BEZEL = 5
const STAGE_PAD = 24
/** 크기를 모를 때 쓰는 세로 폰 비율. */
const DEFAULT_SCREEN: Size = { width: 9, height: 19.5 }

const orcaIdOf = (deviceId: string) => deviceId.slice(deviceId.indexOf(':') + 1)

/**
 * 기기 탭 본문: 도구 줄 + 기기 테두리 안 화면(캔버스). 화면 세션을 열고 기기 WS로 그림을 받아 그리고
 * 마우스·휠·키를 DeviceInput으로 보낸다. mobile이면 폰 크기로 열고 도구 줄을 아래에 둔다.
 * deps는 시험이 createImageBitmap·VideoDecoder를 가짜로 넣는 자리다(없으면 브라우저 것).
 */
export function DevicePane({
  store,
  tab,
  active,
  mobile = false,
  deps,
}: {
  store: KrillStore
  tab: DeviceTab
  active: boolean
  mobile?: boolean
  deps?: DeviceStreamDeps
}) {
  const { t } = useI18n()
  const resolved = useMemo(() => deps ?? browserDeps(), [deps])
  const unsupported = tab.platform === 'android' && !canDecodeH264(resolved)
  const [status, setStatus] = useState<DeviceStatus>({ type: 'status', state: 'starting' })
  const [openError, setOpenError] = useState<string>()
  const [notice, setNotice] = useState<string>()
  const [copied, setCopied] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [typing, setTyping] = useState(false)
  const [more, setMore] = useState(false)
  const [epoch, setEpoch] = useState(0)
  const [screen, setScreen] = useState<Size>()
  const [stageSize, setStageSize] = useState<Size>()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const keysRef = useRef<HTMLTextAreaElement>(null)
  const streamRef = useRef<DeviceStream | undefined>(undefined)
  const screenRef = useRef<Size | undefined>(undefined)
  const retries = useRef(0)
  const timers = useRef<{ retry?: ReturnType<typeof setTimeout>; notice?: ReturnType<typeof setTimeout> }>({})
  const live = status.state === 'live' && !unsupported && !openError

  // 그림마다 다시 그리지 않도록 크기가 바뀔 때만 상태를 바꾼다.
  const updateScreen = (next: Size) => {
    const cur = screenRef.current
    if (cur && cur.width === next.width && cur.height === next.height) return
    screenRef.current = next
    setScreen(next)
  }

  // 화면 세션을 열고 기기 WS에 붙는다. 상태 초기화는 다시 열기(reopen)·재시도 쪽이 한다.
  // 보이지 않는 탭은 WS를 닫는다(서버는 마지막 화면이 떠나고 60초 뒤 세션을 닫는다). 다시 보이면 다시 붙는다.
  const { hostId, deviceId } = tab
  useEffect(() => {
    if (unsupported || !active) return
    let alive = true
    let stream: DeviceStream | undefined
    const retryLater = () => {
      const delay = RETRY_DELAYS[retries.current++]
      if (delay === undefined) return setStatus({ type: 'status', state: 'disconnected' })
      setStatus({ type: 'status', state: 'reconnecting' })
      clearTimeout(timers.current.retry)
      timers.current.retry = setTimeout(() => setEpoch((e) => e + 1), delay)
    }
    store.openDeviceSession({ hostId, deviceId }, { phone: mobile }).then(
      (session) => {
        if (!alive) return
        stream = createDeviceStream({
          connect: (h) => store.client.devices.connect(session, h),
          deps: resolved,
          sink: {
            status: (s) => {
              if (s.state === 'live') retries.current = 0
              if (s.width && s.height) updateScreen({ width: s.width, height: s.height })
              setStatus(s)
            },
            notice: (code) => {
              setNotice(code)
              clearTimeout(timers.current.notice)
              timers.current.notice = setTimeout(() => setNotice(undefined), 3000)
            },
            draw: (image, width, height) => {
              const canvas = canvasRef.current
              if (!canvas) return
              if (canvas.width !== width) canvas.width = width
              if (canvas.height !== height) canvas.height = height
              canvas.getContext('2d')?.drawImage(image, 0, 0)
              updateScreen({ width, height })
            },
            closed: (code) => {
              if (FINAL_CLOSE.has(code)) setStatus({ type: 'status', state: 'disconnected' })
              else retryLater()
            },
          },
        })
        streamRef.current = stream
      },
      (e: unknown) => {
        if (!alive) return
        // 다시 붙는 중에 서버에 닿지 못하면 조금 뒤 또 시도한다.
        if (retries.current > 0) return retryLater()
        setOpenError(e instanceof Error ? e.message : String(e))
        setStatus({ type: 'status', state: 'error' })
      },
    )
    return () => {
      alive = false
      stream?.close()
      streamRef.current = undefined
    }
  }, [store, hostId, deviceId, mobile, resolved, unsupported, active, epoch])

  useEffect(
    () => () => {
      clearTimeout(timers.current.retry)
      clearTimeout(timers.current.notice)
    },
    [],
  )

  // 칸 크기를 재서 기기 테두리를 칸 안에 비율대로 맞춘다.
  useEffect(() => {
    const el = stageRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(([entry]) => {
      if (entry) setStageSize({ width: entry.contentRect.width, height: entry.contentRect.height })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const reopen = () => {
    clearTimeout(timers.current.retry)
    retries.current = 0
    setOpenError(undefined)
    setStatus({ type: 'status', state: 'starting' })
    setEpoch((e) => e + 1)
  }
  const send = useCallback((input: Parameters<DeviceStream['send']>[0]) => streamRef.current?.send(input), [])

  // ── 입력 ──
  // 누르고 있는 포인터(하나만 받는다, 폰의 두 번째 손가락은 무시).
  const pointer = useRef<number | undefined>(undefined)
  const geometry = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current
    if (!canvas) return undefined
    const r = canvas.getBoundingClientRect()
    const box = { width: r.width, height: r.height }
    return { box, image: screenRef.current ?? box, px: clientX - r.left, py: clientY - r.top }
  }
  const onPointer = (phase: 'begin' | 'move' | 'end', e: React.PointerEvent<HTMLCanvasElement>) => {
    if (phase === 'begin' ? pointer.current !== undefined : pointer.current !== e.pointerId) return
    // live가 아니면 끌기를 잊는다(다시 live가 돼도 begin 없는 move를 보내지 않게).
    if (!live) {
      pointer.current = undefined
      return
    }
    if (phase === 'begin') {
      if (e.button !== 0) return
      // 폰에서는 누를 때마다 자판이 뜨지 않도록 키보드 버튼으로만 초점을 준다.
      if (!mobile) keysRef.current?.focus()
    }
    const g = geometry(e.clientX, e.clientY)
    if (!g) return
    const input = pointInput(phase, g.box, g.image, g.px, g.py)
    if (!input) return
    e.preventDefault()
    if (phase === 'begin') {
      pointer.current = e.pointerId
      e.currentTarget.setPointerCapture?.(e.pointerId)
    }
    if (phase === 'end') pointer.current = undefined
    send(input)
  }
  // 휠은 모았다가 한 번의 스와이프로 보낸다.
  const wheel = useRef<{ start: Point; delta: Point; timer?: ReturnType<typeof setTimeout> } | undefined>(undefined)
  const onWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    if (!live || pointer.current !== undefined) return
    const g = geometry(e.clientX, e.clientY)
    if (!g) return
    const d = wheelDelta(g.box, g.image, e)
    if (!wheel.current) {
      const start = toDevicePoint(g.box, g.image, g.px, g.py, false)
      if (!start) return
      wheel.current = { start, delta: { x: 0, y: 0 } }
    }
    const w = wheel.current
    // 한 번에 화면의 60%보다 멀리 밀지 않는다.
    w.delta = {
      x: Math.max(-0.6, Math.min(0.6, w.delta.x + d.x)),
      y: Math.max(-0.6, Math.min(0.6, w.delta.y + d.y)),
    }
    clearTimeout(w.timer)
    w.timer = setTimeout(() => {
      wheel.current = undefined
      wheelSwipe(w.start, w.delta).forEach((input, i) => setTimeout(() => send(input), i * 16))
    }, 60)
  }
  // 키 입력은 숨은 textarea가 받는다(조합 이벤트는 편집 가능한 요소에서만 난다).
  // 조합 중(한글 등) 키는 보내지 않고, 조합이 끝나면 완성된 글자를 한 번에 보낸다.
  const composing = useRef(false)
  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (!live || composing.current || e.nativeEvent.isComposing || e.key === 'Process') return
    const input = keyInput(e)
    if (!input) return
    e.preventDefault()
    send(input)
  }
  // 방금 보낸 글자. 막히지 않은 beforeinput 뒤나 compositionend 뒤에 같은 글자의 input이 또 와도 두 번 보내지 않는다.
  const echo = useRef<{ text: string; timer: ReturnType<typeof setTimeout> } | undefined>(undefined)
  const sendText = (text: string) => {
    send({ type: 'text', text })
  }
  // 방금 보낸 글자의 input 메아리를 한 번만 건너뛰기 위한 표시. 같은 이벤트 처리 안(다음 task 전)에서만 유효하다.
  const expectEcho = (text: string) => {
    if (echo.current) clearTimeout(echo.current.timer)
    echo.current = {
      text,
      timer: setTimeout(() => {
        echo.current = undefined
      }, 0),
    }
  }
  const onCompositionEnd = (e: React.CompositionEvent<HTMLTextAreaElement>) => {
    composing.current = false
    e.currentTarget.value = ''
    if (live && e.data) {
      sendText(e.data)
      expectEcho(e.data)
    }
  }
  // 폰 자판은 keydown이 'Unidentified'라 글자·지우기를 beforeinput·input으로만 준다.
  // React의 onBeforeInput은 합성 이벤트라 진짜 beforeinput 대신 이벤트 수신기를 직접 단다.
  const onBeforeInputRef = useRef<(e: InputEvent) => void>(() => undefined)
  const handleBeforeInput = (e: InputEvent) => {
    const lineBreak = e.inputType === 'insertLineBreak' || e.inputType === 'insertParagraph'
    // 조합 중 Enter: compositionend가 먼저 오지 않는 자판이 있어, 조합 글자를 보내고 조합을 끝낸 뒤 enter를 보낸다.
    if (live && lineBreak && (composing.current || e.isComposing)) {
      const el = keysRef.current
      const pending = el?.value ?? ''
      if (el) el.value = ''
      composing.current = false
      if (pending) sendText(pending)
      send({ type: 'key', key: 'enter' })
      e.preventDefault()
      return
    }
    if (!live || composing.current || e.isComposing) return
    const text = e.data ?? undefined
    if (e.inputType === 'insertText' && text) {
      sendText(text)
      expectEcho(text)
    } else if (e.inputType === 'deleteContentBackward') send({ type: 'key', key: 'backspace' })
    else if (lineBreak) send({ type: 'key', key: 'enter' })
    else return
    // 칸에는 글자를 남기지 않는다(기기로만 보낸다).
    e.preventDefault()
  }
  // 렌더 중에 ref를 바꾸지 않도록 효과에서 최신 처리기를 건다.
  useEffect(() => {
    onBeforeInputRef.current = handleBeforeInput
  })
  useEffect(() => {
    const el = keysRef.current
    if (!el) return
    const h = (e: Event) => onBeforeInputRef.current(e as InputEvent)
    el.addEventListener('beforeinput', h)
    return () => el.removeEventListener('beforeinput', h)
  }, [])
  // beforeinput을 못 받거나 막히지 않은 자판용: input에서 글자를 보내되 같은 글자는 한 번만.
  const onInput = (e: React.FormEvent<HTMLTextAreaElement>) => {
    const ev = e.nativeEvent as InputEvent
    const el = e.currentTarget
    const text = ev.data ?? undefined
    const dup = text !== undefined && text === echo.current?.text
    if (dup && echo.current) {
      clearTimeout(echo.current.timer)
      echo.current = undefined
    }
    if (live && !composing.current && !ev.isComposing && !dup && text) {
      if (ev.inputType === 'insertText') sendText(text)
    }
    if (!composing.current && !ev.isComposing) el.value = ''
  }

  const copyId = () => {
    void navigator.clipboard?.writeText(orcaIdOf(tab.deviceId)).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }
  const shutdown = () => {
    setConfirming(false)
    void store.shutdownDevice(tab).catch(() => undefined)
  }

  // ── 배치 ──
  const aspect =
    screen ?? (status.width && status.height ? { width: status.width, height: status.height } : DEFAULT_SCREEN)
  const pad = mobile ? 4 : STAGE_PAD
  const bezel = mobile ? PHONE_BEZEL : BEZEL
  const fit = stageSize
    ? containRect({ width: stageSize.width - 2 * (pad + bezel), height: stageSize.height - 2 * (pad + bezel) }, aspect)
    : undefined
  const overlay = overlayOf({ status, unsupported, openError, t })

  const rotateButton = (
    <ToolButton label={t('device.rotate')} disabled={!live} onClick={() => send({ type: 'rotate' })}>
      <RotateIcon size={15} />
    </ToolButton>
  )
  const extraButtons = (
    <>
      <ToolButton label={copied ? t('device.copied') : t('device.copyId')} onClick={copyId}>
        <CopyIcon size={15} />
      </ToolButton>
      <ToolButton label={t('device.shutdown')} danger onClick={() => setConfirming(true)}>
        <PowerIcon size={15} />
      </ToolButton>
    </>
  )
  const toolbar = (
    <ToolSize.Provider value={mobile ? 40 : 28}>
      <div
        role="toolbar"
        aria-label={tab.title}
        style={{
          flex: 'none',
          background: 'var(--panel)',
          [mobile ? 'borderTop' : 'borderBottom']: '1px solid var(--line)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 4, height: mobile ? 48 : 40, padding: '0 10px' }}>
          <PhoneIcon size={15} style={{ color: 'var(--accent)' }} />
          <span
            style={{
              fontSize: 13,
              fontWeight: 600,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {tab.title}
          </span>
          <span
            data-device-state={unsupported ? 'unsupported' : status.state}
            style={{ fontSize: 11.5, color: 'var(--muted)', whiteSpace: 'nowrap' }}
          >
            {typing && live ? t('device.keyboardOn') : stateLabel(status.state, t)}
          </span>
          <div style={{ flex: 1 }} />
          <ToolButton label={t('device.home')} disabled={!live} onClick={() => send({ type: 'button', name: 'home' })}>
            <HomeIcon size={15} />
          </ToolButton>
          {tab.platform === 'android' && (
            <ToolButton
              label={t('device.back')}
              disabled={!live}
              onClick={() => send({ type: 'button', name: 'back' })}
            >
              <BackIcon size={15} />
            </ToolButton>
          )}
          {!mobile && rotateButton}
          <ToolButton
            label={t('device.keyboard')}
            disabled={!live}
            pressed={typing}
            onClick={() => (typing ? keysRef.current?.blur() : keysRef.current?.focus())}
          >
            <KeyboardIcon size={15} />
          </ToolButton>
          {!mobile && extraButtons}
          {mobile && (
            <ToolButton label={t('device.more')} pressed={more} onClick={() => setMore((m) => !m)}>
              <MoreIcon size={15} />
            </ToolButton>
          )}
        </div>
        {mobile && more && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'flex-end',
              gap: 4,
              height: 48,
              padding: '0 10px',
            }}
          >
            {rotateButton}
            {extraButtons}
          </div>
        )}
      </div>
    </ToolSize.Provider>
  )

  return (
    <div
      data-device-pane={tab.id}
      data-active={active || undefined}
      style={{
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      {!mobile && toolbar}
      {confirming && (
        <div
          role="alertdialog"
          aria-label={t('device.shutdown')}
          style={{
            flex: 'none',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '8px 12px',
            fontSize: 12.5,
            background: 'var(--menu)',
            borderBottom: '1px solid var(--line)',
          }}
        >
          <span style={{ flex: 1, color: 'var(--text3)' }}>{t('device.shutdownWarn')}</span>
          <button onClick={() => setConfirming(false)} style={smallBtn}>
            {t('device.cancel')}
          </button>
          <button onClick={shutdown} style={{ ...smallBtn, background: '#F2685E', color: '#1A1408', border: 'none' }}>
            {t('device.shutdownNow')}
          </button>
        </div>
      )}
      <div
        ref={stageRef}
        style={{
          position: 'relative',
          flex: 1,
          minHeight: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: pad,
          background: 'var(--bg)',
        }}
      >
        <textarea
          ref={keysRef}
          aria-label={t('device.keyboard')}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          inputMode="text"
          onKeyDown={onKeyDown}
          onCompositionStart={() => (composing.current = true)}
          onCompositionEnd={onCompositionEnd}
          onInput={onInput}
          onFocus={() => setTyping(true)}
          onBlur={() => {
            setTyping(false)
            // 조합이 끝나기 전에 자판이 닫히면 compositionend가 오지 않을 수 있다.
            composing.current = false
          }}
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            width: 1,
            height: 1,
            fontSize: 16,
            padding: 0,
            border: 0,
            opacity: 0,
            resize: 'none',
            pointerEvents: 'none',
          }}
        />
        <div
          style={{
            position: 'relative',
            padding: bezel,
            borderRadius: mobile ? 22 : 36,
            background: '#0B0B0C',
            border: `1px solid ${typing && live ? 'var(--accent)' : 'var(--line3)'}`,
            boxShadow: '0 18px 48px rgba(0,0,0,.45)',
            ...(fit ? {} : { height: '100%', aspectRatio: `${aspect.width} / ${aspect.height}`, maxWidth: '100%' }),
          }}
        >
          <canvas
            ref={canvasRef}
            onPointerDown={(e) => onPointer('begin', e)}
            onPointerMove={(e) => onPointer('move', e)}
            onPointerUp={(e) => onPointer('end', e)}
            onPointerCancel={(e) => onPointer('end', e)}
            onWheel={onWheel}
            onContextMenu={(e) => e.preventDefault()}
            style={{
              display: 'block',
              width: fit ? fit.width : '100%',
              height: fit ? fit.height : '100%',
              borderRadius: mobile ? 17 : 26,
              background: '#000',
              touchAction: 'none',
              userSelect: 'none',
              WebkitUserSelect: 'none',
              WebkitTouchCallout: 'none',
              cursor: live ? 'pointer' : 'default',
            }}
          />
          {overlay && (
            <div
              style={{
                position: 'absolute',
                inset: bezel,
                borderRadius: mobile ? 17 : 26,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 12,
                padding: 16,
                textAlign: 'center',
                background: 'rgba(0,0,0,.62)',
                color: 'var(--text)',
                fontSize: 13,
                wordBreak: 'keep-all',
                overflowWrap: 'anywhere',
              }}
            >
              <span role="status">{overlay.text}</span>
              {overlay.reopen && (
                <button onClick={reopen} style={{ ...smallBtn, height: 32, padding: '0 14px' }}>
                  {t('device.reopen')}
                </button>
              )}
            </div>
          )}
        </div>
        {notice && (
          <div
            role="status"
            style={{
              position: 'absolute',
              bottom: 12,
              left: '50%',
              transform: 'translateX(-50%)',
              padding: '6px 12px',
              borderRadius: 8,
              fontSize: 12.5,
              background: 'var(--menu)',
              border: '1px solid var(--line3)',
              whiteSpace: 'nowrap',
            }}
          >
            {noticeText(notice, t)}
          </div>
        )}
      </div>
      {mobile && toolbar}
    </div>
  )
}

/** 도구 단추 크기: 폰은 손가락으로 누르기 좋게 크다. */
const ToolSize = createContext(28)

const smallBtn = {
  height: 28,
  padding: '0 10px',
  borderRadius: 6,
  border: '1px solid var(--line2)',
  fontSize: 12.5,
  color: 'var(--text)',
} as const

function ToolButton(p: {
  label: string
  disabled?: boolean
  danger?: boolean
  pressed?: boolean
  onClick(): void
  children: ReactNode
}) {
  const size = useContext(ToolSize)
  return (
    <button
      aria-label={p.label}
      title={p.label}
      // 누르는 순간 초점이 옮겨 가 자판이 닫히지 않게 한다(눌림은 click이 처리).
      onPointerDown={(e) => e.preventDefault()}
      disabled={p.disabled}
      {...(p.pressed !== undefined ? { 'aria-pressed': p.pressed } : {})}
      onClick={p.onClick}
      style={{
        width: size,
        height: size,
        flex: 'none',
        borderRadius: 6,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        color: p.danger ? '#F2685E' : 'var(--text3)',
        background: p.pressed ? 'var(--line)' : 'transparent',
        opacity: p.disabled ? 0.4 : 1,
        cursor: p.disabled ? 'default' : 'pointer',
      }}
    >
      {p.children}
    </button>
  )
}

function stateLabel(state: DeviceStatus['state'], t: Translate): string {
  return t(`device.badge.${state}`)
}

/** 코드별 문구(영어 화면도 알맞게). 모르는 코드는 서버 문구, 그것도 없으면 일반 문구. */
function errorText(s: DeviceStatus, t: Translate): string {
  const key = `device.error.${s.code}`
  if (s.code && hasKey(key)) return t(key)
  return s.message ?? t('device.status.error')
}

function noticeText(code: string, t: Translate): string {
  const key = `device.notice.${code}`
  return hasKey(key) ? t(key) : code
}

/** 서버 코드로 만든 키가 번역표에 있는지(ko는 en과 키가 같다). */
const hasKey = (key: string): key is MessageKey => key in en

function overlayOf(p: {
  status: DeviceStatus
  unsupported: boolean
  openError: string | undefined
  t: Translate
}): { text: string; reopen: boolean } | undefined {
  const { status, t } = p
  if (p.unsupported) return { text: t('device.unsupported'), reopen: false }
  if (p.openError) return { text: p.openError, reopen: true }
  switch (status.state) {
    case 'live':
      return undefined
    case 'starting':
      return { text: t('device.status.starting'), reopen: false }
    case 'reconnecting':
      return { text: t('device.status.reconnecting'), reopen: true }
    case 'disconnected':
      return { text: t('device.status.disconnected'), reopen: true }
    case 'error':
      return { text: errorText(status, t), reopen: true }
  }
}
