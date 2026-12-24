import * as z from 'zod'

export const EmulatorDeviceSummary = z.object({
  hostId: z.string(),
  /** '<platform>:<orca 기기 id>' */
  id: z.string(),
  platform: z.enum(['ios', 'android']),
  name: z.string(),
  state: z.enum(['booted', 'booting', 'shutdown']),
  /** OS 이름과 버전(예: 'iOS 27.2', 'Android 16 · API 36'). */
  os: z.string().optional(),
  /** 켜거나 끌 수 없는 실제 휴대폰. */
  physical: z.literal(true).optional(),
  /** 마지막으로 쓴 때(ISO). */
  lastUsedAt: z.string().optional(),
  /** 열 수 없는 까닭. 없으면 열 수 있다. */
  unavailable: z.string().optional(),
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
  /** 그림을 바로 세우려면 시계 방향으로 돌릴 각도. iOS는 가로로 눕혀도 그림이 세로로 온다. */
  turn: z.union([z.literal(90), z.literal(-90), z.literal(180)]).optional(),
  /** 실제 휴대폰이라 여기서 끌 수 없다. */
  physical: z.literal(true).optional(),
  /** Xcode의 Device Hub가 입력을 가로채 누르거나 친 것이 닿지 않는다. */
  blocked: z.literal(true).optional(),
})
export type DeviceStatus = z.infer<typeof DeviceStatus>

/** 한 번에 보내는 글의 길이. 더 긴 글은 나눠 보낸다. */
export const DEVICE_TEXT_MAX = 10_000
/** 기기에서 복사한 글(Android). 이 컴퓨터의 클립보드에 넣는다. */
export const DeviceCopied = z.object({ type: z.literal('copied'), text: z.string() })
export type DeviceCopied = z.infer<typeof DeviceCopied>

const DeviceKeyCode = z.string().max(20).optional()

export const DeviceInput = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('touch'),
    phase: z.enum(['begin', 'move', 'end']),
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    /** 시작한 자리의 iOS 화면 가장자리(1 왼쪽, 2 위, 3 아래, 4 오른쪽). 홈 막대를 끌 때 보낸다. */
    edge: z.number().int().min(1).max(4).optional(),
  }),
  /** paste면 줄바꿈까지 글로 한 번에 붙여 넣는다. */
  z.object({
    type: z.literal('text'),
    text: z.string().max(DEVICE_TEXT_MAX),
    paste: z.literal(true).optional(),
    /** 자판에서 친 글자 하나일 때 누른 자리(KeyboardEvent.code)와 Shift. */
    code: DeviceKeyCode,
    shift: z.literal(true).optional(),
  }),
  z.object({
    type: z.literal('key'),
    key: z.enum([
      'enter',
      'backspace',
      'escape',
      'tab',
      'arrowUp',
      'arrowDown',
      'arrowLeft',
      'arrowRight',
      'delete',
      'home',
      'end',
      'pageUp',
      'pageDown',
    ]),
    shift: z.literal(true).optional(),
    code: DeviceKeyCode,
  }),
  z.object({
    type: z.literal('button'),
    name: z.enum(['home', 'back', 'lock', 'recents', 'volumeUp', 'volumeDown']),
  }),
  z.object({ type: z.literal('rotate') }),
  /** 이 화면으로 오는 영상. key는 다시 그릴 키프레임을 바로 달라는 것이고, jpeg는 H.264를 풀지 못한다는 것이다. */
  z.object({ type: z.literal('video'), want: z.enum(['key', 'jpeg']) }),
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
