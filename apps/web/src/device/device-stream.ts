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
/** 디코더 대기열이 이만큼 차면 쌓지 않고 다음 키프레임까지 버린다(orca emulator-pane AVCC_MAX_DECODE_QUEUE와 같다). */
const MAX_DECODE_QUEUE = 8
/** 출력 없이 연달아 난 디코더 오류가 이만큼을 넘으면 error로 알린다. */
const MAX_DECODER_FAILURES = 3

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

  // ── H.264: config에서 configure, 키프레임부터 decode, config는 키프레임 앞에 붙인다. ──
  // 마지막 config(바이트·코덱)는 디코더 오류 뒤 새 디코더를 다시 세울 때 쓰려고 계속 들고 있는다.
  let decoder: VideoDecoder | undefined
  let codec: string | undefined
  let lastConfig: { bytes: Uint8Array; codec: string } | undefined
  let prependConfig = false
  let waitingKey = true
  let failures = 0
  let failed = false
  /** 다시 세워도 안 되면 error로 알려 다시 열기를 보이게 한다. */
  const fail = () => {
    failed = true
    dropDecoder()
    sink.status({ type: 'status', state: 'error', code: 'decode_failed' })
  }
  const dropDecoder = () => {
    if (decoder && decoder.state !== 'closed') decoder.close()
    decoder = undefined
    codec = undefined
  }
  const makeDecoder = (Decoder: typeof VideoDecoder): VideoDecoder => {
    const d: VideoDecoder = new Decoder({
      output: (frame) => {
        failures = 0
        if (!disposed) sink.draw(frame, frame.displayWidth, frame.displayHeight)
        frame.close()
      },
      // 디코더가 망가지면 버리고, 다음 키프레임에서 마지막 config로 새 디코더를 세운다.
      error: () => {
        if (disposed || decoder !== d) return
        dropDecoder()
        waitingKey = true
        if (++failures > MAX_DECODER_FAILURES) fail()
      },
    })
    return d
  }
  /** 마지막 config로 디코더를 (새로) 세운다. 실패하면 false. */
  const setup = (): boolean => {
    const Decoder = deps.VideoDecoder
    if (!Decoder || !lastConfig || failed) return false
    try {
      if (!decoder) decoder = makeDecoder(Decoder)
      if (decoder.state === 'configured' && codec === lastConfig.codec) return true
      if (decoder.state === 'configured') decoder.reset()
      decoder.configure({ codec: lastConfig.codec, optimizeForLatency: true })
      codec = lastConfig.codec
      return true
    } catch {
      fail()
      return false
    }
  }
  const onConfig = (data: Uint8Array) => {
    const next = h264CodecString(data)
    if (!next || failed) return
    lastConfig = { bytes: data.slice(), codec: next }
    // 회전 등으로 SPS가 바뀌면 다시 설정한다.
    if (!setup()) return
    prependConfig = true
    waitingKey = true
  }
  const onPacket = (key: boolean, data: Uint8Array, ptsMs: number) => {
    const Chunk = deps.EncodedVideoChunk
    if (!Chunk || failed) return
    if (!key && waitingKey) return
    // 오류로 버린 디코더는 키프레임에서 다시 세우고 config를 앞에 붙인다.
    if (key && (!decoder || decoder.state !== 'configured')) {
      if (!setup()) return
      prependConfig = true
    }
    const d = decoder
    if (!d || d.state !== 'configured') return
    // 느린 기기에서 디코더가 밀리면 지연이 끝없이 쌓인다. 버리고 다음 키프레임부터 다시 그린다.
    if (d.decodeQueueSize >= MAX_DECODE_QUEUE) {
      waitingKey = true
      return
    }
    let chunk = data
    if (key && prependConfig && lastConfig) {
      chunk = new Uint8Array(lastConfig.bytes.length + data.length)
      chunk.set(lastConfig.bytes, 0)
      chunk.set(data, lastConfig.bytes.length)
      prependConfig = false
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
      dropDecoder()
    },
  }
}
