import { randomUUID } from 'node:crypto'
import { ScheduleChange, changeSchedule, occurs, type ScheduleItem, type ScheduleSnapshot } from '@pitter/protocol'
import type { Hono } from 'hono'
import type { SettingsStore } from '../hosts/settings-routes.js'

const key = 'pitter.schedule'
function read(store: SettingsStore): ScheduleSnapshot {
  return {
    ...store.getSetting(key, { revision: 0, items: [] }),
    zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  }
}
export function mountSchedule(
  app: Hono,
  store: SettingsStore,
  hasTicket: (id: string) => boolean,
  canRun: (id: string, ticketId: string, time: string) => boolean = () => false,
  hasMember: (id: string) => boolean = () => false,
) {
  const path = '/api/v1/schedule'
  app.get(path, (c) => c.json(read(store)))
  app.post(path, async (c) => {
    const input = ScheduleChange.safeParse(await c.req.json().catch(() => null))
    if (!input.success) return c.json({ code: 'bad_request', message: 'Check the schedule details.' }, 400)
    const change = input.data
    const state = read(store)
    if (
      'item' in change &&
      change.item.ticketId &&
      !hasTicket(change.item.ticketId) &&
      !state.items.some((x) => x.id === change.item.id && x.ticketId === change.item.ticketId)
    )
      return c.json({ code: 'bad_request', message: 'The ticket to link does not exist.' }, 400)
    if (
      'item' in change &&
      change.item.workflowId &&
      !canRun(change.item.workflowId, change.item.ticketId, change.item.time)
    )
      return c.json(
        {
          code: 'bad_request',
          message: 'Check for an active workflow, the linked ticket, and overlapping scheduled times.',
        },
        400,
      )
    if ('item' in change && change.item.memberId && !hasMember(change.item.memberId))
      return c.json({ code: 'bad_request', message: 'Could not find the member to schedule.' }, 400)
    const next = changeSchedule(state, change, randomUUID)
    if (!next) return c.json({ code: 'conflict', message: 'The schedule was changed on another device.' }, 409)
    store.setSetting(key, next)
    return c.json(next)
  })
}

export function remind(
  store: SettingsStore,
  now: Date,
  notify: (text: string) => void,
  run?: (item: ScheduleItem) => void,
) {
  const date = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
  ].join('-')
  const time = now.toTimeString().slice(0, 5)
  const sent = store.getSetting<string[]>('pitter.schedule.sent', [])
  const due = read(store).items.filter(
    (x) =>
      (x.alert || x.workflowId || x.memberId) &&
      x.time === time &&
      occurs(x, date) &&
      !x.done.includes(date) &&
      !sent.includes(date + x.id),
  )
  if (!due.length) return
  store.setSetting('pitter.schedule.sent', [...sent.filter((s) => s.startsWith(date)), ...due.map((x) => date + x.id)])
  for (const x of due) {
    if (x.alert) notify(time + ' · ' + x.title)
    if ((x.workflowId || x.memberId) && run) {
      try {
        run(x)
      } catch (e) {
        notify(x.title + ' · ' + (e instanceof Error ? e.message : 'Could not run the scheduled work.'))
      }
    }
  }
}
