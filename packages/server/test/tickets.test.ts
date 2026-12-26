import type { ServerMessage, TeamsSnapshot, TicketsSnapshot } from '@pitter/protocol'
import { afterEach, expect, test } from 'vitest'
import WebSocket from 'ws'
import { startTestServer, TOKEN } from './helpers.js'

let close: (() => Promise<void>) | undefined
afterEach(async () => {
  await close?.()
  close = undefined
})

async function rig() {
  const t = await startTestServer()
  close = t.server.close
  const req = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(`${t.server.url}${path}`, {
      method,
      headers: { ...t.auth, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return { status: r.status, body: (await r.json()) as TicketsSnapshot & TeamsSnapshot & { code?: string } }
  }
  return { ...t, req }
}

test('tickets get rising numbers that are never reused, defaults and patch', async () => {
  const t = await rig()
  expect((await t.req('GET', '/api/v1/tickets')).body).toEqual({ tickets: [] })
  await t.req('POST', '/api/v1/tickets', { title: 'First' })
  const two = (await t.req('POST', '/api/v1/tickets', { title: 'Second', tag: 'GUI', status: 'progress' })).body
  expect(two.tickets.map((x) => [x.number, x.title, x.status, x.tag, x.assigneeId])).toEqual([
    [1, 'First', 'todo', '', null],
    [2, 'Second', 'progress', 'GUI', null],
  ])
  await t.req('DELETE', `/api/v1/tickets/${two.tickets[1]!.id}`)
  const three = (await t.req('POST', '/api/v1/tickets', { title: 'Third' })).body
  expect(three.tickets.map((x) => x.number)).toEqual([1, 3])
  const id = three.tickets[0]!.id
  const patched = (await t.req('PATCH', `/api/v1/tickets/${id}`, { status: 'review', order: -1, link: 'PR #52' })).body
  expect(patched.tickets.find((x) => x.id === id)).toMatchObject({ status: 'review', order: -1, link: 'PR #52' })
})

test('assignee must be a member; deleting the member unassigns its tickets', async () => {
  const t = await rig()
  expect((await t.req('POST', '/api/v1/tickets', { title: 'A', assigneeId: 'nobody' })).status).toBe(400)
  const m = (await t.req('POST', '/api/v1/members', { name: 'Seoha', engine: 'claude' })).body.members[0]!
  const id = (await t.req('POST', '/api/v1/tickets', { title: 'A', assigneeId: m.id })).body.tickets[0]!.id
  await t.req('DELETE', `/api/v1/members/${m.id}`)
  expect((await t.req('GET', '/api/v1/tickets')).body.tickets[0]).toMatchObject({ id, assigneeId: null })
})

test('bad input is 400 and unknown ids are 404', async () => {
  const t = await rig()
  expect((await t.req('POST', '/api/v1/tickets', { title: '' })).status).toBe(400)
  expect((await t.req('POST', '/api/v1/tickets', { title: 'a', number: 9 })).status).toBe(400)
  const r = await t.req('PATCH', '/api/v1/tickets/nope', { status: 'done' })
  expect([r.status, r.body.code]).toEqual([404, 'not_found'])
  expect((await t.req('DELETE', '/api/v1/tickets/nope')).status).toBe(404)
})

test('screens get a snapshot on connect and every change', async () => {
  const t = await rig()
  await t.req('POST', '/api/v1/tickets', { title: 'A' })
  const ws = new WebSocket(`${t.server.url.replace('http', 'ws')}/api/v1/ws?token=${TOKEN}`, {
    headers: { origin: t.server.url },
  })
  const got: ServerMessage[] = []
  ws.on('message', (x) => got.push(JSON.parse(String(x)) as ServerMessage))
  await new Promise((r) => ws.once('open', r))
  const wait = async (n: number) => {
    for (let i = 0; i < 100 && got.filter((x) => x.type === 'tickets.changed').length < n; i++)
      await new Promise((r) => setTimeout(r, 10))
  }
  await wait(1)
  await t.req('POST', '/api/v1/tickets', { title: 'B' })
  await wait(2)
  const all = got.filter((x) => x.type === 'tickets.changed')
  expect(all.map((x) => 'tickets' in x && x.tickets.map((y) => y.title))).toEqual([['A'], ['A', 'B']])
  ws.close()
})

test('changing only the status puts the ticket at the bottom of its new column', async () => {
  const t = await rig()
  await t.req('POST', '/api/v1/tickets', { title: 'A', status: 'done' })
  await t.req('POST', '/api/v1/tickets', { title: 'B', status: 'done' })
  const c = (await t.req('POST', '/api/v1/tickets', { title: 'C' })).body.tickets[2]!
  const moved = (await t.req('PATCH', `/api/v1/tickets/${c.id}`, { status: 'done' })).body.tickets
  const done = moved.filter((x) => x.status === 'done').sort((a, b) => a.order - b.order)
  expect(done.map((x) => x.title)).toEqual(['A', 'B', 'C'])
})
