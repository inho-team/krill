import * as z from 'zod'

const clock = z.union([z.literal(''), z.iso.time({ precision: -1 })])
const entry = z
  .strictObject({
    id: z.uuid().optional(),
    title: z.string().trim().min(1).max(200),
    date: z.iso.date(),
    time: clock,
    end: clock,
    repeat: z.enum(['once', 'daily', 'weekly', 'monthly']),
    note: z.string().max(4000),
    list: z.string().trim().max(40).optional(),
    tags: z.array(z.string().trim().min(1).max(32)).max(12).optional(),
    memberId: z.string().max(200).optional(),
    workflowId: z.string().max(200).optional(),
    ticketId: z.string().max(200),
    alert: z.boolean(),
    done: z.array(z.iso.date()).max(20000),
  })
  .refine(
    (x) =>
      !(x.memberId && x.workflowId) &&
      (!(x.alert || x.workflowId || x.memberId) || !!x.time) &&
      (!x.end || (!!x.time && x.end > x.time)),
  )
export type ScheduleItem = z.infer<typeof entry>
const revision = z.int().nonnegative()
export const ScheduleChange = z.union([
  z.strictObject({ revision, item: entry }),
  z.strictObject({ revision, remove: z.uuid() }),
])
export type ScheduleChange = z.infer<typeof ScheduleChange>
export type ScheduleSnapshot = { revision: number; items: ScheduleItem[]; zone: string }

export function occurs(x: Pick<ScheduleItem, 'date' | 'repeat'>, date: string) {
  if (date <= x.date) return date === x.date
  if (x.repeat === 'weekly') return new Date(date).getUTCDay() === new Date(x.date).getUTCDay()
  if (x.repeat === 'monthly') return date.slice(-2) === x.date.slice(-2)
  return x.repeat === 'daily'
}

export function changeSchedule(state: ScheduleSnapshot, change: ScheduleChange, newId: () => string) {
  const items = [...state.items]
  const id = 'remove' in change ? change.remove : change.item.id
  const index = items.findIndex((x) => x.id === id)
  if (state.revision !== change.revision || (id && index < 0)) return
  if ('remove' in change) items.splice(index, 1)
  else if (id) items[index] = change.item
  else items.push({ ...change.item, id: newId() })
  return { ...state, revision: state.revision + 1, items }
}
