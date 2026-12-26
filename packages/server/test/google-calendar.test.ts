import { expect, test, vi } from 'vitest'
import { GoogleCalendar } from '../src/schedule/google-calendar.js'
import { CalendarConflict } from '../src/schedule/calendar.js'

const event = { id: 'abc', etag: '"v1"', summary: 'Event', start: { date: '2026-12-21' }, end: { date: '2026-12-22' } }
const input = { date: '2026-12-21', time: '', end: '', title: 'Meeting', note: '', repeat: 'once' } as const
function fixture() {
  const request = vi.fn(async (_url: string, _opts: RequestInit) => Response.json({}))
  const service = new GoogleCalendar(
    {
      status: () => ({ connected: true }),
      connect: async () => {},
      disconnect: async () => {},
      token: async () => 'access',
    },
    request,
  )
  return { service, request }
}
test('reads all pages and tells apart all-day events, repeat occurrences and invitations', async () => {
  const { service, request } = fixture()
  request.mockResolvedValueOnce(Response.json({ items: [event], nextPageToken: 'two' })).mockResolvedValueOnce(
    Response.json({
      items: [
        { ...event, id: 'def', recurringEventId: 'r', attendees: [{ email: 'a' }] },
        { ...event, id: 'gone', status: 'cancelled' },
      ],
    }),
  )
  const items = await service.list('2026-12')
  expect(items).toHaveLength(2)
  expect(items[0]).toMatchObject({ date: '2026-12-21', lastDate: '2026-12-21', time: '', locked: false })
  expect(items[1]).toMatchObject({ recurring: true, locked: true })
  expect(request.mock.calls[1]![0]).toContain('pageToken=two')
  expect(request.mock.calls[0]![0]).toContain('singleEvents=true')
})
test('registering an event excludes the end of the period and sends the repeat rule', async () => {
  const { service, request } = fixture()
  await service.write({ type: 'create', event: { ...input, repeat: 'weekly' } })
  expect(JSON.parse(String(request.mock.calls[0]![1].body))).toMatchObject({
    summary: 'Meeting',
    end: { date: '2026-12-22' },
    recurrence: ['RRULE:FREQ=WEEKLY'],
  })
})
test('edits and deletes are sent on the condition of the original version, and a conflict is reported', async () => {
  const { service, request } = fixture()
  request.mockResolvedValueOnce(Response.json(event)).mockResolvedValueOnce(new Response(null, { status: 412 }))
  await expect(service.write({ type: 'update', event: input, id: 'abc', version: event.etag })).rejects.toThrow(
    CalendarConflict,
  )
  const opts = request.mock.calls[1]![1]
  expect(opts.method).toBe('PATCH')
  expect(new Headers(opts.headers).get('If-Match')).toBe(event.etag)
  request.mockResolvedValueOnce(Response.json(event)).mockResolvedValueOnce(new Response(null, { status: 204 }))
  await service.write({ type: 'delete', id: 'abc', version: event.etag })
  expect(request.mock.calls[3]![1].method).toBe('DELETE')
})

test('editing an occurrence changes only that occurrence, and deleting an invitation is refused', async () => {
  const { service, request } = fixture()
  const instance = { ...event, id: 'abc_20261221', recurringEventId: 'abc' }
  request.mockResolvedValueOnce(Response.json(instance)).mockResolvedValueOnce(Response.json({}))
  await service.write({
    type: 'update',
    id: instance.id,
    version: event.etag,
    event: { ...input, time: '09:30', end: '10:30' },
  })
  const [url, opts] = request.mock.calls[1]!
  expect(url.endsWith('/events/abc_20261221')).toBe(true)
  const patch = JSON.parse(String(opts.body))
  expect(patch).not.toHaveProperty('recurrence')
  expect(patch.start).toMatchObject({
    date: null,
    dateTime: '2026-12-21T09:30:00',
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  })
  request.mockResolvedValueOnce(Response.json({ ...event, attendees: [{}] }))
  await expect(service.write({ type: 'delete', id: event.id, version: event.etag })).rejects.toThrow(CalendarConflict)
  expect(request).toHaveBeenCalledTimes(3)
})
