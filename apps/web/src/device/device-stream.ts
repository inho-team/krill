import { decodeDeviceFrame, type DeviceInput, type DeviceStatus } from '@krill/protocol'
import type { DeviceConnection, DeviceHandlers } from '../api/client.js'

/**
 * 기기 WS 한 연결의 화면 쪽: 상태를 나누고, JPEG(iOS)·H.264(Android) 프레임을 풀어 그릴 그림을 넘긴다.
 * React 없이 시험하도록 브라우저 기능(createImageBitmap, VideoDecoder)은 deps로 받는다.
 */
export type DeviceStreamDeps = {
  createImageBitmap?: (blob: Blob) => Promise<ImageBitmap>
  VideoDecoder?: typeof VideoDecoder
  EncodedVideoChunk?: typeof EncodedVideoChunk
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
  draw(image: DeviceImage, width: number, height: number): void
  /** WS가 닫혔다(닫기 코드). 스트림이 스스로 닫은 것은 알리지 않는다. */
  closed(code: number): void
}

/** 상태는 그대로 두고 코드만 붙여 오는 입력 오류(서버 device-ws.ts). */
const NOTICE_CODES = new Set(['bad_input', 'input_failed'])

const NAL_SPS = 7

/** Annex-B config(SPS·PPS)의 SPS에서 WebCodecs 코덱 문자열 `avc1.PPCCLL`을 만든다. 없으면 undefined. */
export function h264CodecString(annexB: Uint8Array): string | undefined {
  for (let i = 0; i + 3 < annexB.length; i++) {
    if (annexB[i] !== 0 || annexB[i + 1] !== 0 || annexB[i + 2] !== 1) continue
    const h = i + 3
    if ((annexB[h]! & 0x1f) !== NAL_SPS || h + 3 >= annexB.length) continue
    const hex = (b: number) => b.toString(16).padStart(2, '0')
    return `avc1.${hex(annexB[h + 1]!)}${hex(annexB[h + 2]!)}${hex(annexB[h + 3]!)}`
  }
  return undefined
}

export type DeviceStream = { send(input: DeviceInput): void; close(): void }

export function createDeviceStream(opts: {
  connect(handlers: DeviceHandlers): DeviceConnection
  deps: DeviceStreamDeps
  sink: DeviceStreamSink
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

  // ── H.264: config에서 configure, 키프레임부터 decode, config는 다음 키프레임 앞에 붙인다. ──
  let decoder: VideoDecoder | undefined
  let codec: string | undefined
  let config: Uint8Array | undefined
  let waitingKey = true
  const ensureDecoder = () => {
    if (decoder || !deps.VideoDecoder) return decoder
    decoder = new deps.VideoDecoder({
      output: (frame) => {
        if (!disposed) sink.draw(frame, frame.displayWidth, frame.displayHeight)
        frame.close()
      },
      // 디코더가 망가지면 다음 config·키프레임에서 다시 설정한다.
      error: () => {
        decoder = undefined
        codec = undefined
        waitingKey = true
      },
    })
    return decoder
  }
  const onConfig = (data: Uint8Array) => {
    const next = h264CodecString(data)
    const d = ensureDecoder()
    if (!d || !next) return
    // 회전 등으로 SPS가 바뀌면 다시 설정한다.
    if (next !== codec || d.state !== 'configured') {
      try {
        if (d.state === 'configured') d.reset()
        d.configure({ codec: next, optimizeForLatency: true })
        codec = next
      } catch {
        codec = undefined
        return
      }
    }
    config = data.slice()
    waitingKey = true
  }
  const onPacket = (key: boolean, data: Uint8Array, ptsMs: number) => {
    const d = decoder
    const Chunk = deps.EncodedVideoChunk
    if (!d || !Chunk || d.state !== 'configured') return
    if (!key && waitingKey) return
    let chunk = data
    if (key && config) {
      chunk = new Uint8Array(config.length + data.length)
      chunk.set(config, 0)
      chunk.set(data, config.length)
      config = undefined
    }
    try {
      d.decode(new Chunk({ type: key ? 'key' : 'delta', timestamp: Math.round(ptsMs * 1000), data: chunk }))
      if (key) waitingKey = false
    } catch {
      waitingKey = true
    }
  }

  const conn = opts.connect({
    status: (s) => {
      if (disposed) return
      if (s.code && NOTICE_CODES.has(s.code)) sink.notice(s.code)
      else sink.status(s)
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
      } else if (f.kind === 2) onConfig(f.data)
      else onPacket(f.kind === 3, f.data, f.ptsMs)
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
      if (decoder && decoder.state !== 'closed') decoder.close()
      decoder = undefined
    },
  }
}
