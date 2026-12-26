import * as z from 'zod'

export const EmulatorDeviceSummary = z.object({
  hostId: z.string(),
  /** '<platform>:<orca device id>' */
  id: z.string(),
  platform: z.enum(['ios', 'android']),
  name: z.string(),
  state: z.enum(['booted', 'booting', 'shutdown']),
  /** OS name and version (for example 'iOS 27.2', 'Android 16 · API 36'). */
  os: z.string().optional(),
  /** A real phone that cannot be turned on or off. */
  physical: z.literal(true).optional(),
  /** When it was last used (ISO). */
  lastUsedAt: z.string().optional(),
  /** Why it cannot be opened. If absent, it can be opened. */
  unavailable: z.string().optional(),
  /** The name is the AVD name. Run numbers (serial) are reused. */
  avd: z.boolean().optional(),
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
  /** Clockwise angle by which to rotate the image so that it is upright. On iOS the image comes in portrait even in landscape. */
  turn: z.union([z.literal(90), z.literal(-90), z.literal(180)]).optional(),
  /** It is a real phone and cannot be turned off here. */
  physical: z.literal(true).optional(),
  /** Xcode's Device Hub intercepts input, so taps and typing do not reach it. */
  blocked: z.literal(true).optional(),
})
export type DeviceStatus = z.infer<typeof DeviceStatus>

/** Length of text sent at once. Longer text is sent in parts. */
export const DEVICE_TEXT_MAX = 10_000
/** Text copied on the device (Android). Put on this computer's clipboard. */
export const DeviceCopied = z.object({ type: z.literal('copied'), text: z.string() })
export type DeviceCopied = z.infer<typeof DeviceCopied>

const DeviceKeyCode = z.string().max(20).optional()

export const DeviceInput = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('touch'),
    phase: z.enum(['begin', 'move', 'end']),
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    /** The iOS screen edge where it started (1 left, 2 top, 3 bottom, 4 right). Sent when dragging the home bar. */
    edge: z.number().int().min(1).max(4).optional(),
  }),
  /** With paste, the text is pasted at once, line breaks included. */
  z.object({
    type: z.literal('text'),
    text: z.string().max(DEVICE_TEXT_MAX),
    paste: z.literal(true).optional(),
    /** For a single character typed on the keyboard, the key position (KeyboardEvent.code) and Shift. */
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
  /** Video coming to this screen. key asks for a keyframe right away for redrawing, and jpeg says that H.264 cannot be decoded. */
  z.object({ type: z.literal('video'), want: z.enum(['key', 'jpeg']) }),
])
export type DeviceInput = z.infer<typeof DeviceInput>

export * from './device-frame.js'
