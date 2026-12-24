import { CalendarChange, type CalendarEvent } from '@pitter/protocol'
import type { Context, Hono } from 'hono'

export class CalendarConflict extends Error {}
export class CalendarAuthError extends Error {}
export interface CalendarService {
  status(): { connected: boolean; temporary?: boolean }
  connect(): Promise<void>
  disconnect(): Promise<void>
  list(month: string): Promise<CalendarEvent[]>
  write(change: CalendarChange): Promise<void>
}
export function mountCalendar(app: Hono, service: CalendarService | undefined, remote: boolean) {
  const path = '/api/v1/calendar'
  const status = () => ({
    available: !!service,
    manage: !!service && !remote,
    temporary: false,
    connected: false,
    ...service?.status(),
  })
  const run = async (c: Context, fn: (s: CalendarService) => Promise<unknown>) => {
    if (!service) return c.json({ code: 'not_found', message: 'Calendar unavailable' }, 404)
    try {
      return c.json((await fn(service)) ?? { ok: true })
    } catch (e) {
      if (e instanceof CalendarConflict) return c.json({ code: 'conflict', message: 'Calendar changed' }, 409)
      if (e instanceof CalendarAuthError)
        return c.json({ code: 'forbidden', message: 'Reconnect Google Calendar' }, 403)
      return c.json({ code: 'internal', message: 'Calendar request failed' }, 502)
    }
  }
  app.use(path + '/*', async (c, next) => {
    await next()
    c.header('Cache-Control', 'no-store')
  })
  app.get(path + '/status', (c) => c.json(status()))
  for (const action of ['connect', 'disconnect'] as const)
    app.post(path + '/' + action, (c) => {
      if (remote) return c.json({ code: 'forbidden', message: 'Desktop only' }, 403)
      return run(c, async (s) => {
        await s[action]()
        return status()
      })
    })
  app.get(path + '/events', (c) => {
    const month = c.req.query('month') ?? ''
    if (!/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month))
      return c.json({ code: 'bad_request', message: 'Invalid month' }, 400)
    return run(c, (s) => s.list(month))
  })
  app.post(path + '/events', async (c) => {
    const parsed = CalendarChange.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return c.json({ code: 'bad_request', message: 'Invalid event' }, 400)
    return run(c, (s) => s.write(parsed.data))
  })
}
