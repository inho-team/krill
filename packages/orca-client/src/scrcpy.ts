import { createHash, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { Duplex } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { orca, type OrcaFrameBuffer } from './orca-runtime.js'
import type { AdbClient } from './adb.js'

/** vendor의 scrcpy-server v2.4(Apache-2.0, NOTICE.md 참고)의 sha256. 읽을 때마다 확인한다. */
export const SCRCPY_JAR_SHA256 = '93c272b7438605c055e127f7444064ed78fa9ca49f81156777fd201e79ce7ba3'
export const SCRCPY_SERVER_VERSION = '2.4'
/** 기기 안에 두는 jar 경로. orca 쪽 jar(`scrcpy-server.jar`)와 겹치지 않게 이름을 따로 쓴다. */
export const SCRCPY_DEVICE_JAR_PATH = '/data/local/tmp/krill-scrcpy-server-v2.4.jar'

/**
 * 저장소 안 vendor jar 경로(개발·시험용 기본값). 묶은 앱에서는 이 상대 경로가 맞지 않으므로
 * 앱이 jar를 함께 싣고 StartScrcpyOptions.jarPath로 넘긴다.
 */
export function defaultScrcpyJarPath(): string {
  return fileURLToPath(new URL('../vendor/scrcpy-server-v2.4', import.meta.url))
}
const DEVICE_NAME_BYTES = 64
const CODEC_META_BYTES = 12
/** 키프레임 간격(초). scrcpy 기본은 10초라 새 화면이 늦게 뜬다. */
const KEYFRAME_INTERVAL_SEC = 2
const DEFAULT_TIMEOUT_MS = 10_000
const RETRY_MS = 100

/** startScrcpy가 쓰는 AdbClient 부분. 시험에서 가짜로 바꾼다. */
export type ScrcpyAdb = Pick<AdbClient, 'shell' | 'push' | 'openService'>

export type ScrcpyPacket = { kind: 'config' | 'key' | 'delta'; ptsMs: number; data: Uint8Array }

export type ScrcpySession = {
  /** 영상 크기(회전하면 바뀐다). 터치 좌표 변환에 쓴다. */
  readonly width: number
  readonly height: number
  onPacket(cb: (p: ScrcpyPacket) => void): void
  onEnd(cb: (e?: Error) => void): void
  /** x, y는 0..1(화면 비율). 세션이 영상 크기로 바꾼다. */
  touch(action: 'down' | 'move' | 'up', x: number, y: number): void
  /** 이름 있는 키. code(KeyboardEvent.code)를 주면 되도록 기기에 붙인 자판으로 누른다. */
  key(keycode: number, shift?: boolean, at?: { code: string; key: string }): void
  /** 영문 자판에 없는 글자나 paste는 기기 클립보드로 붙여 넣는다. 한 번에 보내기에 길면 거절한다. */
  text(text: string, paste?: boolean): Promise<void>
  /** 자판에서 친 글자 하나. 영문 자판의 같은 자리 글자면 기기에 붙인 자판으로 눌러, 기기의 입력기가 받는다. */
  typed(text: string, code: string, shift: boolean): Promise<void>
  /** 기기에서 복사한 글. Pitter가 붙여 넣은 글은 알리지 않는다. */
  onCopied(cb: (text: string) => void): void
  close(): void
}

export type StartScrcpyOptions = {
  maxSize: number
  bitRate: number
  /** 소켓 열기·첫 영상까지 기다리는 한도(ms). 기본 10초. */
  timeoutMs?: number
  /** scrcpy-server jar 파일 경로. 기본은 defaultScrcpyJarPath(). sha256은 언제나 확인한다. */
  jarPath?: string
}

function loadJar(path: string): Buffer {
  const jar = readFileSync(path)
  const hash = createHash('sha256').update(jar).digest('hex')
  if (hash !== SCRCPY_JAR_SHA256) throw new Error(`scrcpy-server jar의 sha256이 고정값과 다르다: ${hash}`)
  return jar
}

/** scrcpy가 받는 부호 있는 32비트 scid를 16진 8자리로. */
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
    // scrcpy 2.4 CodecOption: `키[:형]=값`, 형을 생략하면 int. MediaFormat.KEY_I_FRAME_INTERVAL 값이 이 키다.
    `video_codec_options=i-frame-interval=${KEYFRAME_INTERVAL_SEC}`,
  ].join(' ')
}

/** orca scrcpy-stream-session의 확인과 같다. */
const UHID_KEYBOARD_PROBE = 'test -r /dev/uhid -a -w /dev/uhid && am get-config'

/** KEYCODE_SHIFT_LEFT, AMETA_SHIFT_ON | AMETA_SHIFT_LEFT_ON. */
const KEYCODE_SHIFT_LEFT = 59
const META_SHIFT = 0x41

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/** 서비스 소켓을 연다. 서버가 아직 듣지 않으면 한도 안에서 다시 시도한다. */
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
      // 서버 쉘이 먼저 끝났으면 소켓 오류가 아니라 그 원인으로 바로 실패한다.
      const cause = endCause()
      if (cause) throw cause
      if (Date.now() + RETRY_MS > deadline) throw e
      await sleep(RETRY_MS)
    }
  }
}

/**
 * 기기에서 scrcpy-server v2.4를 돌려 H.264 영상과 제어 소켓을 연다.
 * 순서: jar 확인·push → 서버 시작 → 영상 소켓(첫 소켓, 더미 바이트) → 제어 소켓.
 */
export async function startScrcpy(adb: ScrcpyAdb, serial: string, opts: StartScrcpyOptions): Promise<ScrcpySession> {
  const deadline = Date.now() + (opts.timeoutMs ?? DEFAULT_TIMEOUT_MS)
  const jar = loadJar(opts.jarPath ?? defaultScrcpyJarPath())

  // 기기 jar가 같으면 다시 올리지 않는다.
  const onDevice = (await adb.shell(serial, `sha256sum ${SCRCPY_DEVICE_JAR_PATH} 2>/dev/null`)).trim().split(/\s+/)[0]
  if (onDevice !== SCRCPY_JAR_SHA256) await adb.push(serial, SCRCPY_DEVICE_JAR_PATH, jar)

  // 이미 자판이 있는 기기에만 붙인다. 첫 자판을 붙이면 화면 구성이 바뀌어 앱이 다시 시작될 수 있다.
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
    ready?.reject(e ?? new Error('scrcpy 세션이 meta 전에 끝났다'))
    for (const cb of endCbs) cb(e)
  }

  // 어느 스트림이든 끝나거나 오류가 나면 세션이 끝난 것이다.
  const watch = (s: Duplex) => {
    s.on('error', (e: Error) => finish(e))
    s.on('close', () => finish())
    s.on('end', () => finish())
  }

  const scid = newScid()
  try {
    server = await adb.openService(serial, `shell:${serverCommand(scid, opts)}`)
    watch(server)
    // 서버 로그는 읽어서 흘려 보낸다(막히면 서버가 멈춘다).
    server.on('data', () => {})

    const endCause = () => (ended ? (endError ?? new Error('scrcpy 서버가 끝났다')) : undefined)
    video = await openWithRetry(adb, serial, `localabstract:scrcpy_${scid}`, deadline, endCause)
    watch(video)
    if (ended) throw endError ?? new Error('scrcpy 서버가 끝났다')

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
            // 회전하면 인코더가 새 SPS를 보낸다. 터치 좌표는 새 크기로 바꿔야 한다.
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

    // 제어 소켓은 두 번째로 연다(더미 바이트는 첫 소켓에만 온다).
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
        () => reject(new Error('scrcpy 영상 meta를 받지 못했다(시간 초과)')),
        Math.max(0, deadline - Date.now()),
      )
      ready = {
        resolve: () => (clearTimeout(timer), resolve()),
        reject: (e) => (clearTimeout(timer), reject(e)),
      }
      if (ended) ready.reject(endError ?? new Error('scrcpy 세션이 meta 전에 끝났다'))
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
      // 호출자가 붙기 전에 온 패킷(config 포함)을 먼저 준다.
      for (const p of backlog.splice(0)) cb(p)
    },
    onEnd(cb) {
      if (ended) cb(endError)
      else endCbs.push(cb)
    },
    touch(action, x, y) {
      // 크기는 차례가 됐을 때 본다. 기다리는 사이 화면이 돌면 서버가 옛 크기의 터치를 버린다.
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
          // 글 칸은 SHIFT를 누르고 있을 때만 고른다.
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
