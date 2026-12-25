import { Hono } from 'hono'
import { expect, test, vi } from 'vitest'
import { mountCalendar, CalendarConflict } from '../src/schedule/calendar.js'
import { ScheduleChange } from '@pitter/protocol'

const event = { title: '회의', date: '2026-12-22', time: '09:00', end: '10:00', note: '메모', repeat: 'once' }
function fixture(remote = false) {
  const app = new Hono()
  const service = {
    status: () => ({ connected: true }),
    connect: vi.fn(),
    disconnect: vi.fn(),
    list: vi.fn(async () => []),
    write: vi.fn(async () => {}),
  }
  mountCalendar(app, service, remote)
  const post = (body: unknown, path = 'events') =>
    app.request('/api/v1/calendar/' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  return { app, post, service }
}
test('외부 캘린더에는 자동 실행이나 티켓 정보를 보낼 수 없다', async () => {
  const { post, service } = fixture()
  for (const item of [
    { ...event, memberId: 'm1' },
    { ...event, workflowId: 'wf' },
    { ...event, ticketId: 'k1' },
    { ...event, end: '08:30' },
  ])
    expect((await post({ type: 'create', event: item })).status).toBe(400)
  expect((await post({ type: 'create', event })).status).toBe(200)
  expect(service.write).toHaveBeenCalledTimes(1)
  expect(
    ScheduleChange.safeParse({
      revision: 0,
      item: { ...event, externalId: 'id', alert: false, ticketId: '', done: [] },
    }).success,
  ).toBe(false)
})
test('수정과 삭제에 버전이 필요하며 충돌은 덮어쓰지 않는다', async () => {
  const { post, service } = fixture()
  expect((await post({ type: 'delete', id: 'x' })).status).toBe(400)
  service.write.mockRejectedValueOnce(new CalendarConflict())
  expect((await post({ type: 'update', id: 'x', version: 'v1', event })).status).toBe(409)
})
test('원격 기기는 계정 연결을 바꿀 수 없다', async () => {
  const { post, service } = fixture(true)
  expect((await post({}, 'connect')).status).toBe(403)
  expect((await post({}, 'disconnect')).status).toBe(403)
  expect(service.connect).not.toHaveBeenCalled()
})
