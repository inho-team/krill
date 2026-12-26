import type { DeviceImage, DeviceStreamDeps } from './device-stream.js'

const NAL_SPS = 7

/** Builds the WebCodecs codec string `avc1.PPCCLL` from the SPS in an Annex-B config (SPS and PPS). undefined if there is none. */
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

export type H264Player = {
  config(data: Uint8Array): void
  packet(key: boolean, data: Uint8Array, ptsMs: number): void
  /** Frames put into the decoder that have not come out yet. Becomes 0 when the decoder is flushed or discarded. */
  readonly decoding: number
  close(): void
}

/** How long to wait for the first image. */
const STALL_MS = 3000

/**
 * H.264 player: configure from config, decode from a keyframe, with config prepended to the keyframe.
 * When the decoder breaks, it is discarded and reported, then rebuilt from the last config at the next keyframe. The user of the player decides whether to give up.
 */
export function createH264Player(opts: {
  deps: DeviceStreamDeps
  /** When the decoder queue is this full, drops until the next keyframe. Without it, nothing is dropped. */
  maxQueue?: number
  /** The player closes the image after drawing. */
  onImage(image: DeviceImage, width: number, height: number): void
  onError(kind: 'configure' | 'decode'): void
  /** It fell behind and started dropping. Streams with rare keyframes ask for a new one at this point. */
  onDrop?(): void
}): H264Player {
  const { deps, maxQueue, onImage, onError, onDrop } = opts
  let closed = false
  let decoder: VideoDecoder | undefined
  let codec: string | undefined
  // Keeps the last config (bytes, codec) so a new decoder can be rebuilt after a decoder error.
  let lastConfig: { bytes: Uint8Array; codec: string } | undefined
  let prependConfig = false
  let waitingKey = true
  let decoding = 0

  /** Whether the current decoder has ever produced an image. */
  let shown = false
  let stall: ReturnType<typeof setTimeout> | undefined

  const dropDecoder = () => {
    clearTimeout(stall)
    stall = undefined
    if (decoder && decoder.state !== 'closed') decoder.close()
    decoder = undefined
    codec = undefined
    decoding = 0
    waitingKey = true
  }
  const makeDecoder = (Decoder: typeof VideoDecoder): VideoDecoder => {
    shown = false
    const d: VideoDecoder = new Decoder({
      output: (frame) => {
        if (decoder === d) shown = true
        if (decoder === d && decoding > 0) decoding--
        if (!closed) onImage(frame, frame.displayWidth, frame.displayHeight)
        frame.close()
      },
      error: () => {
        if (closed || decoder !== d) return
        dropDecoder()
        onError('decode')
      },
    })
    return d
  }
  /** Some hardware decoders stall without an error or an image. If the first image is late, switches to software. */
  const watchStall = () => {
    if (deps.softDecode !== false || shown || stall) return
    stall = setTimeout(() => {
      if (closed || shown) return
      deps.softDecode = true
      dropDecoder()
      onError('decode')
    }, STALL_MS)
  }
  /** Builds a (new) decoder from the last config. false on failure. */
  const setup = (): boolean => {
    const Decoder = deps.VideoDecoder
    if (!Decoder || !lastConfig) return false
    try {
      if (!decoder) decoder = makeDecoder(Decoder)
      if (decoder.state === 'configured' && codec === lastConfig.codec) return true
      if (decoder.state === 'configured') {
        // The frames inside do not come out.
        decoder.reset()
        decoding = 0
      }
      decoder.configure({
        codec: lastConfig.codec,
        optimizeForLatency: true,
        ...(deps.softDecode ? { hardwareAcceleration: 'prefer-software' } : {}),
      })
      codec = lastConfig.codec
      return true
    } catch {
      dropDecoder()
      onError('configure')
      return false
    }
  }

  /** If a new config arrived, prepends it to this keyframe. */
  const withConfig = (key: boolean, data: Uint8Array): Uint8Array => {
    if (!key || !prependConfig || !lastConfig) return data
    const chunk = new Uint8Array(lastConfig.bytes.length + data.length)
    chunk.set(lastConfig.bytes, 0)
    chunk.set(data, lastConfig.bytes.length)
    prependConfig = false
    return chunk
  }

  return {
    config: (data) => {
      const next = h264CodecString(data)
      if (!next || closed) return
      lastConfig = { bytes: data.slice(), codec: next }
      // Configures again when the SPS changes, for example after a rotation.
      if (!setup()) return
      prependConfig = true
      waitingKey = true
    },
    packet: (key, data, ptsMs) => {
      const Chunk = deps.EncodedVideoChunk
      if (!Chunk || closed) return
      if (!key && waitingKey) return
      // A decoder discarded after an error is rebuilt at a keyframe with config prepended.
      if (key && (!decoder || decoder.state !== 'configured')) {
        if (!setup()) return
        prependConfig = true
      }
      const d = decoder
      if (!d || d.state !== 'configured') return
      // On a slow device, a decoder that falls behind builds up delay without end. Drops, and draws again from the next keyframe.
      if (maxQueue !== undefined && d.decodeQueueSize >= maxQueue) {
        waitingKey = true
        onDrop?.()
        return
      }
      const chunk = withConfig(key, data)
      try {
        d.decode(new Chunk({ type: key ? 'key' : 'delta', timestamp: Math.round(ptsMs * 1000), data: chunk }))
        decoding++
        watchStall()
        if (key) waitingKey = false
      } catch {
        waitingKey = true
        // Where dropping is allowed, waiting for the next keyframe is enough. Where it is not, nothing guarantees another keyframe.
        if (maxQueue !== undefined) return
        dropDecoder()
        onError('decode')
      }
    },
    get decoding() {
      return decoding
    },
    close: () => {
      closed = true
      dropDecoder()
    },
  }
}
