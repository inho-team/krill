import { decodeDeviceFrame, type DeviceInput, type DeviceStatus } from '@pitter/protocol'
import type { DeviceConnection, DeviceHandlers } from '../api/client.js'
import { createH264Player } from './h264-player.js'

export { h264CodecString } from './h264-player.js'

/**
 * 기기 WS 한 연결의 화면 쪽: 상태를 나누고, JPEG(iOS)·H.264(Android) 프레임을 풀어 그릴 그림을 넘긴다.
 * React 없이 시험하도록 브라우저 기능(createImageBitmap, VideoDecoder)은 deps로 받는다.
 */
export type DeviceStreamDeps = {
  createImageBitmap?: (blob: Blob) => Promise<ImageBitmap>
  VideoDecoder?: typeof VideoDecoder
  EncodedVideoChunk?: typeof EncodedVideoChunk
  /**
   * 있으면, 넣은 프레임이 그림으로 나오지 않는 하드웨어 디코더를 소프트웨어로 바꾼다. 바꾼 뒤에는 true가 되어
   * 다시 붙어도 이어진다. 없으면 브라우저가 고른 디코더만 쓴다.
   */
  softDecode?: boolean
}

/** 브라우저에 있는 기능 그대로. */
export function browserDeps(): DeviceStreamDeps {
  const g = globalThis as Partial<typeof globalThis>
  return {
    ...(g.createImageBitmap ? { createImageBitmap: (b: Blob) => g.createImageBitmap!(b) } : {}),
    ...(g.VideoDecoder ? { VideoDecoder: g.VideoDecoder } : {}),
    ...(g.EncodedVideoChunk ? { EncodedVideoChunk: g.EncodedVideoChunk } : {}),
  }
}

/** Android 화면(H.264)을 풀 수 있는지. */
export const canDecodeH264 = (deps: DeviceStreamDeps) => !!deps.VideoDecoder && !!deps.EncodedVideoChunk

/** 그릴 수 있는 그림(ImageBitmap·VideoFrame). 그린 뒤 스트림이 닫는다. */
export type DeviceImage = CanvasImageSource & { close(): void }

export type DeviceStreamSink = {
  /** 세션 상태가 바뀌었다(입력 오류 알림은 notice로 따로 온다). */
  status(s: DeviceStatus): void
  /** 상태를 바꾸지 않는 잠깐 알림(bad_input·input_failed 등). */
  notice(code: string): void
  /** 기기에서 글을 복사했다. */
  copied?(text: string): void
  draw(image: DeviceImage, width: number, height: number): void
  /** WS가 닫혔다(닫기 코드). 스트림이 스스로 닫은 것은 알리지 않는다. */
  closed(code: number): void
}

/** 상태는 그대로 두고 코드만 붙여 오는 입력 오류(서버 device-ws.ts). */
const NOTICE_CODES = new Set(['bad_input', 'input_failed'])

/** 디코더 대기열이 이만큼 차면 쌓지 않고 다음 키프레임까지 버린다(orca emulator-pane AVCC_MAX_DECODE_QUEUE와 같다). */
const MAX_DECODE_QUEUE = 8
/** 출력 없이 연달아 난 디코더 오류가 이만큼을 넘으면 error로 알린다. */
const MAX_DECODER_FAILURES = 3

export type DeviceStream = { send(input: DeviceInput): void; close(): void }

export function createDeviceStream(opts: {
  connect(handlers: DeviceHandlers): DeviceConnection
  deps: DeviceStreamDeps
  sink: DeviceStreamSink
  /** 서버가 이 기기의 화면을 JPEG로도 줄 수 있다(iOS). H.264를 풀지 못하면 JPEG로 받는다. */
  jpeg?: boolean
}): DeviceStream {
  const { deps, sink } = opts
  let disposed = false

  // ── JPEG: 푸는 중에 온 프레임은 마지막 것만 남긴다(느린 화면은 중간을 버린다). ──
  let decoding = false
  let pendingJpeg: { data: Uint8Array; width: number; height: number } | undefined
  const decodeJpeg = (f: { data: Uint8Array; width: number; height: number }) => {
    const make = deps.createImageBitmap
    if (!make) return
    decoding = true
    // data는 받은 버퍼 위의 보기라 Blob으로 복사해 둔다.
    make(new Blob([f.data as BlobPart], { type: 'image/jpeg' }))
      .then(
        (bmp) => {
          if (disposed) return bmp.close()
          sink.draw(bmp, f.width || bmp.width, f.height || bmp.height)
          bmp.close()
        },
        () => undefined,
      )
      .finally(() => {
        decoding = false
        const next = pendingJpeg
        pendingJpeg = undefined
        if (next && !disposed) decodeJpeg(next)
      })
  }

  // ── H.264: 재생기가 오류 뒤 다음 키프레임에서 다시 세운다. 여기서는 실패를 세어 그만둘 때를 정한다. ──
  let failures = 0
  let failed = false
  // 첫 상태가 와야 연결이 열린 것이라, 그 전에 정해진 부탁은 들고 있다가 보낸다.
  let ready = false
  let jpegOnly = !!opts.jpeg && !canDecodeH264(deps)
  const askJpeg = () => {
    jpegOnly = true
    if (ready) conn.send({ type: 'video', want: 'jpeg' })
  }
  const player = createH264Player({
    deps,
    maxQueue: MAX_DECODE_QUEUE,
    onImage: (image, width, height) => {
      failures = 0
      sink.draw(image, width, height)
    },
    onError: (kind) => {
      if (kind === 'decode' && ++failures <= MAX_DECODER_FAILURES) return
      if (opts.jpeg) {
        player.close()
        return askJpeg()
      }
      // 다시 세워도 안 되면 error로 알려 다시 열기를 보이게 한다.
      failed = true
      player.close()
      sink.status({ type: 'status', state: 'error', code: 'decode_failed' })
    },
    onDrop: () => {
      if (opts.jpeg) conn.send({ type: 'video', want: 'key' })
    },
  })

  const conn: DeviceConnection = opts.connect({
    status: (s) => {
      if (disposed) return
      if (!ready) {
        ready = true
        if (jpegOnly) askJpeg()
      }
      if (s.type === 'copied') return sink.copied?.(s.text)
      if (s.code && NOTICE_CODES.has(s.code)) sink.notice(s.code)
      // 그리기가 망가진 뒤에는 서버의 live가 error 덮개를 지우지 않게 한다.
      else if (!(failed && s.state === 'live')) sink.status(s)
    },
    frame: (b) => {
      if (disposed) return
      let f: ReturnType<typeof decodeDeviceFrame>
      try {
        f = decodeDeviceFrame(b)
      } catch {
        return
      }
      if (f.kind === 1) {
        if (decoding) pendingJpeg = { data: f.data.slice(), width: f.width, height: f.height }
        else decodeJpeg(f)
      } else if (jpegOnly) return
      else if (f.kind === 2) player.config(f.data)
      else player.packet(f.kind === 3, f.data, f.ptsMs)
    },
    closed: (code) => {
      if (!disposed) sink.closed(code)
    },
  })

  return {
    send: (input) => {
      if (!disposed) conn.send(input)
    },
    close: () => {
      if (disposed) return
      disposed = true
      pendingJpeg = undefined
      conn.close()
      player.close()
    },
  }
}
