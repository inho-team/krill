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

export * from './device-frame.js'
