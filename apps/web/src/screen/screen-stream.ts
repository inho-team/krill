import { decodeDeviceFrame, type ScreenInput, type ScreenStatus } from '@pitter/protocol'
import type { ScreenConnection, ScreenHandlers } from '../api/client.js'
import type { DeviceImage, DeviceStreamDeps } from '../device/device-stream.js'
import { createH264Player } from '../device/h264-player.js'

/** The state arrives again with every daemon ping (5 seconds). Two misses count as disconnected. */
const ALIVE_MS = 12_000

export type ScreenLost = { code: number } | 'silent' | 'decode_failed'

export type ScreenSink = {
  status(s: ScreenStatus): void
  /** The stream closes the image after drawing. */
  draw(image: DeviceImage, width: number, height: number): void
  /** Can no longer be viewed. Called only once, after closing itself. Not reported when the user of the stream closed it. */
  lost(why: ScreenLost): void
}

export type ScreenStream = {
  send(input: ScreenInput): void
  /** The images now inside the decoder are stale. When they come out, only ack them without passing to draw. */
  markStale(): void
  close(): void
}

/**
 * One screen WS connection: playback, ack, and liveness checks. There are no periodic keyframes, so frames are never selectively dropped,
 * and a broken decoder ends the connection (a new connection always starts with the config and a keyframe).
 */
export function createScreenStream(opts: {
  connect(handlers: ScreenHandlers): ScreenConnection
  deps: DeviceStreamDeps
  sink: ScreenSink
  aliveMs?: number
}): ScreenStream {
  const { deps, sink, aliveMs = ALIVE_MS } = opts
  let closed = false
  let received = 0
  let acked = 0
  /** How many of the coming images are stale. The decoder outputs in input order. */
  let stale = 0
  let timer: ReturnType<typeof setTimeout> | undefined

  const player = createH264Player({
    deps,
    onImage: (image, width, height) => {
      if (stale > 0) stale--
      else sink.draw(image, width, height)
      ack()
    },
    onError: () => lose('decode_failed'),
  })

  /** Received frames minus those still inside the decoder. Sent only when it has grown. */
  const ack = () => {
    const frames = received - player.decoding
    if (closed || frames <= acked) return
    acked = frames
    conn.send({ type: 'ack', frames })
  }
  const close = () => {
    closed = true
    clearTimeout(timer)
    conn.close()
    player.close()
  }
  const lose = (why: ScreenLost) => {
    if (closed) return
    close()
    sink.lost(why)
  }
  const heard = () => {
    clearTimeout(timer)
    timer = setTimeout(() => lose('silent'), aliveMs)
  }

  const conn = opts.connect({
    status: (s) => {
      if (closed) return
      heard()
      sink.status(s)
    },
    frame: (b) => {
      if (closed) return
      heard()
      let f: ReturnType<typeof decodeDeviceFrame>
      try {
        f = decodeDeviceFrame(b)
      } catch {
        return
      }
      if (f.kind === 2) {
        player.config(f.data)
        // If a config change flushed the decoder, the images inside do not come out.
        stale = Math.min(stale, player.decoding)
      } else if (f.kind === 3 || f.kind === 4) {
        received++
        player.packet(f.kind === 3, f.data, f.ptsMs)
      }
      ack()
    },
    closed: (code) => lose({ code }),
  })
  heard()

  return {
    send: (input) => {
      if (!closed) conn.send(input)
    },
    markStale: () => {
      stale = player.decoding
    },
    close: () => {
      if (!closed) close()
    },
  }
}
