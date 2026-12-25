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

/** Pitter 서버처럼 붙어 터미널마다 화면을 그린다. */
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
      if (!r) throw new Error('답이 없다')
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
      if (!r.ok || !r.session) throw new Error(`만들지 못했다: ${r.ok ? '' : r.message}`)
      return r.session
    },
    text: async (id: string) => plainText(await screens.get(id)!.snapshot()),
  }
}

const upgrade = (url: string, headers: Record<string, string>) =>
  new Promise<number>((ok, fail) => {
    const ws = new WebSocket(url.replace('http', 'ws'), { headers })
    ws.on('unexpected-response', (_q, r) => ok(r.statusCode!))
      .on('open', () => fail(new Error('열렸다')))
      .on('error', () => undefined)
  })

test('등록 코드 문자열을 만들고 읽는다', () => {
  const code = { address: '100.64.0.1', port: 47810, secret: 'AbC-_123' }
  expect(decodeCode(encodeCode(code))).toEqual(code)
  expect(decodeCode(`  ${encodeCode(code)}\n`)).toEqual(code)
  for (const bad of ['', 'orca://pair?x', 'krill-daemon://1.2.3.4/x', 'krill-daemon://1.2.3.4:99999/abc'])
    expect(() => decodeCode(bad)).toThrow('Pitter 데몬 등록 코드가 아니다')
})

test('토큰이 없거나 브라우저가 보낸 요청은 거절한다', async ({ onTestFinished }) => {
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

test('코드로 토큰을 받고 스스로 해제한다', async ({ onTestFinished }) => {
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

test('연결 둘이 같은 터미널을 쓰고, 한쪽이 끊겨도 계속된다', async ({ onTestFinished }) => {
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

test('읽지 않는 연결이 있어도 다른 연결은 다 받고, 다시 읽으면 따라잡는다', async ({ onTestFinished }) => {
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

test('끝난 터미널은 마지막 화면과 종료를 주고, 없는 터미널은 없다고 한다', async ({ onTestFinished }) => {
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

test('잘못된 요청은 그 요청만 실패한다', async ({ onTestFinished }) => {
  const { dir, connect } = await start(onTestFinished)
  const a = await connect()
  expect(await a.ask({ type: 'create', cwd: dir, cols: 1, rows: 24 })).toMatchObject({ ok: false })
  expect(await a.ask({ type: 'create', cwd: join(dir, '없는 폴더'), cols: 80, rows: 24 })).toMatchObject({ ok: false })
  expect(await a.ask({ type: '모름' })).toMatchObject({ ok: false, message: expect.stringContaining('모르는 메시지') })
  a.ws.send('{깨짐')
  a.send({ type: 'input', id: '없음', data: 'x' })
  a.send({ type: 'detach', id: '없음' })
  expect((await a.create(dir)).alive).toBe(true)
  expect(a.closed()).toBeUndefined()
})

test('뗀 터미널의 출력은 오지 않는다', async ({ onTestFinished }) => {
  const { dir, connect } = await start(onTestFinished)
  const [a, b] = [await connect(), await connect()]
  const s = await a.create(dir)
  let seen = 0
  b.ws.on('message', (raw) => (seen += String(raw).includes('"type":"data"') ? 1 : 0))
  for (const c of [a, b]) c.send({ type: 'attach', id: s.id })
  // 스냅샷을 기다리는 사이에 떼도 떨어져야 한다.
  b.send({ type: 'detach', id: s.id })
  await waitFor(() => expect(a.ofType('snapshot')).toHaveLength(1))
  a.send({ type: 'input', id: s.id, data: printLine('one', '-1') })
  await waitFor(async () => expect(await a.text(s.id)).toContain('one-1'))
  expect(seen).toBe(0)
})

test('해제하면 열린 연결도 곧 끊긴다', async ({ onTestFinished }) => {
  const { clients, id, connect } = await start(onTestFinished)
  const a = await connect()
  clients.revoke(id)
  await waitFor(() => expect(a.closed()).toBe(4401), 3000)
})

test('해제한 연결이 닫기에 답하지 않아도 2초 안에 끊는다', async ({ onTestFinished }) => {
  const { dir, clients, id, connect } = await start(onTestFinished)
  mkdirSync(join(dir, 'sessions'), { recursive: true })
  const a = await connect()
  // 읽지 않으면 닫기에도 답하지 않는다.
  a.ws.pause()
  clients.revoke(id)
  await new Promise((r) => setTimeout(r, 2500))
  a.send({ type: 'create', reqId: 'r', cwd: dir, cols: 80, rows: 24 })
  await new Promise((r) => setTimeout(r, 1000))
  expect(readdirSync(join(dir, 'sessions'))).toEqual([])
})

/** ping에 스스로 답하지 않는 연결. */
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

test('출력이 밀려 ping 답이 늦은 연결은 두고, 답이 없는 연결은 끊는다', async ({ onTestFinished }) => {
  const pingMs = 1000
  const { daemon, token } = await start(onTestFinished, { pingMs })
  const late = await mute(daemon.port, token, onTestFinished)
  const dead = await mute(daemon.port, token, onTestFinished)
  // 한 번 걸러 답한다. 답이 늘 다음 ping 뒤에 간다.
  let pings = 0
  late.ws.on('ping', () => ++pings % 2 === 0 && late.ws.pong())
  await waitFor(() => expect(dead.state.closed).toBe(true))
  await new Promise((r) => setTimeout(r, pingMs * 4))
  expect(late.state.closed).toBe(false)
})

test('등록 목록을 읽지 못하면 그 연결만 거절하고 데몬은 계속 돈다', async ({ onTestFinished }) => {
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

test('호스트를 잃으면 연결을 닫고 새 호스트로 다시 시작한다', async ({ onTestFinished }) => {
  const { dir, connect } = await start(onTestFinished)
  const a = await connect()
  const s = await a.create(dir)
  a.send({ type: 'attach', id: s.id })
  a.send({ type: 'input', id: s.id, data: printLine('last', '-1') })
  await waitFor(async () => expect(await a.text(s.id)).toContain('last-1'))
  // 이 시험이 띄운 호스트다.
  const saved = JSON.parse(readFileSync(join(dir, 'sessions', s.id, 'session.json'), 'utf8')) as { hostPid: number }
  process.kill(saved.hostPid, 'SIGTERM')
  await waitFor(() => expect(isAlive(saved.hostPid)).toBe(false))
  await waitFor(() => expect(a.closed()).toBe(1012))
  const b = await waitFor(connect)
  await waitFor(() => expect(b.ofType('hello')[0]?.sessions).toMatchObject([{ id: s.id, alive: false, gap: true }]))
  expect((await b.create(dir)).alive).toBe(true)
})

test('이미 쓰는 포트면 다른 포트로 옮기지 않고 실패한다', async ({ onTestFinished }) => {
  const { daemon } = await start(onTestFinished)
  const dir = testDir()
  onTestFinished(() => cleanup(dir))
  await expect(startDaemon({ dir, binary: hostBinary, port: daemon.port, log: () => undefined })).rejects.toThrow(
    'EADDRINUSE',
  )
})

test.skipIf(win)('계속 쏟아지는 출력 중에도 Ctrl+C가 먹는다', async ({ onTestFinished }) => {
  const { dir, connect } = await start(onTestFinished)
  const a = await connect()
  const s = await a.create(dir)
  a.send({ type: 'attach', id: s.id })
  // 짧은 명령을 되풀이하는 반복문은 sh가 인터럽트를 놓칠 때가 있어 프로세스 하나로 쏟아 낸다.
  a.send({ type: 'input', id: s.id, data: 'yes n20.\n' })
  await waitFor(async () => expect(await a.text(s.id)).toContain('n20.'))
  a.send({ type: 'input', id: s.id, data: '\x03' })
  // 인터럽트는 그때까지 쌓인 입력을 버리므로 프롬프트가 돌아올 때까지 기다린다.
  await waitFor(async () => expect(await a.text(s.id)).toMatch(/\^C[^]*\$$/))
  a.send({ type: 'input', id: s.id, data: printLine('after', '-1') })
  await waitFor(async () => expect(await a.text(s.id)).toContain('after-1'))
})

test('첫 시작 도중 호스트를 잃으면 프로세스가 끝난다', async ({ onTestFinished }) => {
  const dir = testDir()
  mkdirSync(dir, { recursive: true })
  // hello에는 답하고, 세션을 되살리는 다음 요청에서 사라지는 호스트.
  const host = createServer((socket) => {
    const decoder = new FrameDecoder()
    socket.on('error', () => undefined)
    socket.on('data', (chunk) => {
      const bytes = Buffer.from(chunk)
      // 데몬이 보내는 JSON(0x01)을 이벤트(0x81)로 읽는다.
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
  const started = startDaemon({ dir, binary: join(dir, '없음'), port: 0, log: (line) => logs.push(line) })
  await expect(started).rejects.toThrow()
  // 다시 시작하는 일이 남으면 포트 없는 데몬이 된다. 첫 재시도 간격(1초)보다 오래 본다.
  await sleep(1500)
  expect(logs.filter((l) => l.includes('다시 시작'))).toEqual([])
})

/** 호스트를 멈춰 두고 입력을 보낸 뒤 데몬을 닫는다. */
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
  // 메시지는 받은 순서대로 다루므로 모르는 요청에 답이 오면 앞의 입력도 호스트로 보낸 것이다.
  await c.ask({ type: 'none' })
  let closed = false
  const closing = daemon.close().then(() => (closed = true))
  return { dir, hostPid, closing, closed: () => closed }
}

// Windows에는 SIGSTOP이 없다.
test.skipIf(win)('데몬을 닫을 때 호스트가 보낸 입력을 받을 때까지 기다린다', async ({ onTestFinished }) => {
  const { dir, hostPid, closing, closed } = await closeWhileHostIsStopped(onTestFinished)
  await sleep(500)
  expect(closed()).toBe(false)
  process.kill(hostPid, 'SIGCONT')
  await closing
  await waitFor(() => expect(readdirSync(dir)).toContain('got'))
})

test.skipIf(win)('호스트가 답하지 않아도 데몬은 닫힌다', async ({ onTestFinished }) => {
  const { closing } = await closeWhileHostIsStopped(onTestFinished)
  const from = Date.now()
  await closing
  expect(Date.now() - from).toBeLessThan(8000)
})
