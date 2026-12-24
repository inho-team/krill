// 화면 프레임의 머리. zod를 쓰지 않아 앱 안의 화면 페이지가 이 파일만 묶는다.
/** 프레임 종류: 1 jpeg, 2 h264-config, 3 h264-key, 4 h264-delta. */
export type DeviceFrameKind = 1 | 2 | 3 | 4

/** 머리 길이(바이트): u8 kind, u8 0, u16 width, u16 height, u16 0, f64 ptsMs(빅엔디언). */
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
    throw new Error(`기기 프레임이 ${DEVICE_FRAME_HEADER}바이트보다 짧습니다(${b.byteLength}바이트)`)
  }
  const view = new DataView(b)
  const kind = view.getUint8(0)
  if (kind < 1 || kind > 4) throw new Error(`모르는 기기 프레임 kind: ${kind}`)
  return {
    kind: kind as DeviceFrameKind,
    width: view.getUint16(2),
    height: view.getUint16(4),
    ptsMs: view.getFloat64(8),
    data: new Uint8Array(b, DEVICE_FRAME_HEADER),
  }
}
