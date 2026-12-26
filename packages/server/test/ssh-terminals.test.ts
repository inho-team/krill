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
        name: '시험',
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
  /** 호스트 키를 받아들이고 연다. */
  const opened = async (id: string) => {
    for (let i = 0; i < 3; i++) {
      const r = await mac.open(id)
      if (r.state !== 'host_key') return as(r, 'opened').terminal
      expect((await mac.trust(r.question.connectionId, r.question.seen)).status).toBe(200)
    }
    throw new Error('호스트 키를 계속 묻는다')
  }
  return { t, mac, opened }
}
const at = (x: { hostId: string; terminalId: string }) => ({ hostId: x.hostId, terminalId: x.terminalId })
type Screen = Awaited<ReturnType<typeof screen>>
/** 화면이 그린 글(스냅샷과 그 뒤 출력). */
const text = (s: Screen) =>
  s.ofType('terminal.snapshot').at(-1)?.serialized +
  s
    .ofType('terminal.data')
    .map((m) => m.data)
    .join('')

describe('열기', () => {
  test('처음 보는 서버는 키를 확인한 뒤에 붙고, 화면이 글을 주고받는다', async () => {
    const { t, mac } = await setup()
    const s = await sshd()
    const c = await mac.create(s)
    const { question } = as(await mac.open(c.id), 'host_key')
    expect(question).toEqual({ kind: 'first', connectionId: c.id, seen: s.hostKey })
    // 확인하기 전에는 비밀번호를 보내지 않는다.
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
    a.send({ type: 'terminal.input', ...at(terminal), data: '안녕' })
    await until(() => expect(text(a)).toContain('echo:안녕'))
    a.ws.close()
  })

  test('저장하지 않은 비밀번호는 묻고, 답은 저장하지 않는다', async () => {
    const { mac } = await setup()
    const s = await sshd()
    const c = await mac.create(s, { secrets: undefined })
    // 키를 확인하기 전에는 묻지 않는다.
    as(await mac.open(c.id), 'host_key')
    await mac.trust(c.id, s.hostKey)
    const { prompt } = as(await mac.open(c.id), 'prompt')
    expect(prompt).toMatchObject({ connectionId: c.id, kind: 'password', prompts: [{ prompt: '', echo: false }] })
    as(await mac.answer(prompt.attempt, [PASSWORD]), 'opened')
    expect((await mac.list()).connections[0]!.saved.password).toBe(false)
    // 끝난 물음에는 답하지 못한다.
    expect((await mac.call('/connections/answer', 'POST', { attempt: prompt.attempt, answers: ['x'] })).status).toBe(
      404,
    )
  })

  test('서버가 묻는 말을 전하고, 그만두면 그만둔 것으로 끝난다', async () => {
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

  test('개인 키 파일을 읽고, 잠긴 키면 암호를 묻는다. 없는 파일의 경로는 오류에 넣지 않는다', async () => {
    const { mac } = await setup()
    const key = newKey('열쇠말')
    const s = await sshd({ keys: [key] })
    const file = join(mkdtempSync(join(tmpdir(), 'pitter-key-')), 'id_test')
    writeFileSync(file, key.private)
    const c = await mac.create(s, { auth: 'key', keyPath: file, secrets: undefined })
    as(await mac.open(c.id), 'host_key')
    await mac.trust(c.id, s.hostKey)
    const { prompt } = as(await mac.open(c.id), 'prompt')
    expect(prompt.kind).toBe('passphrase')
    as(await mac.answer(prompt.attempt, ['열쇠말']), 'opened')
    await mac.call(`/connections/${c.id}`, 'PATCH', { keyPath: `${file}-없음` })
    const failed = as(await mac.open(c.id), 'failed')
    expect(failed.failure).toBe('key')
    expect(failed.message).not.toContain('id_test')
  })

  test('틀린 비밀번호는 auth로 끝나고 응답과 로그에 비밀번호가 없다', async () => {
    const { mac } = await setup()
    const s = await sshd()
    const c = await mac.create(s, { secrets: { password: 'wrong-pw' } })
    as(await mac.open(c.id), 'host_key')
    await mac.trust(c.id, s.hostKey)
    const r = as(await mac.open(c.id), 'failed')
    expect(r).toMatchObject({ connectionId: c.id, failure: 'auth' })
    expect(JSON.stringify([r, await mac.list()])).not.toContain('wrong-pw')
  })

  test('바뀐 호스트 키는 옛 키와 함께 묻는다', async () => {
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

  test('다른 서버를 거쳐 붙고, 다 쓰면 두 연결을 모두 끊는다', async () => {
    const { mac, opened } = await setup()
    const [hop, target] = [await sshd(), await sshd()]
    const via = await mac.create(hop, { name: '길목' })
    const c = await mac.create(target, { via: via.id })
    const first = await opened(c.id)
    expect(hop.events).toContain(`tunnel 127.0.0.1:${target.port}`)
    // 길목이 끊기면 그 위의 터미널도 끝난다.
    hop.drop()
    await until(async () => expect((await mac.list()).terminals).toEqual([]))
    expect((await opened(c.id)).terminalId).not.toBe(first.terminalId)
  })
})

describe('화면', () => {
  test('늦게 붙은 화면도 지난 출력을 받고, 같은 셸을 함께 본다', async () => {
    const { t, mac, opened } = await setup()
    const s = await sshd()
    const x = at(await opened((await mac.create(s)).id))
    const a = await screen(t.server.url)
    a.send({ type: 'terminal.attach', reqId: 'r', ...x, cols: 100, rows: 30 })
    await until(() => expect(text(a)).toContain('ready'))
    s.say('지난 출력\r\n')
    await until(() => expect(text(a)).toContain('지난 출력'))
    const b = await screen(t.server.url)
    b.send({ type: 'terminal.attach', reqId: 'r', ...x, cols: 100, rows: 30 })
    await until(() => expect(text(b)).toContain('지난 출력'))
    s.say('함께\r\n')
    await until(() => {
      for (const v of [a, b]) expect(text(v).split('함께')).toHaveLength(2)
    })
    a.ws.close()
    b.ws.close()
  })

  test('폰이 보는 동안은 폰 크기를 쓰고, 되돌리면 데스크톱 크기로 온다', async () => {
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

  test('셸이 끝나면 end, 연결이 끊기면 ssh_lost로 알리고 목록에서 뺀다', async () => {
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

  test('연결을 지우면 그 터미널을 닫는다', async () => {
    const { mac, opened } = await setup()
    const s = await sshd()
    const { id } = await mac.create(s)
    await opened(id)
    expect((await mac.call(`/connections/${id}`, 'DELETE')).status).toBe(200)
    expect(await mac.list()).toEqual({ connections: [], terminals: [] })
  })
})

describe('폰', () => {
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
    if (!('ws' in c)) throw new Error('폰이 붙지 못했다')
    onTestFinished(() => c.ws.close())
    const got: ServerMessage[] = []
    c.ws.on('message', (raw) => got.push(JSON.parse(String(raw)) as ServerMessage))
    const send = (m: object) => c.ws.send(JSON.stringify({ v: 1, ...m }))
    return { ...base, phone, unlock, send, got }
  }
  const refused = (r: { status: number; body: unknown }) => [r.status, (r.body as ApiError).code]

  test('만들기·고치기·지우기는 잠금을 풀어야 한다', async () => {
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

  test('운영 터미널은 잠금을 푼 폰만 열고, id를 알아도 붙지 못한다', async () => {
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

  test('운영 서버를 거쳐 가는 연결도 잠금을 풀어야 연다', async () => {
    const { mac, phone } = await phoneSetup()
    const via = await mac.create(await sshd(), { production: true })
    const c = await mac.create(await sshd(), { via: via.id })
    expect(refused(await phone.call(`/connections/${c.id}/open`, 'POST', { cols: 40, rows: 20 }))[0]).toBe(403)
  })

  test('처음 보는 키는 폰에서 받지만, 바뀐 키는 잠금을 풀어야 받는다', async () => {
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

describe('셸을 남기는 시간', () => {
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

  test('보는 화면이 없으면 정한 시간 뒤에 끊고, 보는 동안은 남긴다', async () => {
    const { ssh, host, id } = await service(80)
    const view = host.open(id, sink())
    await new Promise((r) => setTimeout(r, 200))
    expect(ssh.list()).toHaveLength(1)
    view.close()
    await until(() => expect(ssh.list()).toEqual([]))
  })

  test('한꺼번에 많이 온 출력을 빠뜨리지 않는다', async () => {
    const { s, host, id } = await service(60_000)
    const got: string[] = []
    host.open(id, sink(got))
    await until(() => expect(got.join('')).toContain('ready'))
    const line = `${'가'.repeat(1000)}\r\n`
    for (let i = 0; i < 4000; i++) s.say(line)
    s.say('끝났다')
    await vi.waitFor(() => expect(got.at(-1)).toContain('끝났다'), { timeout: 20_000, interval: 50 })
    expect(got.join('').split('가').length - 1).toBe(4_000_000)
  }, 30_000)
})
