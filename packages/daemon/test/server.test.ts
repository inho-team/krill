import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import WebSocket from 'ws'
import { Clients } from '../src/clients.js'
import { startDaemon } from '../src/daemon.js'
import { encodeJson, FrameDecoder } from '../src/host/frame.js'
import { hostAddress } from '../src/host/process.js'
import { decodeCode, encodeCode, type FromDaemon, type ToDaemon } from '../src/protocol.js'
import { Screen } from '../src/screen.js'
import {
  cleanup,
  conptyDllPath,
  ENTER,
  hostBinary,
  isAlive,
  plainText,
  printLine,
  sleep,
  testDir,
  testShell,
  waitFor,
  win,
} from './helpers.js'
import { flood } from './scenario.js'

type OnFinished = (fn: () => Promise<void> | void) => void

async function start(onFinished: OnFinished, over: { pingMs?: number } = {}) {
  const logs: string[] = []
  const dir = testDir()
  onFinished(() => cleanup(dir))
  const daemon = await startDaemon({
    dir,
    binary: hostBinary,
    ...(conptyDllPath ? { conptyDllPath } : {}),
    port: 0,
    shell: testShell(),
    log: (line) => logs.push(line),
    ...over,
  })
  onFinished(() => daemon.close())
  const clients = new Clients(dir)
  const url = `http://127.0.0.1:${daemon.port}`
  const { id, token } = clients.claim(clients.createCode())!
  const connect = () => client(daemon.port, token, onFinished)
  return { dir, daemon, clients, url, id, token, connect, logs }
}

/** Attaches like a Pitter server and draws a screen for each terminal. */
async function client(port: number, token: string, onFinished: OnFinished) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/v1/ws`, { headers: { authorization: `Bearer ${token}` } })
  onFinished(() => ws.terminate())
  const got: FromDaemon[] = []
  const screens = new Map<string, Screen>()
  let closed: number | undefined
  let reqId = 0
  ws.on('close', (code) => (closed = code))
  ws.on('message', (raw) => {
    const m = JSON.parse(String(raw)) as FromDaemon
    if (m.type !== 'data') got.push(m)
    if (m.type === 'snapshot') screens.set(m.id, Screen.from({ checkpoint: m, records: [] }, m))
    if (m.type === 'data') screens.get(m.id)!.write(Buffer.from(m.data))
    if (m.type === 'resized') screens.get(m.id)!.resize(m.cols, m.rows)
  })
  await new Promise((ok, fail) => ws.once('open', ok).once('error', fail))
  const send = (m: ToDaemon | Record<string, unknown>) => ws.send(JSON.stringify(m))
  const ofType = <T extends FromDaemon['type']>(type: T) =>
    got.filter((m): m is Extract<FromDaemon, { type: T }> => m.type === type)
  const ask = async (m: Record<string, unknown>) => {
    const id = `r${++reqId}`
    send({ ...m, reqId: id })
    return await waitFor(() => {
      const r = ofType('reply').find((x) => x.reqId === id)
      if (!r) throw new Error('no reply')
      return r
    })
  }
  return {
    ws,
    send,
    ask,
    ofType,
    closed: () => closed,
    create: async (cwd: string) => {
      const r = await ask({ type: 'create', cwd, worktreeId: 'w1', cols: 80, rows: 24 })
      if (!r.ok || !r.session) throw new Error(`Could not create: ${r.ok ? '' : r.message}`)
      return r.session
    },
    text: async (id: string) => plainText(await screens.get(id)!.snapshot()),
  }
}

const upgrade = (url: string, headers: Record<string, string>) =>
  new Promise<number>((ok, fail) => {
    const ws = new WebSocket(url.replace('http', 'ws'), { headers })
    ws.on('unexpected-response', (_q, r) => ok(r.statusCode!))
      .on('open', () => fail(new Error('opened')))
      .on('error', () => undefined)
  })

test('makes and reads the pairing code string', () => {
  const code = { address: '100.64.0.1', port: 47810, secret: 'AbC-_123' }
  expect(decodeCode(encodeCode(code))).toEqual(code)
  expect(decodeCode(`  ${encodeCode(code)}\n`)).toEqual(code)
  for (const bad of ['', 'orca://pair?x', 'krill-daemon://1.2.3.4/x', 'krill-daemon://1.2.3.4:99999/abc'])
    expect(() => decodeCode(bad)).toThrow('Not a Pitter daemon pairing code')
})

test('refuses requests without a token or sent by a browser', async ({ onTestFinished }) => {
  const { url, token, clients } = await start(onTestFinished)
  expect(await upgrade(`${url}/v1/ws`, {})).toBe(401)
  expect(await upgrade(`${url}/v1/ws`, { authorization: 'Bearer x' })).toBe(401)
  expect(await upgrade(`${url}/v1/ws?token=${token}`, {})).toBe(401)
  const good = { authorization: `Bearer ${token}` }
  expect(await upgrade(`${url}/v1/ws`, { ...good, origin: 'http://127.0.0.1' })).toBe(403)
  expect(await upgrade(`${url}/other`, good)).toBe(404)
  const body = JSON.stringify({ code: clients.createCode() })
  const fromPage = await fetch(`${url}/v1/claim`, { method: 'POST', body, headers: { origin: 'http://evil.test' } })
  expect(fromPage.status).toBe(403)
})

test('receives a token with the code and revokes itself', async ({ onTestFinished }) => {
  const { url, clients } = await start(onTestFinished)
  const claim = (code: string) => fetch(`${url}/v1/claim`, { method: 'POST', body: JSON.stringify({ code }) })
  const code = clients.createCode()
  const { token } = (await (await claim(code)).json()) as { token: string }
  expect(clients.verify(token)).toBeDefined()
  expect((await claim(code)).status).toBe(403)
  expect((await fetch(`${url}/v1/claim`, { method: 'POST', body: '{' })).status).toBe(400)
  const drop = () => fetch(`${url}/v1/self`, { method: 'DELETE', headers: { authorization: `Bearer ${token}` } })
  expect((await drop()).status).toBe(200)
  expect((await drop()).status).toBe(401)
  expect(clients.verify(token)).toBeUndefined()
})

test('two connections share one terminal, and it continues when one of them drops', async ({ onTestFinished }) => {
  const { dir, connect } = await start(onTestFinished)
  const [a, b] = [await connect(), await connect()]
  await waitFor(() => expect(b.ofType('hello')).toHaveLength(1))
  expect(a.ofType('hello')[0]).toMatchObject({ v: 1, platform: process.platform, sessions: [] })
  const s = await a.create(dir)
  await waitFor(() => expect(b.ofType('sessions').at(-1)?.sessions).toMatchObject([{ id: s.id, worktreeId: 'w1' }]))
  for (const c of [a, b]) c.send({ type: 'attach', id: s.id })
  await waitFor(() => expect(b.ofType('snapshot')[0]).toMatchObject({ id: s.id, cols: 80, gap: false }))
  a.send({ type: 'input', id: s.id, data: printLine('한글', '-1') })
  for (const c of [a, b]) await waitFor(async () => expect(await c.text(s.id)).toContain('한글-1'))
  expect(await b.ask({ type: 'resize', id: s.id, cols: 60, rows: 20 })).toMatchObject({ ok: true })
  await waitFor(() => expect(a.ofType('resized').at(-1)).toMatchObject({ cols: 60, rows: 20 }))
  a.ws.terminate()
  b.send({ type: 'input', id: s.id, data: printLine('still', '-2') })
  await waitFor(async () => expect(await b.text(s.id)).toContain('still-2'))
})

test('even with a connection that is not reading, the others receive everything, and it catches up once it reads again', async ({
  onTestFinished,
}) => {
  const { dir, connect } = await start(onTestFinished)
  const [slow, fast] = [await connect(), await connect()]
  const s = await fast.create(dir)
  for (const c of [slow, fast]) c.send({ type: 'attach', id: s.id })
  for (const c of [slow, fast]) await waitFor(() => expect(c.ofType('snapshot')).toHaveLength(1))
  slow.ws.pause()
  const lines = 1_000_000
  fast.send({ type: 'input', id: s.id, data: `${flood(lines)}${ENTER}${printLine('flood', '-end')}` })
  await waitFor(async () => expect(await fast.text(s.id)).toContain('flood-end'), 50_000)
  slow.ws.resume()
  await waitFor(() => expect(slow.ofType('snapshot').length).toBeGreaterThan(1), 30_000)
  await waitFor(async () => expect(await slow.text(s.id)).toBe(await fast.text(s.id)), 30_000)
  expect(slow.closed()).toBeUndefined()
})

test('an ended terminal gives its last screen and the exit, and a missing terminal is reported as gone', async ({
  onTestFinished,
}) => {
  const { dir, connect } = await start(onTestFinished)
  const a = await connect()
  const s = await a.create(dir)
  a.send({ type: 'input', id: s.id, data: printLine('bye', '-1') + `exit 3${ENTER}` })
  await waitFor(() => expect(a.ofType('sessions').at(-1)?.sessions[0]).toMatchObject({ alive: false, exitCode: 3 }))
  a.send({ type: 'attach', id: s.id })
  await waitFor(() => expect(a.ofType('exit')).toEqual([{ type: 'exit', id: s.id, exitCode: 3 }]))
  expect(await a.text(s.id)).toContain('bye-1')
  expect(await a.ask({ type: 'close', id: s.id })).toMatchObject({ ok: true })
  a.send({ type: 'attach', id: s.id })
  await waitFor(() => expect(a.ofType('gone')).toEqual([{ type: 'gone', id: s.id }]))
  await waitFor(() => expect(a.ofType('sessions').at(-1)?.sessions).toEqual([]))
})

test('an invalid request fails only that request', async ({ onTestFinished }) => {
  const { dir, connect } = await start(onTestFinished)
  const a = await connect()
  expect(await a.ask({ type: 'create', cwd: dir, cols: 1, rows: 24 })).toMatchObject({ ok: false })
  expect(await a.ask({ type: 'create', cwd: join(dir, 'missing folder'), cols: 80, rows: 24 })).toMatchObject({
    ok: false,
  })
  expect(await a.ask({ type: 'unknown' })).toMatchObject({
    ok: false,
    message: expect.stringContaining('Unknown message'),
  })
  a.ws.send('{broken')
  a.send({ type: 'input', id: 'missing', data: 'x' })
  a.send({ type: 'detach', id: 'missing' })
  expect((await a.create(dir)).alive).toBe(true)
  expect(a.closed()).toBeUndefined()
})

test('output of a detached terminal does not arrive', async ({ onTestFinished }) => {
  const { dir, connect } = await start(onTestFinished)
  const [a, b] = [await connect(), await connect()]
  const s = await a.create(dir)
  let seen = 0
  b.ws.on('message', (raw) => (seen += String(raw).includes('"type":"data"') ? 1 : 0))
  for (const c of [a, b]) c.send({ type: 'attach', id: s.id })
  // Detaching while waiting for the snapshot must work too.
  b.send({ type: 'detach', id: s.id })
  await waitFor(() => expect(a.ofType('snapshot')).toHaveLength(1))
  a.send({ type: 'input', id: s.id, data: printLine('one', '-1') })
  await waitFor(async () => expect(await a.text(s.id)).toContain('one-1'))
  expect(seen).toBe(0)
})

test('revoking also drops open connections soon', async ({ onTestFinished }) => {
  const { clients, id, connect } = await start(onTestFinished)
  const a = await connect()
  clients.revoke(id)
  await waitFor(() => expect(a.closed()).toBe(4401), 3000)
})

test('drops a revoked connection within 2 seconds even if it does not answer the close', async ({ onTestFinished }) => {
  const { dir, clients, id, connect } = await start(onTestFinished)
  mkdirSync(join(dir, 'sessions'), { recursive: true })
  const a = await connect()
  // If it does not read, it does not answer the close either.
  a.ws.pause()
  clients.revoke(id)
  await new Promise((r) => setTimeout(r, 2500))
  a.send({ type: 'create', reqId: 'r', cwd: dir, cols: 80, rows: 24 })
  await new Promise((r) => setTimeout(r, 1000))
  expect(readdirSync(join(dir, 'sessions'))).toEqual([])
})

/** A connection that does not answer pings by itself. */
async function mute(port: number, token: string, onFinished: OnFinished) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/v1/ws`, {
    headers: { authorization: `Bearer ${token}` },
    autoPong: false,
  })
  onFinished(() => ws.terminate())
  const state = { closed: false }
  ws.on('close', () => (state.closed = true))
  await new Promise((ok, fail) => ws.once('open', ok).once('error', fail))
  return { ws, state }
}

test('keeps a connection whose ping reply is late because of backed-up output, and drops one that does not reply', async ({
  onTestFinished,
}) => {
  const pingMs = 1000
  const { daemon, token } = await start(onTestFinished, { pingMs })
  const late = await mute(daemon.port, token, onTestFinished)
  const dead = await mute(daemon.port, token, onTestFinished)
  // Answers every other time. The reply always goes out after the next ping.
  let pings = 0
  late.ws.on('ping', () => ++pings % 2 === 0 && late.ws.pong())
  await waitFor(() => expect(dead.state.closed).toBe(true))
  await new Promise((r) => setTimeout(r, pingMs * 4))
  expect(late.state.closed).toBe(false)
})

test('if the registration list cannot be read, refuses only that connection and the daemon keeps running', async ({
  onTestFinished,
}) => {
  const { dir, url, token, logs } = await start(onTestFinished)
  const file = join(dir, 'clients.json')
  const good = readFileSync(file)
  writeFileSync(file, '')
  const headers = { authorization: `Bearer ${token}` }
  expect(await upgrade(`${url}/v1/ws`, headers)).toBe(503)
  expect(logs.join()).toContain('clients.json')
  writeFileSync(file, good)
  const ws = new WebSocket(`${url.replace('http', 'ws')}/v1/ws`, { headers })
  onTestFinished(() => ws.terminate())
  await new Promise((ok, fail) => ws.once('open', ok).once('error', fail))
})

test('if the host is lost, closes the connections and restarts with a new host', async ({ onTestFinished }) => {
  const { dir, connect } = await start(onTestFinished)
  const a = await connect()
  const s = await a.create(dir)
  a.send({ type: 'attach', id: s.id })
  a.send({ type: 'input', id: s.id, data: printLine('last', '-1') })
  await waitFor(async () => expect(await a.text(s.id)).toContain('last-1'))
  // This is the host started by this test.
  const saved = JSON.parse(readFileSync(join(dir, 'sessions', s.id, 'session.json'), 'utf8')) as { hostPid: number }
  process.kill(saved.hostPid, 'SIGTERM')
  await waitFor(() => expect(isAlive(saved.hostPid)).toBe(false))
  await waitFor(() => expect(a.closed()).toBe(1012))
  const b = await waitFor(connect)
  await waitFor(() => expect(b.ofType('hello')[0]?.sessions).toMatchObject([{ id: s.id, alive: false, gap: true }]))
  expect((await b.create(dir)).alive).toBe(true)
})

test('if the port is in use, fails instead of moving to another port', async ({ onTestFinished }) => {
  const { daemon } = await start(onTestFinished)
  const dir = testDir()
  onTestFinished(() => cleanup(dir))
  await expect(startDaemon({ dir, binary: hostBinary, port: daemon.port, log: () => undefined })).rejects.toThrow(
    'EADDRINUSE',
  )
})

test.skipIf(win)('Ctrl+C works even while output keeps pouring out', async ({ onTestFinished }) => {
  const { dir, connect } = await start(onTestFinished)
  const a = await connect()
  const s = await a.create(dir)
  a.send({ type: 'attach', id: s.id })
  // In a loop repeating short commands sh sometimes misses the interrupt, so one process produces the flood.
  a.send({ type: 'input', id: s.id, data: 'yes n20.\n' })
  await waitFor(async () => expect(await a.text(s.id)).toContain('n20.'))
  a.send({ type: 'input', id: s.id, data: '\x03' })
  // The interrupt discards the input queued so far, so wait until the prompt returns.
  await waitFor(async () => expect(await a.text(s.id)).toMatch(/\^C[^]*\$$/))
  a.send({ type: 'input', id: s.id, data: printLine('after', '-1') })
  await waitFor(async () => expect(await a.text(s.id)).toContain('after-1'))
})

test('if the host is lost during the first start, the process ends', async ({ onTestFinished }) => {
  const dir = testDir()
  mkdirSync(dir, { recursive: true })
  // A host that answers hello but disappears at the next request, which restores the sessions.
  const host = createServer((socket) => {
    const decoder = new FrameDecoder()
    socket.on('error', () => undefined)
    socket.on('data', (chunk) => {
      const bytes = Buffer.from(chunk)
      // Reads the JSON sent by the daemon (0x01) as an event (0x81).
      bytes.writeUInt8(0x81, 4)
      for (const frame of decoder.push(bytes)) {
        const { id, op } = (frame as { value: { id: number; op: string } }).value
        if (op !== 'hello') {
          host.close()
          return void socket.destroy()
        }
        const session = { ptyId: 1, pid: 1, cols: 80, rows: 24, isAlive: true }
        const payload = { pid: 1, nextPtyId: 2, sessions: [session], exitedSessions: [] }
        const reply = encodeJson({ id, ok: true, payload })
        reply.writeUInt8(0x81, 4)
        socket.write(reply)
      }
    })
  })
  await new Promise<void>((r) => host.listen(hostAddress(dir).endpoint, r))
  onTestFinished(() => cleanup(dir))
  const logs: string[] = []
  const started = startDaemon({ dir, binary: join(dir, 'missing'), port: 0, log: (line) => logs.push(line) })
  await expect(started).rejects.toThrow()
  // If a restart were still pending, we would get a daemon without a port. Watch longer than the first retry interval (1 second).
  await sleep(1500)
  expect(logs.filter((l) => /restart/i.test(l))).toEqual([])
})

/** Pauses the host, sends input and then closes the daemon. */
async function closeWhileHostIsStopped(onFinished: OnFinished) {
  const { dir, daemon, connect } = await start(onFinished)
  const c = await connect()
  const s = await c.create(dir)
  const { hostPid } = JSON.parse(readFileSync(join(dir, 'sessions', s.id, 'session.json'), 'utf8')) as {
    hostPid: number
  }
  onFinished(() => void process.kill(hostPid, 'SIGCONT'))
  process.kill(hostPid, 'SIGSTOP')
  c.send({ type: 'input', id: s.id, data: `echo 1 > got${ENTER}` })
  // Messages are handled in the order received, so a reply to the unknown request means the earlier input was also sent to the host.
  await c.ask({ type: 'none' })
  let closed = false
  const closing = daemon.close().then(() => (closed = true))
  return { dir, hostPid, closing, closed: () => closed }
}

// Windows has no SIGSTOP.
test.skipIf(win)('closing the daemon waits until the host has received the input sent', async ({ onTestFinished }) => {
  const { dir, hostPid, closing, closed } = await closeWhileHostIsStopped(onTestFinished)
  await sleep(500)
  expect(closed()).toBe(false)
  process.kill(hostPid, 'SIGCONT')
  await closing
  await waitFor(() => expect(readdirSync(dir)).toContain('got'))
})

test.skipIf(win)('the daemon closes even if the host does not answer', async ({ onTestFinished }) => {
  const { closing } = await closeWhileHostIsStopped(onTestFinished)
  const from = Date.now()
  await closing
  expect(Date.now() - from).toBeLessThan(8000)
})
