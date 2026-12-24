import { orca } from './orca-runtime.js'

/** serve-sim의 H.264 영상 한 조각. 모두 Annex-B라 scrcpy 영상과 같은 재생기로 푼다. */
export type ServeSimVideoPacket = {
  kind: 'config' | 'key' | 'delta'
  data: Uint8Array
  /** config일 때 그림의 크기. 읽지 못하면 없다. */
  size?: { width: number; height: number }
}

/** MJPEG 경로와 같은 자리의 H.264 경로. 모르는 경로면 없다. */
export function serveSimVideoPath(streamPath: string): string | undefined {
  return streamPath.endsWith('/stream.mjpeg') ? streamPath.replace(/\.mjpeg$/, '.avcc') : undefined
}

const START_CODE = [0, 0, 0, 1]

/** avcC 설정(ISO 14496-15)의 SPS·PPS를 Annex-B로 바꾼다. */
function describe(avcc: Uint8Array): { data: Uint8Array; lengthSize: number } {
  const view = new DataView(avcc.buffer, avcc.byteOffset, avcc.byteLength)
  const out: number[] = []
  let at = 5
  // SPS 수는 아래 다섯 비트, PPS 수는 한 바이트다.
  for (const mask of [0x1f, 0xff]) {
    let count = view.getUint8(at++) & mask
    for (; count > 0; count--) {
      const length = view.getUint16(at)
      if (at + 2 + length > avcc.length) throw new Error('serve-sim 영상 설정이 잘렸다')
      out.push(...START_CODE, ...avcc.subarray(at + 2, at + 2 + length))
      at += 2 + length
    }
  }
  return { data: Uint8Array.from(out), lengthSize: (view.getUint8(4) & 3) + 1 }
}

/** 길이가 앞에 붙은 NAL들을 시작 코드가 붙은 NAL들로 바꾼다. */
function annexB(data: Uint8Array, lengthSize: number): Uint8Array {
  const parts: Uint8Array[] = []
  for (let at = 0; at < data.length;) {
    let length = 0
    for (let i = 0; i < lengthSize; i++) length = length * 256 + (data[at + i] ?? 0)
    at += lengthSize
    if (length === 0 || at + length > data.length) throw new Error('serve-sim 영상 조각의 길이가 맞지 않는다')
    parts.push(Uint8Array.from(START_CODE), data.subarray(at, at + length))
    at += length
  }
  return Buffer.concat(parts)
}

/** `/stream.avcc` 본문을 읽는다. 형식이 어긋나면 던진다. */
export function serveSimVideoReader(onPacket: (p: ServeSimVideoPacket) => void): (chunk: Uint8Array) => void {
  let lengthSize = 4
  const parser = new orca.AvccFrameParser((f) => {
    const bytes = new Uint8Array(f.bytes)
    if (!f.config) return onPacket({ kind: f.keyFrame ? 'key' : 'delta', data: annexB(bytes, lengthSize) })
    const config = describe(bytes)
    lengthSize = config.lengthSize
    const size = orca.parseH264SpsPictureSize(config.data)
    onPacket({ kind: 'config', data: config.data, ...(size ? { size } : {}) })
  })
  return (chunk) => parser.push(chunk)
}
