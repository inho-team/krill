import type { DeviceImage, DeviceStreamDeps } from './device-stream.js'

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

export type H264Player = {
  config(data: Uint8Array): void
  packet(key: boolean, data: Uint8Array, ptsMs: number): void
  /** 디코더에 넣고 아직 나오지 않은 장수. 디코더를 비우거나 버리면 0이 된다. */
  readonly decoding: number
  close(): void
}

/** 첫 그림을 기다리는 시간. */
const STALL_MS = 3000

/**
 * H.264 재생기: config에서 configure, 키프레임부터 decode, config는 키프레임 앞에 붙인다.
 * 디코더가 망가지면 버리고 알린 뒤, 다음 키프레임에서 마지막 config로 새로 세운다. 그만둘지는 쓰는 쪽이 정한다.
 */
export function createH264Player(opts: {
  deps: DeviceStreamDeps
  /** 디코더 대기열이 이만큼 차면 다음 키프레임까지 버린다. 없으면 버리지 않는다. */
  maxQueue?: number
  /** 그린 뒤 재생기가 그림을 닫는다. */
  onImage(image: DeviceImage, width: number, height: number): void
  onError(kind: 'configure' | 'decode'): void
  /** 밀려서 버리기 시작했다. 키프레임이 드문 영상은 이때 새로 달라고 한다. */
  onDrop?(): void
}): H264Player {
  const { deps, maxQueue, onImage, onError, onDrop } = opts
  let closed = false
  let decoder: VideoDecoder | undefined
  let codec: string | undefined
  // 마지막 config(바이트·코덱)는 디코더 오류 뒤 새 디코더를 다시 세울 때 쓰려고 계속 들고 있는다.
  let lastConfig: { bytes: Uint8Array; codec: string } | undefined
  let prependConfig = false
  let waitingKey = true
  let decoding = 0

  /** 지금 디코더가 그림을 낸 적이 있는가. */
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
  /** 일부 하드웨어 디코더는 오류도 그림도 내지 않고 멈춘다. 첫 그림이 늦으면 소프트웨어로 바꾼다. */
  const watchStall = () => {
    if (deps.softDecode !== false || shown || stall) return
    stall = setTimeout(() => {
      if (closed || shown) return
      deps.softDecode = true
      dropDecoder()
      onError('decode')
    }, STALL_MS)
  }
  /** 마지막 config로 디코더를 (새로) 세운다. 실패하면 false. */
  const setup = (): boolean => {
    const Decoder = deps.VideoDecoder
    if (!Decoder || !lastConfig) return false
    try {
      if (!decoder) decoder = makeDecoder(Decoder)
      if (decoder.state === 'configured' && codec === lastConfig.codec) return true
      if (decoder.state === 'configured') {
        // 안에 있던 프레임은 나오지 않는다.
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

  /** config를 새로 받았으면 이 키프레임 앞에 붙인다. */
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
      // 회전 등으로 SPS가 바뀌면 다시 설정한다.
      if (!setup()) return
      prependConfig = true
      waitingKey = true
    },
    packet: (key, data, ptsMs) => {
      const Chunk = deps.EncodedVideoChunk
      if (!Chunk || closed) return
      if (!key && waitingKey) return
      // 오류로 버린 디코더는 키프레임에서 다시 세우고 config를 앞에 붙인다.
      if (key && (!decoder || decoder.state !== 'configured')) {
        if (!setup()) return
        prependConfig = true
      }
      const d = decoder
      if (!d || d.state !== 'configured') return
      // 느린 기기에서 디코더가 밀리면 지연이 끝없이 쌓인다. 버리고 다음 키프레임부터 다시 그린다.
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
        // 버려도 되는 쪽은 다음 키프레임을 기다리면 된다. 버리지 않는 쪽은 키프레임이 또 온다는 보장이 없다.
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
