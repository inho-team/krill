import { decodeDeviceFrame, type DeviceInput, type DeviceStatus } from '@pitter/protocol'
import type { DeviceConnection, DeviceHandlers } from '../api/client.js'
import { createH264Player } from './h264-player.js'

export { h264CodecString } from './h264-player.js'

/**
 * The screen side of one device WS connection: splits off the state, and decodes JPEG (iOS) and H.264 (Android) frames into images to draw.
 * Takes browser features (createImageBitmap, VideoDecoder) through deps so it can be tested without React.
 */
export type DeviceStreamDeps = {
  createImageBitmap?: (blob: Blob) => Promise<ImageBitmap>
  VideoDecoder?: typeof VideoDecoder
  EncodedVideoChunk?: typeof EncodedVideoChunk
  /**
   * If present, switches a hardware decoder that yields no images from its frames to software. Becomes true after switching,
   * so it carries over a reconnect. Without it, uses only the decoder the browser picks.
   */
  softDecode?: boolean
}

/** The browser's own features as they are. */
export function browserDeps(): DeviceStreamDeps {
  const g = globalThis as Partial<typeof globalThis>
  return {
    ...(g.createImageBitmap ? { createImageBitmap: (b: Blob) => g.createImageBitmap!(b) } : {}),
    ...(g.VideoDecoder ? { VideoDecoder: g.VideoDecoder } : {}),
    ...(g.EncodedVideoChunk ? { EncodedVideoChunk: g.EncodedVideoChunk } : {}),
  }
}

/** Whether Android screens (H.264) can be decoded. */
export const canDecodeH264 = (deps: DeviceStreamDeps) => !!deps.VideoDecoder && !!deps.EncodedVideoChunk

/** An image that can be drawn (ImageBitmap, VideoFrame). The stream closes it after drawing. */
export type DeviceImage = CanvasImageSource & { close(): void }

export type DeviceStreamSink = {
  /** The session state changed (input error notices arrive separately through notice). */
  status(s: DeviceStatus): void
  /** A brief notice that does not change the state (bad_input, input_failed and so on). */
  notice(code: string): void
  /** Text was copied on the device. */
  copied?(text: string): void
  draw(image: DeviceImage, width: number, height: number): void
  /** The WS closed (close code). Not reported when the stream closed it itself. */
  closed(code: number): void
}

/** Input errors that arrive as a code with the state unchanged (server's device-ws.ts). */
const NOTICE_CODES = new Set(['bad_input', 'input_failed'])

/** When the decoder queue is this full, drops frames until the next keyframe instead of piling up (same as orca emulator-pane AVCC_MAX_DECODE_QUEUE). */
const MAX_DECODE_QUEUE = 8
/** More than this many decoder errors in a row without output is reported as error. */
const MAX_DECODER_FAILURES = 3

export type DeviceStream = { send(input: DeviceInput): void; close(): void }

export function createDeviceStream(opts: {
  connect(handlers: DeviceHandlers): DeviceConnection
  deps: DeviceStreamDeps
  sink: DeviceStreamSink
  /** The server can also give this device's screen as JPEG (iOS). Received as JPEG if H.264 cannot be decoded. */
  jpeg?: boolean
}): DeviceStream {
  const { deps, sink } = opts
  let disposed = false

  // ── JPEG: of the frames that arrive while decoding, keeps only the last (a slow screen drops those in between). ──
  let decoding = false
  let pendingJpeg: { data: Uint8Array; width: number; height: number } | undefined
  const decodeJpeg = (f: { data: Uint8Array; width: number; height: number }) => {
    const make = deps.createImageBitmap
    if (!make) return
    decoding = true
    // data is a view over the received buffer, so it is copied into a Blob.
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

  // ── H.264: the player is rebuilt at the next keyframe after an error. Here, failures are counted to decide when to give up. ──
  let failures = 0
  let failed = false
  // The connection is open only once the first state arrives, so a request decided earlier is held until then.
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
      // If rebuilding does not help either, reports error so that reopening is offered.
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
      // After drawing has broken, keeps the server's live from clearing the error cover.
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
