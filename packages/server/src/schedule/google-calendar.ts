import type { CalendarChange, CalendarEvent, CalendarFields } from '@pitter/protocol'
import { CalendarAuthError, CalendarConflict, type CalendarService } from './calendar.js'

export interface GoogleAuth extends Pick<CalendarService, 'connect' | 'disconnect' | 'status'> {
  token(): Promise<string>
}
type Moment = { date?: string; dateTime?: string; timeZone?: string }
type GoogleEvent = {
  id: string
  etag: string
  summary?: string
  description?: string
  start: Moment
  end: Moment
  status?: string
  recurringEventId?: string
  recurrence?: string[]
  locked?: boolean
  attendees?: unknown[]
  organizer?: { self?: boolean }
  eventType?: string
}
const base = 'https://www.googleapis.com/calendar/v3/calendars/primary/events'
const pad = (n: number) => String(n).padStart(2, '0')
const localDay = (d: Date) => [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join('-')
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone
function shift(date: string, n: number) {
  const d = new Date(date)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
function moment(m: Moment) {
  if (m.date) return { date: m.date, time: '' }
  const d = new Date(m.dateTime!)
  if (!Number.isFinite(+d)) throw new Error('Invalid date')
  return { date: localDay(d), time: pad(d.getHours()) + ':' + pad(d.getMinutes()) }
}
function parse(e: GoogleEvent): CalendarEvent {
  const { date, time } = moment(e.start)
  const end = moment(e.end)
  const lastDate = e.end.date || end.time === '00:00' ? shift(end.date, -1) : end.date
  const title = e.summary ?? ''
  const note = e.description ?? ''
  const locked = !!(
    e.locked ||
    e.attendees?.length ||
    e.organizer?.self === false ||
    e.recurrence?.length ||
    (e.eventType && e.eventType !== 'default') ||
    (date !== end.date && !!time) ||
    lastDate !== date ||
    title.length > 200 ||
    note.length > 4000 ||
    (time && end.time <= time) ||
    [e.start, e.end].some((m) => m.dateTime && new Date(m.dateTime).getSeconds() !== 0)
  )
  return {
    id: e.id,
    version: e.etag,
    date,
    time,
    end: end.time,
    title,
    note,
    repeat: 'once',
    lastDate,
    locked,
    recurring: !!e.recurringEventId,
  }
}
function body(e: CalendarFields) {
  const when = (time: string) => ({ dateTime: e.date + 'T' + time + ':00', timeZone: zone() })
  return {
    summary: e.title,
    description: e.note,
    start: e.time ? when(e.time) : { date: e.date },
    end: e.time ? when(e.end) : { date: shift(e.date, 1) },
    ...(e.repeat === 'once' ? {} : { recurrence: ['RRULE:FREQ=' + e.repeat.toUpperCase()] }),
  }
}
export class GoogleCalendar implements CalendarService {
  constructor(
    private auth: GoogleAuth,
    private request: (url: string, opts: RequestInit) => Promise<Response> = fetch,
  ) {}
  status() {
    return this.auth.status()
  }
  connect() {
    return this.auth.connect()
  }
  disconnect() {
    return this.auth.disconnect()
  }
  private async call(path: string, method = 'GET', data?: unknown, version?: string) {
    const token = await this.auth.token()
    const response = await this.request(base + path, {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
        ...(version ? { 'If-Match': version } : {}),
      },
      ...(data ? { body: JSON.stringify(data) } : {}),
    })
    if ([404, 410, 412].includes(response.status)) throw new CalendarConflict()
    if (response.status === 401) throw new CalendarAuthError()
    if (!response.ok) throw new Error('Calendar request failed')
    return response
  }
  async list(month: string) {
    // Covers the whole 6-week calendar, where the previous and next months are visible.
    const start = new Date(month + '-01T00:00:00')
    const end = new Date(start)
    start.setDate(start.getDate() - 7)
    end.setDate(end.getDate() + 43)
    const q = new URLSearchParams({
      singleEvents: 'true',
      orderBy: 'startTime',
      timeMin: start.toISOString(),
      timeMax: end.toISOString(),
      maxResults: '2500',
      timeZone: zone(),
    })
    const events: CalendarEvent[] = []
    let next: string | undefined
    do {
      const page = (await (await this.call('?' + q)).json()) as { items?: GoogleEvent[]; nextPageToken?: string }
      for (const item of page.items ?? []) if (item.status !== 'cancelled') events.push(parse(item))
      next = page.nextPageToken
      if (next) q.set('pageToken', next)
    } while (next)
    return events
  }
  async write(change: CalendarChange) {
    if (change.type === 'create') {
      await this.call('', 'POST', body(change.event))
      return
    }
    const path = '/' + encodeURIComponent(change.id)
    const original = (await (await this.call(path)).json()) as GoogleEvent
    if (original.etag !== change.version || original.status === 'cancelled' || parse(original).locked)
      throw new CalendarConflict()
    if (change.type === 'delete') await this.call(path, 'DELETE', undefined, original.etag)
    else {
      const payload = body(change.event)
      const old = parse(original)
      // Editing only the title or notes keeps the original time zone and time as they are.
      if (!!old.time !== !!change.event.time) {
        const clear = old.time ? { dateTime: null, timeZone: null } : { date: null }
        Object.assign(payload.start, clear)
        Object.assign(payload.end, clear)
      }
      const patch =
        old.date === change.event.date && old.time === change.event.time && old.end === change.event.end
          ? { summary: payload.summary, description: payload.description }
          : payload
      await this.call(path, 'PATCH', patch, original.etag)
    }
  }
}
