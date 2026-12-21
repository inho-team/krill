import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import WebSocket from 'ws'
import { Clients } from '../src/clients.js'
import { startDaemon } from '../src/daemon.js'
import { readCurrent, writeCurrent } from '../src/install/current.js'
import { buildOf } from '../src/protocol.js'
import { cleanup, hostBinary, root as packageRoot, testDir, waitFor } from './helpers.js'
import { daemonFile, installed } from './installed.js'
import { counter, numbers } from './scenario.js'

type OnFinished = (fn: () => Promise<void> | void) => void

const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')
const idOf = (data: string | Buffer) => sha256(data).slice(0, 12)

/** launcher가 app\old를 띄운 것처럼 데몬을 켠다. */
async function start(onFinished: OnFinished, supervised = true, build?: number) {
  const base = testDir()
  const root = join(base, 'daemon')
  const dir = join(base, 'data')
  onFinished(() => cleanup(dir).then(() => cleanup(base)))
  mkdirSync(join(root, 'app/old'), { recursive: true })
  writeFileSync(join(root, 'app/old/daemon.mjs'), 'old')
  writeCurrent(root, { runtime: 'r', app: 'old' })
  const daemon = await startDaemon({
    dir,
    binary: hostBinary,
    port: 0,
    log: () => undefined,
    ...(supervised ? { install: { root, app: 'old', ...(build ? { build } : {}) } } : {}),
  })
  onFinished(() => daemon.close())
  const clients = new Clients(dir)
  const { token } = clients.claim(clients.createCode())!
  const url = `http://127.0.0.1:${daemon.port}/v1/update`
  const send = async (body: string | Buffer, headers: Record<string, string> = {}) => {
    const r = await fetch(url, {
      method: 'POST',
      body: new Uint8Array(Buffer.from(body)),
      headers: { authorization: `Bearer ${token}`, 'x-krill-sha256': sha256(body), ...headers },
    })
    return r.status
  }
  const hello = async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${daemon.port}/v1/ws`, { headers: { authorization: `Bearer ${token}` } })
    onFinished(() => ws.terminate())
    return JSON.parse(String(await new Promise((r) => ws.once('message', r)))) as { app?: string }
  }
  const apps = () => readdirSync(join(root, 'app')).sort()
  return { root, token, url, send, hello, apps }
}

test('받은 파일을 새 폴더에 두고 current를 바꾼다', async ({ onTestFinished }) => {
  const d = await start(onTestFinished)
  expect((await d.hello()).app).toBe('old')
  expect(await d.send('new')).toBe(202)
  const id = idOf('new')
  expect(readCurrent(d.root)).toEqual({ runtime: 'r', app: id, previous: 'old' })
  expect(readFileSync(join(d.root, 'app', id, 'daemon.mjs'), 'utf8')).toBe('new')
  expect(d.apps()).toEqual([id, 'old'].sort())
  // 아직 새 버전으로 바뀌지 않았다.
  expect(await d.send('newer')).toBe(409)
  expect(readCurrent(d.root)?.app).toBe(id)
})

test('이미 그 버전이면 바꾸지 않는다', async ({ onTestFinished }) => {
  const base = testDir()
  const root = join(base, 'daemon')
  const dir = join(base, 'data')
  onTestFinished(() => cleanup(dir).then(() => cleanup(base)))
  const app = idOf('same')
  writeCurrent(root, { runtime: 'r', app })
  const daemon = await startDaemon({
    dir,
    binary: hostBinary,
    port: 0,
    log: () => undefined,
    install: { root, app },
  })
  onTestFinished(() => daemon.close())
  const clients = new Clients(dir)
  const { token } = clients.claim(clients.createCode())!
  const r = await fetch(`http://127.0.0.1:${daemon.port}/v1/update`, {
    method: 'POST',
    body: 'same',
    headers: { authorization: `Bearer ${token}`, 'x-krill-sha256': sha256('same') },
  })
  expect(r.status).toBe(200)
  expect(readCurrent(root)).toEqual({ runtime: 'r', app })
})

const numbered = (build: number) => `// krill-daemon build=${build}\n`

test('더 오래된 파일은 412로 거절하고 아무것도 바꾸지 않는다', async ({ onTestFinished }) => {
  const d = await start(onTestFinished, true, 200)
  expect(await d.send(numbered(100))).toBe(412)
  // 번호를 넣기 전의 앱이 보낸 파일이다.
  expect(await d.send('new')).toBe(412)
  // 깨진 파일은 오래된 것과 구분한다.
  expect(await d.send(numbered(100), { 'x-krill-sha256': sha256('x') })).toBe(400)
  expect(readCurrent(d.root)).toEqual({ runtime: 'r', app: 'old' })
  expect(d.apps()).toEqual(['old'])
})

test('번호가 같거나 더 새로우면 받는다', async ({ onTestFinished }) => {
  for (const build of [200, 201]) {
    const d = await start(onTestFinished, true, 200)
    expect(await d.send(numbered(build))).toBe(202)
  }
})

test('자기 번호를 모르는 데몬은 번호를 따지지 않고 받는다', async ({ onTestFinished }) => {
  const d = await start(onTestFinished)
  expect(await d.send(numbered(1))).toBe(202)
})

test('번호는 데몬 묶음의 첫 줄에만 있다', () => {
  expect(buildOf(daemonFile())).toBeGreaterThan(1_700_000_000)
  expect(readFileSync(join(packageRoot, 'out/app/launcher.mjs'), 'utf8')).not.toContain('// krill-daemon build=')
  expect(buildOf(Buffer.from(`x\n${numbered(1)}`))).toBeUndefined()
  expect(buildOf(Buffer.from('// krill-daemon build=1x\n'))).toBeUndefined()
})

test('해시가 다르면 400이고 current와 app 폴더가 그대로다', async ({ onTestFinished }) => {
  const d = await start(onTestFinished)
  for (const bad of [sha256('other'), '', 'x']) expect(await d.send('new', { 'x-krill-sha256': bad })).toBe(400)
  expect(readCurrent(d.root)).toEqual({ runtime: 'r', app: 'old' })
  expect(d.apps()).toEqual(['old'])
})

test('보내다 끊기면 아무것도 바뀌지 않고 다시 보낼 수 있다', async ({ onTestFinished }) => {
  const d = await start(onTestFinished)
  const half = request(d.url, {
    method: 'POST',
    headers: { authorization: `Bearer ${d.token}`, 'x-krill-sha256': sha256('new'), 'content-length': '100' },
  })
  half.on('error', () => undefined)
  await new Promise<void>((r) => half.write('ne', () => r()))
  // 멈춘 채로 있어도 다른 요청을 막지 않는다.
  expect(await d.send('new', { 'x-krill-sha256': sha256('x') })).toBe(400)
  half.destroy()
  await waitFor(() => expect(half.closed).toBe(true))
  expect(d.apps()).toEqual(['old'])
  expect(readCurrent(d.root)?.app).toBe('old')
  expect(await d.send('new')).toBe(202)
})

test('앞서 쓰다 만 폴더가 남아 있어도 받는다', async ({ onTestFinished }) => {
  const d = await start(onTestFinished)
  const id = idOf('new')
  for (const name of [id, `${id}.tmp`]) {
    mkdirSync(join(d.root, 'app', name))
    writeFileSync(join(d.root, 'app', name, 'daemon.mjs'), 'ne')
  }
  expect(await d.send('new')).toBe(202)
  expect(readFileSync(join(d.root, 'app', id, 'daemon.mjs'), 'utf8')).toBe('new')
  expect(d.apps()).toEqual([id, 'old'].sort())
})

test('토큰이 없거나 Origin이 있으면 거절한다', async ({ onTestFinished }) => {
  const d = await start(onTestFinished)
  expect(await d.send('new', { authorization: '' })).toBe(401)
  expect(await d.send('new', { authorization: 'Bearer x' })).toBe(401)
  expect(await d.send('new', { origin: 'http://127.0.0.1' })).toBe(403)
  expect(d.apps()).toEqual(['old'])
})

test('8MiB를 넘으면 413이다', async ({ onTestFinished }) => {
  const d = await start(onTestFinished)
  expect(await d.send(Buffer.alloc(8 * 1024 * 1024 + 1))).toBe(413)
  expect(d.apps()).toEqual(['old'])
  expect(await d.send(Buffer.alloc(8 * 1024 * 1024))).toBe(202)
})

test('launcher 없이 뜬 데몬은 409이고 hello에 app이 없다', async ({ onTestFinished }) => {
  const d = await start(onTestFinished, false)
  expect((await d.hello()).app).toBeUndefined()
  expect(await d.send('new')).toBe(409)
  expect(d.apps()).toEqual(['old'])
})

test('지금 버전과 앞 버전만 남기고 옛 app 폴더를 지운다', async ({ onTestFinished }) => {
  const d = await start(onTestFinished)
  for (const name of ['older', 'oldest']) {
    mkdirSync(join(d.root, 'app', name))
    writeFileSync(join(d.root, 'app', name, 'daemon.mjs'), name)
  }
  // 모르는 파일이 든 폴더는 지우지 못하고 넘어간다.
  writeFileSync(join(d.root, 'app/oldest/메모.txt'), '')
  expect(await d.send('new')).toBe(202)
  expect(d.apps()).toEqual([idOf('new'), 'old', 'oldest'].sort())
  expect(existsSync(join(d.root, 'app/oldest/메모.txt'))).toBe(true)
})

test('실제 데몬을 올려도 같은 셸이 이어지고, 켜지지 않는 버전은 되돌아온다', async ({ onTestFinished }) => {
  const krill = installed(onTestFinished)
  krill.launch()
  const update = async (port: number, body: Buffer) => {
    const r = await fetch(`http://127.0.0.1:${port}/v1/update`, {
      method: 'POST',
      body: new Uint8Array(body),
      headers: { authorization: `Bearer ${krill.claim()}`, 'x-krill-sha256': sha256(body) },
    })
    return r.status
  }
  /** 화면에 번호가 하나도 빠지지 않고 from보다 많이 이어졌는지 본다. */
  const counting = async (daemon: Awaited<ReturnType<typeof krill.connect>>, id: string, from: number) =>
    await waitFor(async () => {
      const seen = numbers(await daemon.text(id))
      expect(seen.length).toBeGreaterThan(from)
      expect(seen).toEqual(seen.map((_, i) => i + 1))
      return seen.length
    })

  const a = await krill.port(1)
  const first = await krill.connect(a)
  expect(first.hello.app).toBe('a')
  expect(first.hello.build).toBe(buildOf(daemonFile()))
  const { id, pid } = await first.create()
  first.send({ type: 'attach', id })
  first.send({ type: 'input', id, data: counter })
  let seen = await counting(first, id, 20)

  const next = Buffer.concat([daemonFile(), Buffer.from('\n// 다음 버전\n')])
  expect(await update(a, next)).toBe(202)
  const b = await krill.port(2)
  const second = await krill.connect(b)
  expect(second.hello.app).toBe(idOf(next))
  expect(second.hello.sessions).toMatchObject([{ id, pid, alive: true, gap: false }])
  second.send({ type: 'attach', id })
  seen = await counting(second, id, seen)
  expect(readCurrent(krill.root)?.app).toBe(idOf(next))

  expect(await update(b, Buffer.from(`${numbered(buildOf(next)!)}process.exit(1)`))).toBe(202)
  const third = await krill.connect(await krill.port(3))
  expect(third.hello.app).toBe(idOf(next))
  expect(third.hello.sessions).toMatchObject([{ id, pid, alive: true, gap: false }])
  third.send({ type: 'attach', id })
  await counting(third, id, seen)
})
