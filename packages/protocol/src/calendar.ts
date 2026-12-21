import * as z from 'zod'

const time = z.union([z.literal(''), z.iso.time({ precision: -1 })])
const fields = z
  .strictObject({
    title: z.string().trim().min(1).max(200),
    date: z.iso.date(),
    time,
    end: time,
    note: z.string().max(4000),
    repeat: z.enum(['once', 'daily', 'weekly', 'monthly']),
  })
  .refine((x) => (x.time ? x.end > x.time : !x.end))
const target = { id: z.string().regex(/^[a-zA-Z0-9_-]{1,1024}$/), version: z.string().min(1).max(1024) }
export const CalendarChange = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('create'), event: fields }),
  z.strictObject({ type: z.literal('update'), ...target, event: fields.refine((e) => e.repeat === 'once') }),
  z.strictObject({ type: z.literal('delete'), ...target }),
])
export type CalendarChange = z.infer<typeof CalendarChange>
export type CalendarFields = z.infer<typeof fields>
export type CalendarEvent = CalendarFields & {
  id: string
  version: string
  locked: boolean
  recurring: boolean
  lastDate: string
}
export type CalendarStatus = { connected: boolean; available: boolean; manage: boolean; temporary: boolean }
export type CalendarClient = {
  status(): Promise<CalendarStatus>
  connect(): Promise<CalendarStatus>
  disconnect(): Promise<CalendarStatus>
  list(month: string): Promise<CalendarEvent[]>
  write(change: CalendarChange): Promise<void>
}
