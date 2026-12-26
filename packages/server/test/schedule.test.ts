import { test, expect } from 'vitest'
import { Hono } from 'hono'
import { occurs } from '@pitter/protocol'
import { mountSchedule, remind } from '../src/schedule/schedule.js'
import { openStore } from '../src/storage/store.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const item = {
  title: 'Meeting',
  date: '2026-01-31',
  time: '09:30',
  end: '10:00',
  repeat: 'monthly',
  ticketId: '',
  note: '',
  alert: true,
  done: [],
} as const
test('skips months without that last day and shows nothing before the start', () => {
  expect(occurs(item, '2026-02-28')).toBe(false)
  expect(occurs(item, '2026-03-31')).toBe(true)
  expect(occurs({ ...item, repeat: 'weekly' }, '2026-02-07')).toBe(true)
  expect(occurs({ ...item, repeat: 'daily' }, '2026-01-30')).toBe(false)
})
test('saves an event, refuses bad input and concurrent changes, alerts per occurrence and deletes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'krill-calendar-'))
  const store = openStore(dir)
  try {
    const app = new Hono()
    mountSchedule(app, store, () => false)
    const url = '/api/v1/schedule'
    const save = (body: unknown) => app.request(url, { method: 'POST', body: JSON.stringify(body) })
    for (const change of [{ date: '2026-02-30' }, { end: '09:00' }, { ticketId: 'missing' }, { title: ' ' }])
      expect((await save({ revision: 0, item: { ...item, ...change } })).status).toBe(400)
    const result = await save({ revision: 0, item })
    expect(result.status).toBe(200)
    const {
      items: [entry],
    } = await result.json()
    expect((await save({ revision: 0, item })).status).toBe(409)
    const sent: string[] = []
    const tick = () => remind(store, new Date(2026, 2, 31, 9, 30), (s) => sent.push(s))
    tick()
    tick()
    expect(sent).toEqual(['09:30 · Meeting'])
    expect((await save({ revision: 1, item: { ...entry, title: 'Changed' } })).status).toBe(200)
    expect((await save({ revision: 2, remove: entry.id })).status).toBe(200)
    expect((await (await app.request(url)).json()).items).toEqual([])
  } finally {
    store.close()
    rmSync(dir, { recursive: true })
  }
})

test('runs only workflows scheduled apart from the alert, once per occurrence, and skips dates already done', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'krill-calendar-'))
  const store = openStore(dir)
  try {
    const app = new Hono()
    mountSchedule(
      app,
      store,
      () => true,
      (id) => id === 'wf',
    )
    const save = (workflowId: string, time: string) =>
      app.request('/api/v1/schedule', {
        method: 'POST',
        body: JSON.stringify({
          revision: 0,
          item: { ...item, time, end: '', alert: false, workflowId, done: ['2026-03-31'] },
        }),
      })
    expect((await save('wf', '')).status).toBe(400)
    expect((await save('bad', '09:30')).status).toBe(400)
    expect((await save('wf', '09:30')).status).toBe(200)
    const calls: string[] = []
    const tick = (month: number) =>
      remind(
        store,
        new Date(2026, month, 31, 9, 30),
        () => {},
        (x) => calls.push(x.workflowId!),
      )
    tick(0)
    tick(0)
    tick(2)
    tick(4)
    expect(calls).toEqual(['wf', 'wf'])
  } finally {
    store.close()
    rmSync(dir, { recursive: true })
  }
})
