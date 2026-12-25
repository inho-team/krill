import { DEVICE_TEXT_MAX, type DeviceInput, type DeviceStatus } from '@pitter/protocol'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { usePitter, type DeviceTab, type PitterStore } from '../api/store.js'
import { usePitterSettings } from '../settings/SettingsProvider.js'
import { deviceFrameKind, fitDeviceFrame, type DeviceFrame } from './device-frame.js'
import { deviceLabel, deviceSource } from '../logs/LogPane.js'
import { useI18n, type Translate } from '../i18n/index.js'
import { en, type MessageKey } from '../i18n/en.js'
import {
  BackIcon,
  CopyIcon,
  HomeIcon,
  LogIcon,
  KeyboardIcon,
  LockIcon,
  MoreIcon,
  PhoneIcon,
  PowerIcon,
  RecentsIcon,
  RotateIcon,
  VolumeDownIcon,
  VolumeUpIcon,
} from '../theme/icons.js'
import {
  containRect,
  homeEdge,
  toDevicePoint,
  turnedSize,
  unturnDelta,
  unturnPoint,
  wheelDelta,
  type Size,
  type Turn,
} from './device-input.js'
import {
  browserDeps,
  canDecodeH264,
  createDeviceStream,
  type DeviceStream,
  type DeviceStreamDeps,
} from './device-stream.js'
import { KeySink, type KeySinkHandle } from './KeySink.js'
import { createWheelGesture, type WheelGesture } from './wheel-gesture.js'

/** 서버가 세션을 모른다(4404)·기기 해제(4401): 다시 붙어도 소용없다. */
const FINAL_CLOSE = new Set([4404, 4401])
/** WS가 끊기면 다시 여는 간격(ms). 다 쓰면(약 30초) disconnected. */
const RETRY_DELAYS = [1000, 2000, 3000, 5000, 5000, 7000, 7000]
/** 폰은 화면 폭을 최대한 쓰도록 테두리를 얇게 둔다. */
const PHONE_BEZEL = 5
const STAGE_PAD = 24
/** 칸이 이보다 좁으면 덜 쓰는 단추를 더보기에 넣는다. */
const NARROW = 520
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
  store: PitterStore
  tab: DeviceTab
  active: boolean
  mobile?: boolean
  deps?: DeviceStreamDeps
}) {
  const { t } = useI18n()
  const { mobileEmulatorAndroidClipboardSync: syncCopied } = usePitterSettings().settings
  const syncRef = useRef(syncCopied)
  useEffect(() => {
    syncRef.current = syncCopied
  })
  /** 로그는 이 컴퓨터의 기기에서만 읽는다. */
  const local = usePitter(store, (s) => s.hosts.some((h) => h.id === tab.hostId && h.isLocal))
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
  const keysRef = useRef<KeySinkHandle>(null)
  const streamRef = useRef<DeviceStream | undefined>(undefined)
  const screenRef = useRef<Size | undefined>(undefined)
  const retries = useRef(0)
  const timers = useRef<{ retry?: ReturnType<typeof setTimeout>; notice?: ReturnType<typeof setTimeout> }>({})
  const live = status.state === 'live' && !unsupported && !openError
  const turn: Turn = live ? status.turn : undefined
  const compact = mobile || (stageSize !== undefined && stageSize.width < NARROW)

  // 그림마다 다시 그리지 않도록 크기가 바뀔 때만 상태를 바꾼다.
  const updateScreen = (next: Size) => {
    const cur = screenRef.current
    if (cur && cur.width === next.width && cur.height === next.height) return
    screenRef.current = next
    setScreen(next)
  }

  const tell = useCallback((code: string) => {
    setNotice(code)
    clearTimeout(timers.current.notice)
    timers.current.notice = setTimeout(() => setNotice(undefined), 3000)
  }, [])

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
          jpeg: tab.platform === 'ios',
          sink: {
            status: (s) => {
              if (s.state === 'live') retries.current = 0
              if (s.width && s.height) updateScreen({ width: s.width, height: s.height })
              setStatus(s)
            },
            notice: tell,
            copied: (text) => {
              // 다른 앱을 쓰는 동안 그 앱에서 복사한 것을 덮지 않는다.
              if (mobile || !syncRef.current || !document.hasFocus()) return
              navigator.clipboard?.writeText(text).then(
                () => tell('copied'),
                () => undefined,
              )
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
  }, [store, hostId, deviceId, mobile, resolved, unsupported, active, epoch, tell, tab.platform])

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
  const wheel = useRef<WheelGesture | undefined>(undefined)
  useEffect(() => {
    const gesture = createWheelGesture((phase, p) => send({ type: 'touch', phase, ...p }))
    wheel.current = gesture
    return () => gesture.cancel()
  }, [send])
  // 누르고 있는 포인터(하나만 받는다, 폰의 두 번째 손가락은 무시).
  const pointer = useRef<{ id: number; edge?: 1 | 2 | 3 | 4 } | undefined>(undefined)
  /** 화면에 보이는 자리(돌려 세운 그림 기준). */
  const geometry = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current
    if (!canvas) return undefined
    const r = canvas.getBoundingClientRect()
    const box = { width: r.width, height: r.height }
    const image = screenRef.current ? turnedSize(screenRef.current, turn) : box
    return { box, image, px: clientX - r.left, py: clientY - r.top }
  }
  const onPointer = (phase: 'begin' | 'move' | 'end', e: React.PointerEvent<HTMLCanvasElement>) => {
    if (phase === 'begin' ? pointer.current !== undefined : pointer.current?.id !== e.pointerId) return
    // live가 아니면 끌기를 잊는다(다시 live가 돼도 begin 없는 move를 보내지 않게).
    if (!live) {
      pointer.current = undefined
      return
    }
    if (phase === 'begin') {
      if (e.button !== 0) return
      wheel.current?.cancel()
      // 폰에서는 누를 때마다 자판이 뜨지 않도록 키보드 버튼으로만 초점을 준다.
      if (!mobile) keysRef.current?.focus()
      keysRef.current?.clear()
    }
    const g = geometry(e.clientX, e.clientY)
    if (!g) return
    // 누름은 화면 안에서만 시작한다. 끌기와 뗌은 밖으로 나가도 가장자리로 이어 보낸다.
    const shown = toDevicePoint(g.box, g.image, g.px, g.py, phase !== 'begin')
    if (!shown) return
    e.preventDefault()
    if (phase === 'begin') {
      const edge = tab.platform === 'ios' ? homeEdge(shown, turn) : undefined
      pointer.current = { id: e.pointerId, ...(edge ? { edge } : {}) }
      e.currentTarget.setPointerCapture?.(e.pointerId)
    }
    const edge = pointer.current?.edge
    if (phase === 'end') pointer.current = undefined
    send({ type: 'touch', phase, ...unturnPoint(shown, turn), ...(edge ? { edge } : {}) })
  }
  // 휠은 손가락 하나로 끄는 움직임으로 보낸다.
  const onWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    if (!live || pointer.current !== undefined) return
    const g = geometry(e.clientX, e.clientY)
    const at = g && toDevicePoint(g.box, g.image, g.px, g.py, false)
    if (!at) return
    const d = wheelDelta(g.box, g.image, e)
    // 내용이 휠 방향으로 움직이려면 손가락은 반대로 간다.
    wheel.current?.roll(unturnPoint(at, turn), unturnDelta({ x: -d.x, y: -d.y }, turn))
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
    screen || (status.width && status.height)
      ? turnedSize(screen ?? { width: status.width!, height: status.height! }, turn)
      : DEFAULT_SCREEN
  const pad = mobile ? 4 : STAGE_PAD
  const box = stageSize && { width: stageSize.width - 2 * pad, height: stageSize.height - 2 * pad }
  const frame = box && !mobile ? fitDeviceFrame(box, aspect, deviceFrameKind(tab.title, aspect)) : undefined
  const bezel = frame?.bezel ?? (mobile ? PHONE_BEZEL : 10)
  const radius = frame ? { outer: frame.outerRadius, inner: frame.innerRadius } : { outer: mobile ? 22 : 44, inner: 34 }
  if (mobile) radius.inner = 17
  const fit =
    frame?.screen ?? (box && containRect({ width: box.width - 2 * bezel, height: box.height - 2 * bezel }, aspect))
  const overlay = overlayOf({ status, unsupported, openError, t })

  const hardware = (name: Extract<DeviceInput, { type: 'button' }>['name'], label: string, icon: ReactNode) => (
    <ToolButton label={label} disabled={!live} onClick={() => send({ type: 'button', name })}>
      {icon}
    </ToolButton>
  )
  const rotateButton = (
    <ToolButton label={t('device.rotate')} disabled={!live} onClick={() => send({ type: 'rotate' })}>
      <RotateIcon size={15} />
    </ToolButton>
  )
  const extraButtons = (
    <>
      {!mobile && hardware('volumeDown', t('device.volumeDown'), <VolumeDownIcon size={15} />)}
      {!mobile && hardware('volumeUp', t('device.volumeUp'), <VolumeUpIcon size={15} />)}
      {!mobile && hardware('lock', t('device.lock'), <LockIcon size={15} />)}
      {!mobile && local && (
        <ToolButton
          label={t('device.logs')}
          onClick={() =>
            store.openLog(deviceSource(tab.deviceId), deviceLabel({ platform: tab.platform, name: tab.title }))
          }
        >
          <LogIcon size={15} />
        </ToolButton>
      )}
      <ToolButton label={copied ? t('device.copied') : t('device.copyId')} onClick={copyId}>
        <CopyIcon size={15} />
      </ToolButton>
      {!status.physical && (
        <ToolButton label={t('device.shutdown')} danger onClick={() => setConfirming(true)}>
          <PowerIcon size={15} />
        </ToolButton>
      )}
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
          {hardware('home', t('device.home'), <HomeIcon size={15} />)}
          {tab.platform === 'android' && hardware('back', t('device.back'), <BackIcon size={15} />)}
          {tab.platform === 'android' && !mobile && hardware('recents', t('device.recents'), <RecentsIcon size={15} />)}
          {!compact && rotateButton}
          <ToolButton
            label={t('device.keyboard')}
            disabled={!live}
            pressed={typing}
            onClick={() => (typing ? keysRef.current?.blur() : keysRef.current?.focus())}
          >
            <KeyboardIcon size={15} />
          </ToolButton>
          {!compact && extraButtons}
          {compact && (
            <ToolButton label={t('device.more')} pressed={more} onClick={() => setMore((m) => !m)}>
              <MoreIcon size={15} />
            </ToolButton>
          )}
        </div>
        {compact && more && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'flex-end',
              gap: 4,
              height: mobile ? 48 : 40,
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
      {live && status.blocked && (
        <div
          role="alert"
          style={{
            flex: 'none',
            padding: '8px 12px',
            fontSize: 12.5,
            color: 'var(--text)',
            background: 'var(--menu)',
            borderBottom: '1px solid var(--line)',
            wordBreak: 'keep-all',
          }}
        >
          {t('device.blocked')}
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
        <KeySink
          ref={keysRef}
          live={live}
          label={t('device.keyboard')}
          textMax={DEVICE_TEXT_MAX}
          pasteWhole
          codes={tab.platform === 'android'}
          onInput={send}
          onTyping={setTyping}
        />
        <div
          style={{
            position: 'relative',
            padding: bezel,
            borderRadius: radius.outer,
            background: '#0B0B0C',
            border: `1px solid ${typing && live ? 'var(--accent)' : 'var(--line3)'}`,
            boxShadow: '0 18px 48px rgba(0,0,0,.45)',
            ...(fit ? {} : { height: '100%', aspectRatio: `${aspect.width} / ${aspect.height}`, maxWidth: '100%' }),
          }}
        >
          {frame && aspect.width <= aspect.height && <SideButtons frame={frame} />}
          {turn && fit && <div style={{ width: fit.width, height: fit.height }} />}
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
              ...(turn && fit
                ? {
                    // 그림은 세로로 온다. 자리의 가운데에 겹쳐 두고 돌려 세운다.
                    ...turnedSize(fit, turn),
                    position: 'absolute',
                    left: '50%',
                    top: '50%',
                    transform: `translate(-50%, -50%) rotate(${turn}deg)`,
                  }
                : { width: fit ? fit.width : '100%', height: fit ? fit.height : '100%' }),
              borderRadius: radius.inner,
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
                borderRadius: radius.inner,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 12,
                padding: 16,
                textAlign: 'center',
                // 테마와 상관없이 어두운 기기 화면 위에 놓인다.
                background: 'rgba(0,0,0,.62)',
                color: '#ECECEE',
                fontSize: 13,
                wordBreak: 'keep-all',
                overflowWrap: 'anywhere',
              }}
            >
              <span role="status">{overlay.text}</span>
              {overlay.reopen && (
                <button
                  onClick={reopen}
                  style={{ ...smallBtn, height: 32, padding: '0 14px', color: 'inherit', border: '1px solid #6A6A6E' }}
                >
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

/** 폰 옆면의 단추 그림(왼쪽 동작·소리 둘, 오른쪽 전원). 누를 수는 없다. */
function SideButtons({ frame }: { frame: DeviceFrame }) {
  if (!frame.button) return null
  const h = frame.screen.height + 2 * frame.bezel
  const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))
  const volume = clamp(h * 0.08, 34, 64)
  const buttons = [
    { side: 'left', top: 0.16, height: clamp(h * 0.04, 18, 34) },
    { side: 'left', top: 0.24, height: volume },
    { side: 'left', top: 0.33, height: volume },
    { side: 'right', top: 0.24, height: clamp(h * 0.095, 42, 76) },
  ] as const
  return buttons.map((b) => (
    <span
      key={b.side + b.top}
      aria-hidden="true"
      data-side-button={b.side}
      style={{
        position: 'absolute',
        [b.side]: -frame.button - 1,
        top: b.top * h,
        width: frame.button,
        height: b.height,
        // 기기 틀은 테마와 상관없이 검다.
        background: '#4B4B4B',
        borderRadius: b.side === 'left' ? '2px 0 0 2px' : '0 2px 2px 0',
      }}
    />
  ))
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
        color: p.danger ? 'var(--redtext)' : 'var(--text3)',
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
