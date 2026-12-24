import * as z from 'zod'

export const EmulatorDeviceSummary = z.object({
  hostId: z.string(),
  /** '<platform>:<orca 기기 id>' */
  id: z.string(),
  platform: z.enum(['ios', 'android']),
  name: z.string(),
  runtime: z.string().optional(),
  unavailable: z.boolean().optional(),
  avd: z.boolean().optional(),
  state: z.enum(['booted', 'shutdown']),
})
export type EmulatorDeviceSummary = z.infer<typeof EmulatorDeviceSummary>

const Availability = z.object({ available: z.boolean(), message: z.string().optional() })

export const DeviceListResponse = z.object({
  devices: z.array(EmulatorDeviceSummary),
  ios: Availability,
  android: Availability,
})
export type DeviceListResponse = z.infer<typeof DeviceListResponse>

export const DeviceOpenResponse = z.object({ session: z.string() })
export type DeviceOpenResponse = z.infer<typeof DeviceOpenResponse>

export const DeviceStatus = z.object({
  type: z.literal('status'),
  state: z.enum(['starting', 'live', 'reconnecting', 'disconnected', 'error']),
  code: z.string().optional(),
  message: z.string().optional(),
  width: z.number().optional(),
  height: z.number().optional(),
})
export type DeviceStatus = z.infer<typeof DeviceStatus>

export const DeviceInput = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('touch'),
    phase: z.enum(['begin', 'move', 'end']),
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
  }),
  z.object({ type: z.literal('text'), text: z.string().max(300) }),
  z.object({
    type: z.literal('key'),
    key: z.enum(['enter', 'backspace', 'escape', 'tab', 'arrowUp', 'arrowDown', 'arrowLeft', 'arrowRight']),
  }),
  z.object({ type: z.literal('button'), name: z.enum(['home', 'back', 'lock']) }),
  z.object({ type: z.literal('rotate') }),
])
export type DeviceInput = z.infer<typeof DeviceInput>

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
