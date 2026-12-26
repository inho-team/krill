// Header of a screen frame. It does not use zod, so the screen page inside the app bundles only this file.
/** Frame kinds: 1 jpeg, 2 h264-config, 3 h264-key, 4 h264-delta. */
export type DeviceFrameKind = 1 | 2 | 3 | 4

/** Header length (bytes): u8 kind, u8 0, u16 width, u16 height, u16 0, f64 ptsMs (big-endian). */
export const DEVICE_FRAME_HEADER = 16

export function encodeDeviceFrame(
  kind: DeviceFrameKind,
  w: number,
  h: number,
  ptsMs: number,
  data: Uint8Array,
): Uint8Array {
  const out = new Uint8Array(DEVICE_FRAME_HEADER + data.length)
  const view = new DataView(out.buffer)
  view.setUint8(0, kind)
  view.setUint16(2, w)
  view.setUint16(4, h)
  view.setFloat64(8, ptsMs)
  out.set(data, DEVICE_FRAME_HEADER)
  return out
}

export function decodeDeviceFrame(b: ArrayBuffer): {
  kind: DeviceFrameKind
  width: number
  height: number
  ptsMs: number
  data: Uint8Array
} {
  if (b.byteLength < DEVICE_FRAME_HEADER) {
    throw new Error(`Device frame is shorter than ${DEVICE_FRAME_HEADER} bytes (${b.byteLength} bytes)`)
  }
  const view = new DataView(b)
  const kind = view.getUint8(0)
  if (kind < 1 || kind > 4) throw new Error(`Unknown device frame kind: ${kind}`)
  return {
    kind: kind as DeviceFrameKind,
    width: view.getUint16(2),
    height: view.getUint16(4),
    ptsMs: view.getFloat64(8),
    data: new Uint8Array(b, DEVICE_FRAME_HEADER),
  }
}
