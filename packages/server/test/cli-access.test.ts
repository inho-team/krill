import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CliTicket, RemoteStatus, ServerMessage, TeamsSnapshot, TicketsSnapshot } from '@pitter/protocol'
import { afterEach, expect, test } from 'vitest'
import WebSocket from 'ws'
import { startPitterServer } from '../src/index.js'
import { fakeOrca } from './fake-orca.js'
import { TOKEN } from './helpers.js'

let close: (() => Promise<void>) | undefined
afterEach(async () => {
  await close?.()
  close = undefined
})

type Reply = { ticket: CliTicket; tickets: CliTicket[]; code?: string; message?: string }

async function rig(webRoot?: string) {
  const dataDir = mkdtempSync(join(tmpdir(), 'krill-cli-srv-'))
  const logs: string[] = []
  const server = await startPitterServer({
    dataDir,
    sessionToken: TOKEN,
    port: 0,
    externalPort: 0,
    tailscale: null,
    orca: fakeOrca().deps,
    log: (l) => logs.push(l),
    ...(webRoot ? { webRoot } : {}),
  })
  close = server.close
  const file = join(dataDir, 'cli.json')
  const conn = JSON.parse(readFileSync(file, 'utf8')) as { v: number; url: string; token: string }
  const send = async (base: string, token: string | undefined, method: string, path: string, body?: unknown) => {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    const text = await r.text()
    return { status: r.status, text, body: (text.startsWith('{') ? JSON.parse(text) : {}) as Reply }
  }
  const cli = (method: string, path: string, body?: unknown) => send(server.url, conn.token, method, path, body)
  const ui = async <T>(method: string, path: string, body?: unknown) =>
    (await send(server.url, TOKEN, method, path, body)).body as unknown as T
  return { server, file, conn, logs, send, cli, ui }
}

test('cli.json is 0600, holds no session token and is deleted at shutdown', async () => {
  const t = await rig()
  expect(statSync(t.file).mode & 0o777).toBe(0o600)
  expect(t.conn).toEqual({ v: 1, url: t.server.url, token: expect.stringMatching(/^[0-9a-f]{64}$/) })
  expect(readFileSync(t.file, 'utf8')).not.toContain(TOKEN)
  expect(t.logs.join('\n')).not.toContain(t.conn.token)
  await t.server.close()
  close = undefined
  expect(existsSync(t.file)).toBe(false)
})

test('does not delete a cli.json rewritten by another server', async () => {
  const t = await rig()
  const other = JSON.stringify({ ...t.conn, token: 'other' })
  writeFileSync(t.file, other)
  await t.server.close()
  close = undefined
  expect(readFileSync(t.file, 'utf8')).toBe(other)
})

test('the command token works only on the ticket routes', async () => {
  const t = await rig()
  expect((await t.cli('GET', '/cli/v1/tickets')).body).toEqual({ tickets: [] })
  for (const path of ['/api/v1/hosts', '/api/v1/tickets', '/api/v1/remote'])
    expect((await t.cli('GET', path)).status, path).toBe(401)
  for (const token of [undefined, TOKEN, 'x'])
    expect((await t.send(t.server.url, token, 'GET', '/cli/v1/tickets')).status).toBe(401)
})

test('creates, reads and moves a ticket', async () => {
  const t = await rig()
  const made = await t.cli('POST', '/cli/v1/tickets', { title: 'First task', body: 'Body' })
  expect(made.body.ticket).toEqual({
    key: 'PIT-1',
    title: 'First task',
    body: 'Body',
    tag: '',
    status: 'todo',
    assignee: null,
    link: '',
    updatedAt: expect.any(Number),
  })
  expect((await t.cli('POST', '/cli/v1/tickets', { title: 'Second' })).body.ticket.key).toBe('PIT-2')
  const moved = await t.cli('PATCH', '/cli/v1/tickets/PIT-1', { status: 'review', link: 'PR #52' })
  expect(moved.body.ticket).toMatchObject({ key: 'PIT-1', status: 'review', link: 'PR #52', title: 'First task' })
  expect((await t.cli('GET', '/cli/v1/tickets?status=review')).body.tickets.map((x) => x.key)).toEqual(['PIT-1'])
  expect((await t.cli('GET', '/cli/v1/tickets')).body.tickets.map((x) => x.key)).toEqual(['PIT-1', 'PIT-2'])
  expect((await t.cli('GET', '/cli/v1/tickets/krl-1')).body.ticket.key).toBe('PIT-1')
})

test('the assignee is given as the member name', async () => {
  const t = await rig()
  const { members } = await t.ui<TeamsSnapshot>('POST', '/api/v1/members', { name: 'Seoha', engine: 'claude' })
  await t.ui<TicketsSnapshot>('POST', '/api/v1/tickets', { title: 'A', assigneeId: members[0]!.id })
  expect((await t.cli('GET', '/cli/v1/tickets/PIT-1')).body.ticket.assignee).toBe('Seoha')
})

test('rejects a bad request', async () => {
  const t = await rig()
  await t.cli('POST', '/cli/v1/tickets', { title: 'A' })
  const bad: [string, string, unknown?][] = [
    ['GET', '/cli/v1/tickets/PIT-0'],
    ['GET', '/cli/v1/tickets?status=doing'],
    ['POST', '/cli/v1/tickets', { title: ' ' }],
    ['POST', '/cli/v1/tickets', { title: 'a', body: 'x'.repeat(8001) }],
    ['POST', '/cli/v1/tickets'],
    ['PATCH', '/cli/v1/tickets/PIT-1', {}],
    ['PATCH', '/cli/v1/tickets/PIT-1', { status: 'doing' }],
    ['PATCH', '/cli/v1/tickets/PIT-1', { status: 'review', title: 'B' }],
  ]
  for (const [method, path, body] of bad) {
    const r = await t.cli(method, path, body)
    expect([r.status, r.body.code], `${method} ${path}`).toEqual([400, 'bad_request'])
  }
  const long = await t.cli('POST', '/cli/v1/tickets', { title: 'a', body: 'x'.repeat(8001) })
  expect(long.body.message).toMatch(/^body .*8000.*char/)
  const none = await t.cli('PATCH', '/cli/v1/tickets/PIT-99', { status: 'review' })
  expect([none.status, none.body.message]).toEqual([404, 'No such ticket: PIT-99.'])
  expect((await t.cli('DELETE', '/cli/v1/tickets/PIT-1')).status).toBe(404)
  expect((await t.cli('GET', '/cli/v1/tickets')).body.tickets).toMatchObject([{ key: 'PIT-1', status: 'todo' }])
})

test('does not return the web page for an unknown command route', async () => {
  const web = mkdtempSync(join(tmpdir(), 'krill-web-'))
  writeFileSync(join(web, 'index.html'), '<!doctype html>')
  const t = await rig(web)
  const r = await t.cli('GET', '/cli/v1/nope')
  expect([r.status, r.body.code]).toEqual([404, 'not_found'])
})

test('a ticket changed by a command reaches the screen at once', async () => {
  const t = await rig()
  await t.cli('POST', '/cli/v1/tickets', { title: 'A' })
  const ws = new WebSocket(`${t.server.url.replace('http', 'ws')}/api/v1/ws?token=${TOKEN}`, {
    headers: { origin: t.server.url },
  })
  const seen: string[] = []
  ws.on('message', (x) => {
    const m = JSON.parse(String(x)) as ServerMessage
    if (m.type === 'tickets.changed') seen.push(m.tickets.map((y) => y.status).join())
  })
  await new Promise((r) => ws.once('open', r))
  await expect.poll(() => seen).toEqual(['todo'])
  await t.cli('PATCH', '/cli/v1/tickets/PIT-1', { status: 'review' })
  await expect.poll(() => seen).toEqual(['todo', 'review'])
  ws.close()
})

test('the external port has no command routes', async () => {
  const t = await rig()
  const { port } = await t.ui<RemoteStatus>('PATCH', '/api/v1/remote', { enabled: true })
  const r = await t.send(`http://127.0.0.1:${port}`, t.conn.token, 'POST', '/cli/v1/tickets', { title: 'Outside' })
  expect(r.status).toBe(404)
  expect((await t.cli('GET', '/cli/v1/tickets')).body.tickets).toEqual([])
})
