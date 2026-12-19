import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import WebSocket from 'ws'
import { Clients } from '../src/clients.js'
import { startDaemon } from '../src/daemon.js'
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
  testDir,
  testShell,
  waitFor,
  win,
} from './helpers.js'
import { flood } from './scenario.js'

type OnFinished = (fn: () => Promise<void> | void) => void

async function start(onFinished: OnFinished) {
  const dir = testDir()
  onFinished(() => cleanup(dir))
  const daemon = await startDaemon({
    dir,
    binary: hostBinary,
    ...(conptyDllPath ? { conptyDllPath } : {}),
    port: 0,
    shell: testShell(),
    log: () => undefined,
  })
  onFinished(() => daemon.close())
  const clients = new Clients(dir)
  const url = `http://127.0.0.1:${daemon.port}`
  const { id, token } = clients.claim(clients.createCode())!
  const connect = () => client(daemon.port, token, onFinished)
  return { dir, daemon, clients, url, id, token, connect }
}

/** krill 서버처럼 붙어 터미널마다 화면을 그린다. */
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
    expect(() => decodeCode(bad)).toThrow('krill 데몬 등록 코드가 아니다')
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
