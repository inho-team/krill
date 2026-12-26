import { SCREEN_CLOSE, type ScreenInput, type ScreenStatus } from '@pitter/protocol'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react'
import { canWatchScreen, type PitterState, type PitterStore } from '../api/store.js'
import type { Size } from '../device/device-input.js'
import { canDecodeH264, type DeviceStreamDeps } from '../device/device-stream.js'
import { ScreenKeys, ScreenPointer } from './screen-input.js'
import { createScreenStream, type ScreenLost, type ScreenStream } from './screen-stream.js'

/** Reconnect intervals (ms). When used up, repeats the last one. */
const RETRY_DELAYS = [500, 1000, 2000, 5000]
/** Stops when the decoder breaks this many times without an image. */
const MAX_DECODE_FAILURES = 3
/** This phone's registration was revoked. */
const REVOKED = 4401

/** Only live is normal: this connection's image was drawn and the server also said live. */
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

/** The path input goes out through. Sends only while control is possible, and releases everything pressed the moment it is not. */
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
      // Gives the remote macOS time to handle the last drag. A simple click is released at once.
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

/** Text of only the values that decide whether the screen can be viewed. Other device changes (round-trip time and so on) do not change it. */
const hostKey = (s: PitterState, hostId: string): string => {
  const daemon = s.hosts.find((h) => h.id === hostId)?.daemon
  return `${daemon?.state}/${daemon?.screen?.enabled}`
}

/** The screen tab's connection: attaches only while visible, reattaches when dropped, and draws images to the canvas. */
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
  /** The hostKey at the time it stopped with 4403 or 4404. */
  const stoppedAt = useRef<string | undefined>(undefined)
  /** Already retried once after a close (4403, 4404). Cleared when an image arrives. */
  const closeRetried = useRef(false)
  const [controls] = useState(() => new ScreenControls())

  // Images from while it was hidden are stale. When shown again, starts as if opening for the first time.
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
    /** Whether an image was drawn on this connection since it last stopped being live. */
    let drawn = false

    /** Decided again whenever the state or the image changes. */
    const update = () => {
      const live = drawn && status?.state === 'live'
      controls.allow(live && status?.canControl !== false)
      setViewOnly(live && status?.canControl === false)
      if (live) setState('live')
      else if (status?.state === 'error') setState(status.code ?? 'helper_failed')
      // While reconnecting, stays as is until an image arrives.
      else setState((s) => (s === 'reconnecting' ? s : 'starting'))
    }
    const lost = (why: ScreenLost) => {
      controls.allow(false)
      setViewOnly(false)
      const code = typeof why === 'object' ? why.code : undefined
      if (code === SCREEN_CLOSE.disabled || code === SCREEN_CLOSE.unavailable) {
        // The summary and the close come over different connections and may arrive out of order. If the summary already says it can be viewed, reattaches just once.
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
          // The screen stopped. Images received before that do not count even if they come out late.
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
      // Closes after releasing what is held.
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

  // A stopped screen reattaches once when it becomes viewable again after being turned on or registered. If refused again, waits for the next change.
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
