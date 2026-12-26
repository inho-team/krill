import { orca } from './orca-runtime.js'

/** One piece of H.264 video from serve-sim. Everything is Annex-B, so the same player as for scrcpy video decodes it. */
export type ServeSimVideoPacket = {
  kind: 'config' | 'key' | 'delta'
  data: Uint8Array
  /** Picture size for config. Absent if it cannot be read. */
  size?: { width: number; height: number }
}

/** The H.264 path at the same place as the MJPEG path. Absent for an unknown path. */
export function serveSimVideoPath(streamPath: string): string | undefined {
  return streamPath.endsWith('/stream.mjpeg') ? streamPath.replace(/\.mjpeg$/, '.avcc') : undefined
}

const START_CODE = [0, 0, 0, 1]

/** Converts the SPS and PPS of an avcC configuration (ISO 14496-15) to Annex-B. */
function describe(avcc: Uint8Array): { data: Uint8Array; lengthSize: number } {
  const view = new DataView(avcc.buffer, avcc.byteOffset, avcc.byteLength)
  const out: number[] = []
  let at = 5
  // The SPS count is the low five bits; the PPS count is one byte.
  for (const mask of [0x1f, 0xff]) {
    let count = view.getUint8(at++) & mask
    for (; count > 0; count--) {
      const length = view.getUint16(at)
      if (at + 2 + length > avcc.length) throw new Error('The serve-sim video configuration is truncated')
      out.push(...START_CODE, ...avcc.subarray(at + 2, at + 2 + length))
      at += 2 + length
    }
  }
  return { data: Uint8Array.from(out), lengthSize: (view.getUint8(4) & 3) + 1 }
}

/** Converts NALs with a length prefix into NALs with a start code. */
function annexB(data: Uint8Array, lengthSize: number): Uint8Array {
  const parts: Uint8Array[] = []
  for (let at = 0; at < data.length;) {
    let length = 0
    for (let i = 0; i < lengthSize; i++) length = length * 256 + (data[at + i] ?? 0)
    at += lengthSize
    if (length === 0 || at + length > data.length)
      throw new Error('The length of a serve-sim video chunk does not match')
    parts.push(Uint8Array.from(START_CODE), data.subarray(at, at + length))
    at += length
  }
  return Buffer.concat(parts)
}

/** Reads the body of `/stream.avcc`. Throws if the format is off. */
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
