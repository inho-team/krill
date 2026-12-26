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

/** Starts the daemon as if the launcher had started app\old. */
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

test('puts the received file in a new folder and changes current', async ({ onTestFinished }) => {
  const d = await start(onTestFinished)
  expect((await d.hello()).app).toBe('old')
  expect(await d.send('new')).toBe(202)
  const id = idOf('new')
  expect(readCurrent(d.root)).toEqual({ runtime: 'r', app: id, previous: 'old' })
  expect(readFileSync(join(d.root, 'app', id, 'daemon.mjs'), 'utf8')).toBe('new')
  expect(d.apps()).toEqual([id, 'old'].sort())
  // It has not switched to the new version yet.
  expect(await d.send('newer')).toBe(409)
  expect(readCurrent(d.root)?.app).toBe(id)
})

test('does not change anything if it is already that version', async ({ onTestFinished }) => {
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

test('refuses an older file with 412 and changes nothing', async ({ onTestFinished }) => {
  const d = await start(onTestFinished, true, 200)
  expect(await d.send(numbered(100))).toBe(412)
  // This is a file sent by an app from before numbers were added.
  expect(await d.send('new')).toBe(412)
  // A corrupt file is told apart from an old one.
  expect(await d.send(numbered(100), { 'x-krill-sha256': sha256('x') })).toBe(400)
  expect(readCurrent(d.root)).toEqual({ runtime: 'r', app: 'old' })
  expect(d.apps()).toEqual(['old'])
})

test('accepts a file whose number is the same or newer', async ({ onTestFinished }) => {
  for (const build of [200, 201]) {
    const d = await start(onTestFinished, true, 200)
    expect(await d.send(numbered(build))).toBe(202)
  }
})

test('a daemon that does not know its own number accepts files regardless of number', async ({ onTestFinished }) => {
  const d = await start(onTestFinished)
  expect(await d.send(numbered(1))).toBe(202)
})

test('the number is only on the first line of the daemon bundle', () => {
  expect(buildOf(daemonFile())).toBeGreaterThan(1_700_000_000)
  expect(readFileSync(join(packageRoot, 'out/app/launcher.mjs'), 'utf8')).not.toContain('// krill-daemon build=')
  expect(buildOf(Buffer.from(`x\n${numbered(1)}`))).toBeUndefined()
  expect(buildOf(Buffer.from('// krill-daemon build=1x\n'))).toBeUndefined()
})

test('a wrong hash gives 400 and leaves current and the app folder unchanged', async ({ onTestFinished }) => {
  const d = await start(onTestFinished)
  for (const bad of [sha256('other'), '', 'x']) expect(await d.send('new', { 'x-krill-sha256': bad })).toBe(400)
  expect(readCurrent(d.root)).toEqual({ runtime: 'r', app: 'old' })
  expect(d.apps()).toEqual(['old'])
})

test('nothing changes if sending is cut off, and it can be sent again', async ({ onTestFinished }) => {
  const d = await start(onTestFinished)
  const half = request(d.url, {
    method: 'POST',
    headers: { authorization: `Bearer ${d.token}`, 'x-krill-sha256': sha256('new'), 'content-length': '100' },
  })
  half.on('error', () => undefined)
  await new Promise<void>((r) => half.write('ne', () => r()))
  // Even while stalled, it does not block other requests.
  expect(await d.send('new', { 'x-krill-sha256': sha256('x') })).toBe(400)
  half.destroy()
  await waitFor(() => expect(half.closed).toBe(true))
  expect(d.apps()).toEqual(['old'])
  expect(readCurrent(d.root)?.app).toBe('old')
  expect(await d.send('new')).toBe(202)
})

test('accepts it even if a partly written folder remains from before', async ({ onTestFinished }) => {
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

test('refuses without a token or with an Origin', async ({ onTestFinished }) => {
  const d = await start(onTestFinished)
  expect(await d.send('new', { authorization: '' })).toBe(401)
  expect(await d.send('new', { authorization: 'Bearer x' })).toBe(401)
  expect(await d.send('new', { origin: 'http://127.0.0.1' })).toBe(403)
  expect(d.apps()).toEqual(['old'])
})

test('over 8 MiB gives 413', async ({ onTestFinished }) => {
  const d = await start(onTestFinished)
  expect(await d.send(Buffer.alloc(8 * 1024 * 1024 + 1))).toBe(413)
  expect(d.apps()).toEqual(['old'])
  expect(await d.send(Buffer.alloc(8 * 1024 * 1024))).toBe(202)
})

test('a daemon started without a launcher gives 409 and has no app in hello', async ({ onTestFinished }) => {
  const d = await start(onTestFinished, false)
  expect((await d.hello()).app).toBeUndefined()
  expect(await d.send('new')).toBe(409)
  expect(d.apps()).toEqual(['old'])
})

test('keeps only the current and previous versions and deletes old app folders', async ({ onTestFinished }) => {
  const d = await start(onTestFinished)
  for (const name of ['older', 'oldest']) {
    mkdirSync(join(d.root, 'app', name))
    writeFileSync(join(d.root, 'app', name, 'daemon.mjs'), name)
  }
  // A folder with unknown files cannot be deleted and is skipped.
  writeFileSync(join(d.root, 'app/oldest/notes.txt'), '')
  expect(await d.send('new')).toBe(202)
  expect(d.apps()).toEqual([idOf('new'), 'old', 'oldest'].sort())
  expect(existsSync(join(d.root, 'app/oldest/notes.txt'))).toBe(true)
})

test('the same shell continues after updating a real daemon, and a version that does not start is rolled back', async ({
  onTestFinished,
}) => {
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
  /** Checks that the numbers on screen continue past from with none missing. */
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

  const next = Buffer.concat([daemonFile(), Buffer.from('\n// next version\n')])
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
