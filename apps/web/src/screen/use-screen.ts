import { SCREEN_CLOSE, type ScreenInput, type ScreenStatus } from '@pitter/protocol'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react'
import { canWatchScreen, type PitterState, type PitterStore } from '../api/store.js'
import type { Size } from '../device/device-input.js'
import { canDecodeH264, type DeviceStreamDeps } from '../device/device-stream.js'
import { ScreenKeys, ScreenPointer } from './screen-input.js'
import { createScreenStream, type ScreenLost, type ScreenStream } from './screen-stream.js'

/** 다시 연결하는 간격(ms). 다 쓰면 마지막 간격을 되풀이한다. */
const RETRY_DELAYS = [500, 1000, 2000, 5000]
/** 그림 없이 디코더가 이만큼 망가지면 멈춘다. */
const MAX_DECODE_FAILURES = 3
/** 이 폰의 등록이 풀렸다. */
const REVOKED = 4401

/** live만 정상이다: 지금 연결의 그림을 그렸고 서버도 live라고 했다. */
export type ScreenState =
  | 'starting'
  | 'live'
  | 'reconnecting'
  | 'disabled'
  | 'unavailable'
  | 'disconnected'
  | 'decode_failed'
  | 'unsupported'
  | NonNullable<ScreenStatus['code']>

const isMac = () => navigator.platform.startsWith('Mac')

const subscribeVisibility = (cb: () => void) => {
  document.addEventListener('visibilitychange', cb)
  return () => document.removeEventListener('visibilitychange', cb)
}
const useDocumentVisible = () => useSyncExternalStore(subscribeVisibility, () => document.visibilityState === 'visible')

/** 입력이 나가는 길. 조작할 수 있을 때만 보내고, 그렇지 않게 되는 순간 눌린 것을 모두 뗀다. */
class ScreenControls {
  private stream: ScreenStream | undefined
  private on = false
  private held = false
  private dragged = false
  private up: { timer: ReturnType<typeof setTimeout>; input: ScreenInput } | undefined

  private finishDrag(cancel = false) {
    if (!this.up) return
    clearTimeout(this.up.timer)
    if (!cancel) this.stream?.send(this.up.input)
    this.up = undefined
  }

  private readonly send = (input: ScreenInput) => {
    if (!this.on) return
    if (this.up && input.type === 'pointer' && !input.buttons) return
    this.finishDrag(input.type === 'release')
    if (input.type === 'release') {
      this.held = this.dragged = false
    } else if (input.type === 'pointer') {
      const lifted = this.dragged && !input.buttons
      this.dragged = this.held && !!input.buttons
      this.held = !!input.buttons
      // 원격 macOS가 마지막 끌기를 처리할 시간을 준다. 단순 클릭은 즉시 뗀다.
      if (lifted) {
        this.up = { input, timer: setTimeout(() => this.finishDrag(), 40) }
        return
      }
    }
    this.stream?.send(input)
  }
  readonly keys = new ScreenKeys(this.send, isMac())
  readonly pointer = new ScreenPointer((input) => {
    if (input.type === 'wheel' || (input.type === 'pointer' && input.buttons)) this.keys.finishShortcut()
    this.send(input)
  })

  attach(stream: ScreenStream | undefined): void {
    this.stream = stream
  }
  allow(on: boolean): void {
    if (this.on && !on) this.keys.release()
    this.on = on
  }
}

/** 화면을 볼 수 있는지를 정하는 값만 모은 글. 기기의 다른 변화(왕복 시간 등)로는 바뀌지 않는다. */
const hostKey = (s: PitterState, hostId: string): string => {
  const daemon = s.hosts.find((h) => h.id === hostId)?.daemon
  return `${daemon?.state}/${daemon?.screen?.enabled}`
}

/** 화면 탭의 연결: 보일 때만 붙고, 끊기면 다시 붙고, 그림을 canvas에 그린다. */
export function useScreen(opts: {
  store: PitterStore
  hostId: string
  active: boolean
  deps: DeviceStreamDeps
  canvas: RefObject<HTMLCanvasElement | null>
}) {
  const { store, hostId, deps, canvas } = opts
  const unsupported = !canDecodeH264(deps)
  const visible = useDocumentVisible() && opts.active
  const [state, setState] = useState<ScreenState>('starting')
  const [viewOnly, setViewOnly] = useState(false)
  const [size, setSize] = useState<Size>()
  const [epoch, setEpoch] = useState(0)
  const retries = useRef(0)
  const decodeFailures = useRef(0)
  /** 4403·4404로 멈췄을 때의 hostKey. */
  const stoppedAt = useRef<string | undefined>(undefined)
  /** 닫기(4403·4404) 뒤에 이미 다시 붙어 본 상태. 그림이 나오면 풀린다. */
  const closeRetried = useRef(false)
  const [controls] = useState(() => new ScreenControls())

  // 가려진 동안의 그림은 낡았다. 다시 보일 때 처음 여는 것처럼 시작한다.
  const [wasVisible, setWasVisible] = useState(visible)
  if (visible !== wasVisible) {
    setWasVisible(visible)
    setViewOnly(false)
    setState('starting')
  }
  useEffect(() => {
    retries.current = 0
    decodeFailures.current = 0
  }, [visible])

  useEffect(() => {
    if (!visible || unsupported) return
    stoppedAt.current = undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    let status: ScreenStatus | undefined
    /** 이 연결에서, 마지막으로 live가 아니게 된 뒤 그림을 그렸는지. */
    let drawn = false

    /** 상태와 그림 중 하나가 바뀔 때마다 다시 정한다. */
    const update = () => {
      const live = drawn && status?.state === 'live'
      controls.allow(live && status?.canControl !== false)
      setViewOnly(live && status?.canControl === false)
      if (live) setState('live')
      else if (status?.state === 'error') setState(status.code ?? 'helper_failed')
      // 다시 연결하는 중이면 그림이 나올 때까지 그대로 둔다.
      else setState((s) => (s === 'reconnecting' ? s : 'starting'))
    }
    const lost = (why: ScreenLost) => {
      controls.allow(false)
      setViewOnly(false)
      const code = typeof why === 'object' ? why.code : undefined
      if (code === SCREEN_CLOSE.disabled || code === SCREEN_CLOSE.unavailable) {
        // 요약과 닫기는 다른 연결로 와서 순서가 뒤바뀔 수 있다. 요약이 이미 볼 수 있다고 하면 한 번만 다시 붙는다.
        if (!closeRetried.current && canWatchScreen(store.get().hosts.find((h) => h.id === hostId))) {
          closeRetried.current = true
          setState('starting')
          timer = setTimeout(() => setEpoch((e) => e + 1), 0)
          return
        }
        stoppedAt.current = hostKey(store.get(), hostId)
        return setState(code === SCREEN_CLOSE.disabled ? 'disabled' : 'unavailable')
      }
      if (code === REVOKED) return setState('disconnected')
      if (why === 'decode_failed' && ++decodeFailures.current >= MAX_DECODE_FAILURES) return setState('decode_failed')
      setState('reconnecting')
      const delay = RETRY_DELAYS[Math.min(retries.current++, RETRY_DELAYS.length - 1)]
      timer = setTimeout(() => setEpoch((e) => e + 1), delay)
    }
    const resize = (width: number, height: number) =>
      setSize((s) => (s?.width === width && s.height === height ? s : { width, height }))

    const stream = createScreenStream({
      connect: (h) => store.client.screen.connect(hostId, h),
      deps,
      sink: {
        status: (next) => {
          // 화면이 멈췄다. 그 전에 받은 그림은 늦게 나와도 세지 않는다.
          if (next.state !== status?.state && (status?.state === 'live' || next.state === 'error')) {
            drawn = false
            stream.markStale()
          }
          status = next
          if (!drawn && next.width && next.height) resize(next.width, next.height)
          update()
        },
        draw: (image, width, height) => {
          const el = canvas.current
          if (!el) return
          if (el.width !== width) el.width = width
          if (el.height !== height) el.height = height
          el.getContext('2d')?.drawImage(image, 0, 0)
          resize(width, height)
          retries.current = 0
          decodeFailures.current = 0
          closeRetried.current = false
          if (drawn) return
          drawn = true
          update()
        },
        lost,
      },
    })
    controls.attach(stream)
    return () => {
      clearTimeout(timer)
      // 눌린 것을 뗀 뒤에 닫는다.
      controls.allow(false)
      controls.attach(undefined)
      stream.close()
    }
  }, [store, hostId, deps, canvas, controls, visible, unsupported, epoch])

  const reopen = useCallback(() => {
    closeRetried.current = true
    retries.current = 0
    decodeFailures.current = 0
    setViewOnly(false)
    setState('starting')
    setEpoch((e) => e + 1)
  }, [])

  // 멈춘 화면은 다시 켜거나 다시 등록해 볼 수 있게 되면 한 번 붙는다. 또 거절당하면 다음 변화를 기다린다.
  useEffect(() => {
    const off = store.subscribe(() => {
      if (stoppedAt.current === undefined) return
      const key = hostKey(store.get(), hostId)
      if (key === stoppedAt.current) return
      stoppedAt.current = key
      if (canWatchScreen(store.get().hosts.find((h) => h.id === hostId))) reopen()
    })
    return () => void off()
  }, [store, hostId, reopen])

  return {
    state: unsupported ? 'unsupported' : state,
    viewOnly,
    size,
    keys: controls.keys,
    pointer: controls.pointer,
    reopen,
  } as const
}
