import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  UNLOCK_HEADER,
  type ApiError,
  type Connection,
  type ConnectionResult,
  type ConnectionsSnapshot,
  type ServerMessage,
  type Unlocked,
} from '@pitter/protocol'
import { afterEach, describe, expect, onTestFinished, test, vi } from 'vitest'
import { newKey, startFakeSshd, type FakeSshd, type FakeSshdOptions } from '../../connections/test/fake-sshd.js'
import { ConnectionsStore } from '../src/connections/connections-store.js'
import type { SecretBox } from '../src/shared/secret-box.js'
import { SshTerminals } from '../src/connections/ssh-terminals.js'
import { openStore } from '../src/storage/store.js'
import { connect, pair, start } from './external-fixture.js'
import { screen } from './helpers.js'

const until = (f: () => void) => vi.waitFor(f, { timeout: 5000, interval: 10 })
const PASSWORD = 'pw-secret'
const PIN = '482913'
const box: SecretBox = {
  seal: async (text) => Buffer.from(text).map((b) => b ^ 0x5a) as Buffer,
  open: async (data) => Buffer.from(data.map((b) => b ^ 0x5a)).toString(),
}

const running: FakeSshd[] = []
afterEach(async () => {
  for (const s of running.splice(0)) await s.stop()
})
async function sshd(opts: FakeSshdOptions = {}) {
  const s = await startFakeSshd({ password: PASSWORD, ...opts })
  running.push(s)
  return s
}
type Is<S extends ConnectionResult['state']> = Extract<ConnectionResult, { state: S }>
function as<S extends ConnectionResult['state']>(r: ConnectionResult, state: S): Is<S> {
  expect(r).toMatchObject({ state })
  return r as Is<S>
}
type Call = (path: string, method?: string, body?: unknown) => Promise<{ status: number; body: unknown }>

function api(call: Call) {
  const post = async (path: string, body: unknown) => (await call(path, 'POST', body)).body as ConnectionResult
  return {
    call,
    list: async () => (await call('/connections')).body as ConnectionsSnapshot,
    create: async (s: FakeSshd, over: Record<string, unknown> = {}) => {
      const r = await call('/connections', 'POST', {
        name: 'Test',
        kind: 'ssh',
        host: '127.0.0.1',
        port: s.port,
        user: 'me',
        auth: 'password',
        secrets: { password: PASSWORD },
        ...over,
      })
      expect(r.status).toBe(200)
      return r.body as Connection
    },
    open: (id: string, size = { cols: 100, rows: 30 }) => post(`/connections/${id}/open`, size),
    answer: (attempt: string, answers: string[] | null) => post('/connections/answer', { attempt, answers }),
    trust: (id: string, seen: unknown) => call(`/connections/${id}/host-key`, 'POST', { accept: true, seen }),
  }
}

async function setup() {
  const t = await start('ok', undefined, { secrets: box })
  const mac = api(async (path, method = 'GET', body) => {
    const r = await t.local(`/api/v1${path}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
    return { status: r.status, body: await r.json() }
  })
  /** Accepts the host key and opens. */
  const opened = async (id: string) => {
    for (let i = 0; i < 3; i++) {
      const r = await mac.open(id)
      if (r.state !== 'host_key') return as(r, 'opened').terminal
      expect((await mac.trust(r.question.connectionId, r.question.seen)).status).toBe(200)
    }
    throw new Error('keeps asking about the host key')
  }
  return { t, mac, opened }
}
const at = (x: { hostId: string; terminalId: string }) => ({ hostId: x.hostId, terminalId: x.terminalId })
type Screen = Awaited<ReturnType<typeof screen>>
/** The text a screen drew (the snapshot and the output after it). */
const text = (s: Screen) =>
  s.ofType('terminal.snapshot').at(-1)?.serialized +
  s
    .ofType('terminal.data')
    .map((m) => m.data)
    .join('')

describe('opening', () => {
  test('a server seen for the first time attaches after its key is confirmed, and the screen exchanges text', async () => {
    const { t, mac } = await setup()
    const s = await sshd()
    const c = await mac.create(s)
    const { question } = as(await mac.open(c.id), 'host_key')
    expect(question).toEqual({ kind: 'first', connectionId: c.id, seen: s.hostKey })
    // The password is not sent before the confirmation.
    expect(s.events).toEqual([])
    const other = { ...s.hostKey, fingerprint: `SHA256:${'A'.repeat(43)}` }
    expect((await mac.trust(c.id, other)).status).toBe(400)
    await mac.trust(c.id, s.hostKey)
    const { terminal } = as(await mac.open(c.id), 'opened')
    expect(terminal.hostId).toBe(`ssh:${c.id}`)
    expect((await mac.list()).terminals).toEqual([terminal])

    const a = await screen(t.server.url)
    a.send({ type: 'terminal.attach', reqId: 'r', ...at(terminal), cols: 100, rows: 30 })
    await until(() => expect(text(a)).toContain('ready 100x30'))
    expect(a.ofType('terminal.snapshot')[0]).toMatchObject({ cols: 100, rows: 30, answered: true })
    a.send({ type: 'terminal.input', ...at(terminal), data: 'hello' })
    await until(() => expect(text(a)).toContain('echo:hello'))
    a.ws.close()
  })

  test('asks for a password that is not saved, and does not save the answer', async () => {
    const { mac } = await setup()
    const s = await sshd()
    const c = await mac.create(s, { secrets: undefined })
    // It does not ask before the key is confirmed.
    as(await mac.open(c.id), 'host_key')
    await mac.trust(c.id, s.hostKey)
    const { prompt } = as(await mac.open(c.id), 'prompt')
    expect(prompt).toMatchObject({ connectionId: c.id, kind: 'password', prompts: [{ prompt: '', echo: false }] })
    as(await mac.answer(prompt.attempt, [PASSWORD]), 'opened')
    expect((await mac.list()).connections[0]!.saved.password).toBe(false)
    // A question that has ended cannot be answered.
    expect((await mac.call('/connections/answer', 'POST', { attempt: prompt.attempt, answers: ['x'] })).status).toBe(
      404,
    )
  })

  test('passes on what the server asks, and giving up ends it as given up', async () => {
    const { mac } = await setup()
    const s = await sshd({ code: '123456', methods: ['keyboard-interactive'] })
    const c = await mac.create(s, { auth: 'keyboard', secrets: undefined })
    as(await mac.open(c.id), 'host_key')
    await mac.trust(c.id, s.hostKey)
    const first = as(await mac.open(c.id), 'prompt').prompt
    expect(first).toMatchObject({ kind: 'server', prompts: [{ prompt: 'Password: ', echo: false }] })
    as(await mac.answer(first.attempt, null), 'canceled')
    const second = as(await mac.open(c.id), 'prompt').prompt
    as(await mac.answer(second.attempt, ['123456']), 'opened')
  })

  test('reads a private key file and asks for the passphrase of a locked key; the path of a missing file is not put in the error', async () => {
    const { mac } = await setup()
    const key = newKey('key phrase')
    const s = await sshd({ keys: [key] })
    const file = join(mkdtempSync(join(tmpdir(), 'pitter-key-')), 'id_test')
    writeFileSync(file, key.private)
    const c = await mac.create(s, { auth: 'key', keyPath: file, secrets: undefined })
    as(await mac.open(c.id), 'host_key')
    await mac.trust(c.id, s.hostKey)
    const { prompt } = as(await mac.open(c.id), 'prompt')
    expect(prompt.kind).toBe('passphrase')
    as(await mac.answer(prompt.attempt, ['key phrase']), 'opened')
    await mac.call(`/connections/${c.id}`, 'PATCH', { keyPath: `${file}-missing` })
    const failed = as(await mac.open(c.id), 'failed')
    expect(failed.failure).toBe('key')
    expect(failed.message).not.toContain('id_test')
  })

  test('a wrong password ends as auth, and neither the response nor the logs hold the password', async () => {
    const { mac } = await setup()
    const s = await sshd()
    const c = await mac.create(s, { secrets: { password: 'wrong-pw' } })
    as(await mac.open(c.id), 'host_key')
    await mac.trust(c.id, s.hostKey)
    const r = as(await mac.open(c.id), 'failed')
    expect(r).toMatchObject({ connectionId: c.id, failure: 'auth' })
    expect(JSON.stringify([r, await mac.list()])).not.toContain('wrong-pw')
  })

  test('a changed host key is asked about together with the old key', async () => {
    const { mac, opened } = await setup()
    const s = await sshd()
    const c = await mac.create(s)
    await opened(c.id)
    await s.stop()
    const next = await sshd({ port: s.port })
    await until(async () => expect((await mac.list()).terminals).toEqual([]))
    const { question } = as(await mac.open(c.id), 'host_key')
    expect(question).toEqual({ kind: 'changed', connectionId: c.id, seen: next.hostKey, previous: s.hostKey })
    expect(next.events).toEqual([])
  })

  test('attaches through another server, and cuts both connections when done', async () => {
    const { mac, opened } = await setup()
    const [hop, target] = [await sshd(), await sshd()]
    const via = await mac.create(hop, { name: 'Jump' })
    const c = await mac.create(target, { via: via.id })
    const first = await opened(c.id)
    expect(hop.events).toContain(`tunnel 127.0.0.1:${target.port}`)
    // When the jump disconnects, the terminals over it end too.
    hop.drop()
    await until(async () => expect((await mac.list()).terminals).toEqual([]))
    expect((await opened(c.id)).terminalId).not.toBe(first.terminalId)
  })
})

describe('screen', () => {
  test('a late screen gets the earlier output too, and both watch the same shell', async () => {
    const { t, mac, opened } = await setup()
    const s = await sshd()
    const x = at(await opened((await mac.create(s)).id))
    const a = await screen(t.server.url)
    a.send({ type: 'terminal.attach', reqId: 'r', ...x, cols: 100, rows: 30 })
    await until(() => expect(text(a)).toContain('ready'))
    s.say('earlier output\r\n')
    await until(() => expect(text(a)).toContain('earlier output'))
    const b = await screen(t.server.url)
    b.send({ type: 'terminal.attach', reqId: 'r', ...x, cols: 100, rows: 30 })
    await until(() => expect(text(b)).toContain('earlier output'))
    s.say('together\r\n')
    await until(() => {
      for (const v of [a, b]) expect(text(v).split('together')).toHaveLength(2)
    })
    a.ws.close()
    b.ws.close()
  })

  test('uses the phone size while a phone watches, and returns to the desktop size after that', async () => {
    const { t, mac, opened } = await setup()
    const s = await sshd()
    const x = at(await opened((await mac.create(s)).id))
    const desk = await screen(t.server.url)
    desk.send({ type: 'terminal.attach', reqId: 'r', ...x, cols: 120, rows: 40 })
    await until(() => expect(s.events.at(-1)).toBe('resize 120x40'))
    const phone = await screen(t.server.url)
    phone.send({ type: 'terminal.attach', reqId: 'r', ...x, cols: 45, rows: 20, phone: true })
    await until(() => expect(s.events.at(-1)).toBe('resize 45x20'))
    await until(() => expect(desk.ofType('terminal.snapshot').at(-1)).toMatchObject({ cols: 45, rows: 20 }))
    desk.send({ type: 'terminal.restore', ...x })
    await until(() => expect(s.events.at(-1)).toBe('resize 120x40'))
    desk.ws.close()
    phone.ws.close()
  })

  test('reports end when the shell ends and ssh_lost when the connection drops, and removes it from the list', async () => {
    const { t, mac, opened } = await setup()
    const s = await sshd()
    const { id } = await mac.create(s)
    const view = await screen(t.server.url)
    const attach = async () => {
      const x = at(await opened(id))
      view.send({ type: 'terminal.attach', reqId: 'r', ...x, cols: 80, rows: 24 })
      await until(() => expect(view.ofType('terminal.snapshot').at(-1)).toMatchObject(x))
      return x
    }
    view.send({ type: 'terminal.input', ...(await attach()), data: 'exit 3\r' })
    await until(() => expect(view.ofType('terminal.ended').at(-1)?.reason).toBe('end'))
    const lost = await attach()
    s.drop()
    await until(() => expect(view.ofType('terminal.ended').at(-1)).toMatchObject({ ...lost, reason: 'ssh_lost' }))
    expect((await mac.list()).terminals).toEqual([])
    expect(view.ofType('connections.changed').length).toBeGreaterThan(0)
    view.ws.close()
  })

  test('deleting a connection closes its terminals', async () => {
    const { mac, opened } = await setup()
    const s = await sshd()
    const { id } = await mac.create(s)
    await opened(id)
    expect((await mac.call(`/connections/${id}`, 'DELETE')).status).toBe(200)
    expect(await mac.list()).toEqual({ connections: [], terminals: [] })
  })
})

describe('phone', () => {
  async function phoneSetup() {
    const base = await setup()
    const { port } = await base.t.enable()
    const ext = `http://127.0.0.1:${port}`
    await base.t.local('/api/v1/admin-lock/pin', { method: 'PUT', body: JSON.stringify({ pin: PIN }) })
    const { cookie } = await pair(base.t, ext)
    let token: string | undefined
    const phone = api(async (path, method = 'GET', body) => {
      const r = await fetch(`${ext}/api/v1${path}`, {
        method,
        headers: { cookie, 'content-type': 'application/json', ...(token ? { [UNLOCK_HEADER]: token } : {}) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
      return { status: r.status, body: await r.json() }
    })
    const unlock = async () => {
      token = ((await phone.call('/unlock/pin', 'POST', { pin: PIN })).body as Unlocked).token
    }
    const c = await connect(`${ext.replace('http', 'ws')}/api/v1/ws`, { cookie, origin: ext })
    if (!('ws' in c)) throw new Error('the phone could not attach')
    onTestFinished(() => c.ws.close())
    const got: ServerMessage[] = []
    c.ws.on('message', (raw) => got.push(JSON.parse(String(raw)) as ServerMessage))
    const send = (m: object) => c.ws.send(JSON.stringify({ v: 1, ...m }))
    return { ...base, phone, unlock, send, got }
  }
  const refused = (r: { status: number; body: unknown }) => [r.status, (r.body as ApiError).code]

  test('creating, editing and deleting need the lock to be opened', async () => {
    const { mac, phone, unlock } = await phoneSetup()
    const s = await sshd()
    const c = await mac.create(s)
    const locked = [403, 'locked']
    expect(refused(await phone.call('/connections', 'POST', {}))).toEqual(locked)
    expect(refused(await phone.call(`/connections/${c.id}`, 'PATCH', { name: 'x' }))).toEqual(locked)
    expect(refused(await phone.call(`/connections/${c.id}`, 'DELETE'))).toEqual(locked)
    await unlock()
    expect((await phone.call(`/connections/${c.id}`, 'PATCH', { name: 'x' })).status).toBe(200)
  })

  test('only an unlocked phone opens a production terminal, and knowing the id is not enough to attach', async () => {
    const { mac, opened, phone, unlock, send, got } = await phoneSetup()
    const s = await sshd()
    const c = await mac.create(s, { production: true })
    const x = at(await opened(c.id))
    expect(refused(await phone.call(`/connections/${c.id}/open`, 'POST', { cols: 40, rows: 20 }))).toEqual([
      403,
      'locked',
    ])
    expect((await phone.list()).terminals).toEqual([])
    send({ type: 'terminal.attach', reqId: 'r', ...x, cols: 40, rows: 20 })
    send({ type: 'terminal.input', ...x, data: 'rm' })
    await until(() => expect(got.filter((m) => m.type === 'error')).toHaveLength(2))
    expect(got.some((m) => m.type === 'terminal.snapshot')).toBe(false)
    await unlock()
    expect((await phone.list()).terminals).toHaveLength(1)
    send({ type: 'terminal.attach', reqId: 'r', ...x, cols: 40, rows: 20 })
    await until(() => expect(got.some((m) => m.type === 'terminal.snapshot')).toBe(true))
  })

  test('a connection that goes through a production server also needs the lock to be opened', async () => {
    const { mac, phone } = await phoneSetup()
    const via = await mac.create(await sshd(), { production: true })
    const c = await mac.create(await sshd(), { via: via.id })
    expect(refused(await phone.call(`/connections/${c.id}/open`, 'POST', { cols: 40, rows: 20 }))[0]).toBe(403)
  })

  test('a key seen for the first time is accepted on the phone, but a changed key needs the lock to be opened', async () => {
    const { mac, phone, unlock } = await phoneSetup()
    const s = await sshd()
    const c = await mac.create(s)
    as(await phone.open(c.id), 'host_key')
    expect((await phone.trust(c.id, s.hostKey)).status).toBe(200)
    await s.stop()
    const next = await sshd({ port: s.port })
    as(await phone.open(c.id), 'host_key')
    expect(refused(await phone.trust(c.id, next.hostKey))).toEqual([403, 'locked'])
    await unlock()
    expect((await phone.trust(c.id, next.hostKey)).status).toBe(200)
    as(await phone.open(c.id), 'opened')
  })
})

describe('how long the shell is kept', () => {
  async function service(idleMs: number) {
    const store = new ConnectionsStore(openStore(mkdtempSync(join(tmpdir(), 'pitter-ssh-'))), box)
    const ssh = new SshTerminals({ store, log: () => {}, idleMs })
    onTestFinished(() => ssh.close())
    const s = await sshd()
    const c = await store.create({
      name: 'a',
      kind: 'ssh',
      host: '127.0.0.1',
      port: s.port,
      user: 'me',
      auth: 'password',
      production: false,
      secrets: { password: PASSWORD },
    })
    store.trustHostKey(c.id, s.hostKey)
    const { terminal } = as(await ssh.open(c.id, { cols: 80, rows: 24 }), 'opened')
    return { s, ssh, id: terminal.terminalId.slice(4), host: ssh.host(terminal.hostId) }
  }
  const sink = (got: string[] = []) => ({
    onSnapshot: (x: { serialized: string }) => void got.push(x.serialized),
    onData: (d: string) => void got.push(d),
    onResize: () => {},
    onEnd: () => {},
  })

  test('without a watching screen it is cut after the set time, and it is kept while being watched', async () => {
    const { ssh, host, id } = await service(80)
    const view = host.open(id, sink())
    await new Promise((r) => setTimeout(r, 200))
    expect(ssh.list()).toHaveLength(1)
    view.close()
    await until(() => expect(ssh.list()).toEqual([]))
  })

  test('does not lose output that arrives in a large burst', async () => {
    const { s, host, id } = await service(60_000)
    const got: string[] = []
    host.open(id, sink(got))
    await until(() => expect(got.join('')).toContain('ready'))
    const line = `${'가'.repeat(1000)}\r\n`
    for (let i = 0; i < 4000; i++) s.say(line)
    s.say('all done')
    await vi.waitFor(() => expect(got.at(-1)).toContain('all done'), { timeout: 20_000, interval: 50 })
    expect(got.join('').split('가').length - 1).toBe(4_000_000)
  }, 30_000)
})
