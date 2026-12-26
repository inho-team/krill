import { createHash, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { Duplex } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { orca, type OrcaFrameBuffer } from './orca-runtime.js'
import type { AdbClient } from './adb.js'

/** sha256 of the vendored scrcpy-server v2.4 (Apache-2.0, see NOTICE.md). Checked on every read. */
export const SCRCPY_JAR_SHA256 = '93c272b7438605c055e127f7444064ed78fa9ca49f81156777fd201e79ce7ba3'
export const SCRCPY_SERVER_VERSION = '2.4'
/** Path of the jar on the device. Uses its own name so that it does not clash with orca's jar (`scrcpy-server.jar`). */
export const SCRCPY_DEVICE_JAR_PATH = '/data/local/tmp/krill-scrcpy-server-v2.4.jar'

/**
 * Path of the vendored jar in the repository (default for development and tests). In a bundled app this relative path is wrong,
 * so the app ships the jar and passes it as StartScrcpyOptions.jarPath.
 */
export function defaultScrcpyJarPath(): string {
  return fileURLToPath(new URL('../vendor/scrcpy-server-v2.4', import.meta.url))
}
const DEVICE_NAME_BYTES = 64
const CODEC_META_BYTES = 12
/** Keyframe interval (seconds). scrcpy defaults to 10 seconds, which makes a new screen appear late. */
const KEYFRAME_INTERVAL_SEC = 2
const DEFAULT_TIMEOUT_MS = 10_000
const RETRY_MS = 100

/** The parts of AdbClient that startScrcpy uses. Replaced with a fake in tests. */
export type ScrcpyAdb = Pick<AdbClient, 'shell' | 'push' | 'openService'>

export type ScrcpyPacket = { kind: 'config' | 'key' | 'delta'; ptsMs: number; data: Uint8Array }

export type ScrcpySession = {
  /** Video size (changes on rotation). Used to convert touch coordinates. */
  readonly width: number
  readonly height: number
  onPacket(cb: (p: ScrcpyPacket) => void): void
  onEnd(cb: (e?: Error) => void): void
  /** x, y are 0..1 (fraction of the screen). The session converts them to the video size. */
  touch(action: 'down' | 'move' | 'up', x: number, y: number): void
  /** A named key. With code (KeyboardEvent.code), it is pressed on the keyboard attached to the device when possible. */
  key(keycode: number, shift?: boolean, at?: { code: string; key: string }): void
  /** Characters not on a US keyboard, and paste, go through the device clipboard. Refused if too long to send at once. */
  text(text: string, paste?: boolean): Promise<void>
  /** One character typed on a keyboard. If it is the character at the same position on a US keyboard, it is pressed on the keyboard attached to the device so that the device's input method receives it. */
  typed(text: string, code: string, shift: boolean): Promise<void>
  /** Text copied on the device. Text that Pitter pasted is not reported. */
  onCopied(cb: (text: string) => void): void
  close(): void
}

export type StartScrcpyOptions = {
  maxSize: number
  bitRate: number
  /** Limit (ms) for opening sockets and waiting for the first video. Default 10 seconds. */
  timeoutMs?: number
  /** Path of the scrcpy-server jar file. Defaults to defaultScrcpyJarPath(). The sha256 is always checked. */
  jarPath?: string
}

function loadJar(path: string): Buffer {
  const jar = readFileSync(path)
  const hash = createHash('sha256').update(jar).digest('hex')
  if (hash !== SCRCPY_JAR_SHA256)
    throw new Error(`The sha256 of the scrcpy-server jar differs from the pinned value: ${hash}`)
  return jar
}

/** The signed 32-bit scid that scrcpy accepts, as 8 hex digits. */
function newScid(): string {
  return (randomBytes(4).readUInt32BE(0) & 0x7fffffff).toString(16).padStart(8, '0')
}

function serverCommand(scid: string, o: StartScrcpyOptions): string {
  return [
    `CLASSPATH=${SCRCPY_DEVICE_JAR_PATH}`,
    'app_process',
    '/',
    'com.genymobile.scrcpy.Server',
    SCRCPY_SERVER_VERSION,
    `scid=${scid}`,
    'log_level=info',
    'tunnel_forward=true',
    'audio=false',
    'control=true',
    'cleanup=true',
    'clipboard_autosync=true',
    'video_codec=h264',
    `max_size=${o.maxSize}`,
    `video_bit_rate=${o.bitRate}`,
    // scrcpy 2.4 CodecOption: `key[:type]=value`; int if the type is omitted. This key is the value of MediaFormat.KEY_I_FRAME_INTERVAL.
    `video_codec_options=i-frame-interval=${KEYFRAME_INTERVAL_SEC}`,
  ].join(' ')
}

/** Same check as orca scrcpy-stream-session. */
const UHID_KEYBOARD_PROBE = 'test -r /dev/uhid -a -w /dev/uhid && am get-config'

/** KEYCODE_SHIFT_LEFT, AMETA_SHIFT_ON | AMETA_SHIFT_LEFT_ON. */
const KEYCODE_SHIFT_LEFT = 59
const META_SHIFT = 0x41

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/** Opens a service socket. If the server is not listening yet, retries within the limit. */
async function openWithRetry(
  adb: ScrcpyAdb,
  serial: string,
  service: string,
  deadline: number,
  endCause: () => Error | undefined,
): Promise<Duplex> {
  for (;;) {
    try {
      return await adb.openService(serial, service)
    } catch (e) {
      // If the server shell ended first, fail right away with that cause instead of a socket error.
      const cause = endCause()
      if (cause) throw cause
      if (Date.now() + RETRY_MS > deadline) throw e
      await sleep(RETRY_MS)
    }
  }
}

/**
 * Runs scrcpy-server v2.4 on the device and opens the H.264 video and control sockets.
 * Order: check and push the jar → start the server → video socket (first socket, dummy byte) → control socket.
 */
export async function startScrcpy(adb: ScrcpyAdb, serial: string, opts: StartScrcpyOptions): Promise<ScrcpySession> {
  const deadline = Date.now() + (opts.timeoutMs ?? DEFAULT_TIMEOUT_MS)
  const jar = loadJar(opts.jarPath ?? defaultScrcpyJarPath())

  // If the jar on the device is the same, it is not uploaded again.
  const onDevice = (await adb.shell(serial, `sha256sum ${SCRCPY_DEVICE_JAR_PATH} 2>/dev/null`)).trim().split(/\s+/)[0]
  if (onDevice !== SCRCPY_JAR_SHA256) await adb.push(serial, SCRCPY_DEVICE_JAR_PATH, jar)

  // Attached only to devices that already have a keyboard. Attaching the first keyboard changes the screen configuration and may restart apps.
  const uhidKeyboard = await adb.shell(serial, UHID_KEYBOARD_PROBE).then(
    (out) => out.includes('-qwerty-'),
    () => false,
  )

  let ended = false
  let endError: Error | undefined
  const endCbs: ((e?: Error) => void)[] = []
  const packetCbs: ((p: ScrcpyPacket) => void)[] = []
  const backlog: ScrcpyPacket[] = []
  const copiedCbs: ((text: string) => void)[] = []
  const clipboard = new orca.ScrcpyDeviceClipboard()
  let video: Duplex | undefined
  let control: Duplex | undefined
  let server: Duplex | undefined
  let size = { width: 0, height: 0 }
  let ready: { resolve(): void; reject(e: Error): void } | undefined

  const finish = (e?: Error) => {
    if (ended) return
    ended = true
    endError = e
    for (const s of [video, control, server]) s?.destroy()
    ready?.reject(e ?? new Error('The scrcpy session ended before meta'))
    for (const cb of endCbs) cb(e)
  }

  // If any stream ends or fails, the session is over.
  const watch = (s: Duplex) => {
    s.on('error', (e: Error) => finish(e))
    s.on('close', () => finish())
    s.on('end', () => finish())
  }

  const scid = newScid()
  try {
    server = await adb.openService(serial, `shell:${serverCommand(scid, opts)}`)
    watch(server)
    // Server logs are read and discarded (if they block, the server stops).
    server.on('data', () => {})

    const endCause = () => (ended ? (endError ?? new Error('The scrcpy server ended')) : undefined)
    video = await openWithRetry(adb, serial, `localabstract:scrcpy_${scid}`, deadline, endCause)
    watch(video)
    if (ended) throw endError ?? new Error('The scrcpy server ended')

    const buf: OrcaFrameBuffer = new orca.RelayFrameBuffer()
    let headerLeft = 1 + DEVICE_NAME_BYTES
    let gotMeta = false
    const emit = (p: ScrcpyPacket) => {
      if (packetCbs.length === 0) backlog.push(p)
      else for (const cb of packetCbs) cb(p)
    }
    video.on('data', (chunk: Buffer) => {
      if (ended) return
      buf.append(Buffer.from(chunk))
      try {
        if (headerLeft > 0) {
          if (buf.length < headerLeft) return
          buf.discard(headerLeft)
          headerLeft = 0
        }
        if (!gotMeta) {
          if (buf.length < CODEC_META_BYTES) return
          const meta = orca.parseScrcpyVideoMeta(buf.peek(CODEC_META_BYTES))!
          buf.discard(CODEC_META_BYTES)
          size = { width: meta.width, height: meta.height }
          gotMeta = true
          ready?.resolve()
        }
        for (const f of orca.parseScrcpyVideoFrames(buf)) {
          if (f.config) {
            // On rotation the encoder sends a new SPS. Touch coordinates must use the new size.
            const picture = orca.parseH264SpsPictureSize(f.data)
            if (picture) size = picture
          }
          emit({
            kind: f.config ? 'config' : f.keyFrame ? 'key' : 'delta',
            ptsMs: Number(f.pts) / 1000,
            data: f.data,
          })
        }
      } catch (e) {
        finish(e instanceof Error ? e : new Error(String(e)))
      }
    })

    // The control socket is opened second (the dummy byte only comes on the first socket).
    control = await openWithRetry(adb, serial, `localabstract:scrcpy_${scid}`, deadline, endCause)
    watch(control)
    control.on('data', (chunk: Buffer) =>
      clipboard.read(chunk, (text) => {
        for (const cb of copiedCbs) cb(text)
        return Promise.resolve(true)
      }),
    )

    await new Promise<void>((resolve, reject) => {
      if (gotMeta) return resolve()
      const timer = setTimeout(
        () => reject(new Error('Did not receive the scrcpy video meta (timed out)')),
        Math.max(0, deadline - Date.now()),
      )
      ready = {
        resolve: () => (clearTimeout(timer), resolve()),
        reject: (e) => (clearTimeout(timer), reject(e)),
      }
      if (ended) ready.reject(endError ?? new Error('The scrcpy session ended before meta'))
    })
    ready = undefined
  } catch (e) {
    finish(e instanceof Error ? e : new Error(String(e)))
    throw e
  }

  const target = {
    uhidKeyboard,
    videoSize: () => size,
    sendControl: (msg: Buffer) => {
      if (ended || !control || control.destroyed) return false
      clipboard.noteControlMessage(msg)
      control.write(msg)
      return true
    },
  }
  const press = (action: 'down' | 'up', keycode: number, metaState = 0) =>
    target.sendControl(orca.encodeInjectKeycode({ action, keycode, metaState }))
  const clamp = (v: number, max: number) => Math.min(max - 1, Math.max(0, Math.round(v * max)))

  return {
    get width() {
      return size.width
    },
    get height() {
      return size.height
    },
    onPacket(cb) {
      packetCbs.push(cb)
      // Packets that arrived before the caller attached (including config) are given first.
      for (const p of backlog.splice(0)) cb(p)
    },
    onEnd(cb) {
      if (ended) cb(endError)
      else endCbs.push(cb)
    },
    touch(action, x, y) {
      // The size is read when its turn comes. If the screen rotates while waiting, the server drops touches with the old size.
      void orca.sendScrcpyInOrder(target, () => {
        const { width, height } = size
        return target.sendControl(
          orca.encodeInjectTouchEvent({
            action,
            x: clamp(x, width),
            y: clamp(y, height),
            screenWidth: width,
            screenHeight: height,
          }),
        )
      })
    },
    key(keycode, shift = false, at) {
      const inject = () =>
        orca.sendScrcpyInOrder(target, () => {
          if (!shift) return press('down', keycode) && press('up', keycode)
          // Text fields select only while SHIFT is held down.
          return (
            press('down', KEYCODE_SHIFT_LEFT, META_SHIFT) &&
            press('down', keycode, META_SHIFT) &&
            press('up', keycode, META_SHIFT) &&
            press('up', KEYCODE_SHIFT_LEFT)
          )
        })
      const usage = at ? orca.usKeyboardUsageForKey(at.code, at.key, shift) : null
      void (usage === null ? inject() : orca.sendScrcpyHidKey(target, { usage, shift }, inject))
    },
    async typed(text, code, shift) {
      const inject = () => orca.sendScrcpyText(target, text)
      const usage = orca.usKeyboardUsageForKey(code, text, shift)
      await (usage === null ? inject() : orca.sendScrcpyHidKey(target, { usage, shift }, inject))
    },
    async text(text, paste = false) {
      await orca.sendScrcpyText(target, text, { paste })
    },
    onCopied(cb) {
      copiedCbs.push(cb)
    },
    close() {
      finish()
    },
  }
}
