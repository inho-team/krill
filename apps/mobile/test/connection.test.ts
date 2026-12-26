import type { ServerMessage } from '@pitter/protocol'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { awake, check, claim, RequestFailed, tree, unpair, type Fetch } from '../src/connection/api'
import { ServerLink, type Phase, type Socket } from '../src/connection/link'
import { readPairLink, readTyped } from '../src/connection/pair-link'
import { Vault } from '../src/connection/vault'

test('reads the address and code from the desktop QR code', () => {
  expect(readPairLink('https://mac.tail1.ts.net:47843/pair?code=ABCD2345')).toEqual({
    origin: 'https://mac.tail1.ts.net:47843',
    code: 'ABCD2345',
  })
})

test.each([
  ['https://mac.tail1.ts.net/other?code=ABCD2345', 'not_pair_link'],
  ['just text', 'not_pair_link'],
  ['javascript:alert(1)', 'not_pair_link'],
  ['https://user:pass@mac.tail1.ts.net/pair?code=ABCD2345', 'not_pair_link'],
  ['http://mac.tail1.ts.net/pair?code=ABCD2345', 'needs_https'],
  ['https://mac.tail1.ts.net/pair?code=ABC', 'bad_code'],
  ['https://mac.tail1.ts.net/pair?code=ABCD0OI1', 'bad_code'],
  ['https://mac.tail1.ts.net/pair', 'bad_code'],
])('invalid QR code %s gives %s', (text, problem) => {
  expect(readPairLink(text)).toBe(problem)
})

test('a typed address may leave out https, and the code fixes lowercase and spaces', () => {
  expect(readTyped(' mac.tail1.ts.net:47843 ', 'abcd 2345')).toEqual({
    origin: 'https://mac.tail1.ts.net:47843',
    code: 'ABCD2345',
  })
  for (const wrong of ['', 'ㅗㅅ세://127.0.0.1:47991', 'mаc.tail1.ts.net', 'mac.tail1.ts.net//x', 'mac tail1'])
    expect(readTyped(wrong, 'ABCD2345')).toBe('not_pair_link')
  expect(readTyped('http://10.0.2.2:5000', 'ABCD2345')).toBe('needs_https')
  expect(readTyped('http://10.0.2.2:5000', 'ABCD2345', { allowHttp: true })).toMatchObject({
    origin: 'http://10.0.2.2:5000',
  })
})

const who = { kind: 'device', deviceName: 'phone', appApi: 1 }
const cred = { origin: 'https://mac', token: 'secret', deviceName: 'phone' }
function answers(status: number, body: unknown, url = 'https://mac/') {
  const calls: { url: string; init: RequestInit }[] = []
  const f = (async (u: string, init: RequestInit) => {
    calls.push({ url: u, init })
    const r = typeof body === 'string' ? new Response(body, { status }) : Response.json(body, { status })
    Object.defineProperty(r, 'url', { value: url })
    return r
  }) as unknown as Fetch
  return { f, calls }
}
const reason = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e: unknown) => (e as RequestFailed).reason,
  )

test('registration takes the token from the body and does not use cookies', async () => {
  const { f, calls } = answers(200, { ...who, token: 'secret' })
  expect(await claim(f, { origin: 'https://mac', code: 'ABCD2345' }, 'phone')).toEqual(cred)
  expect(calls[0]!.init.credentials).toBe('omit')
  expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ code: 'ABCD2345', name: 'phone', client: 'app' })
})

test('sends the token only in a header and never in the address', async () => {
  const { f, calls } = answers(200, [])
  await tree(f, cred, 'a/b')
  expect(calls[0]!.url).toBe('https://mac/api/v1/hosts/a%2Fb/tree')
  expect(calls[0]!.init.headers).toMatchObject({ authorization: 'Bearer secret' })
})

test('sorts out failures, and treats only a 401 from Pitter as a removed registration', async () => {
  const at = (status: number, body: unknown, url?: string) => reason(check(answers(status, body, url).f, cred))
  expect(await at(200, who)).toBe('ok')
  expect(await at(401, { code: 'unauthorized', message: '' })).toBe('revoked')
  expect(await at(401, '<html>proxy</html>')).toBe('unreachable')
  expect(await at(401, { error: 'login' })).toBe('unreachable')
  expect(await at(502, 'bad gateway')).toBe('unreachable')
  expect(await at(200, '<html>another server</html>')).toBe('unreachable')
  expect(await at(403, { code: 'forbidden', message: '' })).toBe('cloudflare')
  expect(await at(200, '<html/>', 'https://team.cloudflareaccess.com/cdn-cgi/access/login')).toBe('cloudflare')
  expect(await at(200, { ...who, appApi: undefined })).toBe('outdated_server')
  expect(await at(200, { ...who, appApi: 2 })).toBe('outdated_app')
  const down = (async () => {
    throw new TypeError('Network request failed')
  }) as unknown as Fetch
  expect(await reason(unpair(down, cred))).toBe('unreachable')
})

test('tells the user to update an old server that gives no token', async () => {
  const { f } = answers(200, { kind: 'device', deviceName: 'phone' })
  expect(await reason(claim(f, { origin: 'https://mac', code: 'ABCD2345' }, 'phone'))).toBe('outdated_server')
})

class FakeSocket implements Socket {
  sent: string[] = []
  send(data: string) {
    this.sent.push(data)
  }
  onopen: (() => void) | null = null
  onmessage: ((e: { data?: unknown }) => void) | null = null
  onclose: ((e: { code?: number }) => void) | null = null
  onerror: ((e: unknown) => void) | null = null
  closed = false
  close() {
    this.closed = true
  }
}

function setup() {
  const sockets: FakeSocket[] = []
  const log: string[] = []
  const state = { check: async (): Promise<void> => undefined }
  const link = new ServerLink(
    {
      check: () => state.check(),
      socket: () => {
        const s = new FakeSocket()
        sockets.push(s)
        return s
      },
    },
    {
      phase: (p: Phase) => log.push(p.kind === 'offline' ? `offline:${p.reason}` : p.kind),
      opened: () => log.push('opened'),
      message: (m: ServerMessage) => log.push(m.type),
      revoked: () => log.push('revoked'),
    },
  )
  return { link, sockets, log, state }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())
const settle = () => vi.advanceTimersByTimeAsync(0)

test('connects and receives messages', async () => {
  const { link, sockets, log } = setup()
  link.start()
  await settle()
  sockets[0]!.onopen!()
  sockets[0]!.onmessage!({ data: JSON.stringify({ v: 1, type: 'hosts.changed', hosts: [] }) })
  expect(log).toEqual(['connecting', 'opened', 'connected', 'hosts.changed'])
})

test('reconnects with growing intervals after a disconnect, never over 5 seconds', async () => {
  const { link, sockets, state } = setup()
  let tries = 0
  state.check = async () => {
    tries++
    throw new RequestFailed('unreachable')
  }
  link.start()
  await settle()
  const at: number[] = []
  for (let i = 0; i < 7; i++) {
    const before = tries
    let waited = 0
    while (tries === before) {
      await vi.advanceTimersByTimeAsync(50)
      waited += 50
    }
    at.push(waited)
  }
  expect(at).toEqual([250, 500, 1000, 2000, 4000, 5000, 5000])
  expect(sockets).toHaveLength(0)
})

test('keeps showing the disconnected state while reconnecting by itself', async () => {
  const { link, log, state } = setup()
  state.check = async () => {
    throw new RequestFailed('unreachable')
  }
  link.start()
  await vi.advanceTimersByTimeAsync(2000)
  expect(log.filter((l) => l === 'connecting')).toHaveLength(1)
  link.retryNow()
  expect(log.at(-1)).toBe('connecting')
})

test('4401 and 401 are reported as removed, with no reconnect', async () => {
  const a = setup()
  a.link.start()
  await settle()
  a.sockets[0]!.onopen!()
  a.sockets[0]!.onclose!({ code: 4401 })
  await vi.advanceTimersByTimeAsync(60_000)
  expect(a.log).toEqual(['connecting', 'opened', 'connected', 'revoked'])
  expect(a.sockets).toHaveLength(1)

  const b = setup()
  b.state.check = async () => {
    throw new RequestFailed('revoked')
  }
  b.link.start()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(b.log).toEqual(['connecting', 'revoked'])
})

test('a check that finishes after stopping does not open a connection', async () => {
  const { link, sockets, state } = setup()
  let done!: () => void
  state.check = () => new Promise<void>((r) => (done = r))
  link.start()
  link.stop()
  done()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(sockets).toHaveLength(0)
})

test('notices a network that dropped without a close, using a check request', async () => {
  const { link, sockets, log, state } = setup()
  link.start()
  await settle()
  sockets[0]!.onopen!()
  state.check = async () => {
    throw new RequestFailed('unreachable')
  }
  await vi.advanceTimersByTimeAsync(30_000)
  expect(log.at(-1)).toBe('offline:unreachable')
  expect(sockets[0]!.closed).toBe(true)
})

test('closes the old socket and connects anew after going to the background and back', async () => {
  const { link, sockets } = setup()
  link.start()
  await settle()
  sockets[0]!.onopen!()
  link.stop()
  expect(sockets[0]!.closed).toBe(true)
  link.start()
  await settle()
  expect(sockets).toHaveLength(2)
})

function vault(value: string | null, installed: boolean) {
  const box = { value, installed }
  const v = new Vault(
    {
      get: async () => box.value,
      set: async (x) => void (box.value = x),
      remove: async () => void (box.value = null),
    },
    { exists: () => box.installed, create: () => void (box.installed = true) },
  )
  return { v, box }
}

test('saves the registration and reads it again', async () => {
  const { v } = vault(null, true)
  await v.save(cred)
  expect(await v.load()).toEqual(cred)
  await v.clear()
  expect(await v.load()).toBeUndefined()
})

test('deletes a token left in Keychain when the app is reinstalled', async () => {
  const { v, box } = vault(JSON.stringify(cred), false)
  expect(await v.load()).toBeUndefined()
  expect(box).toEqual({ value: null, installed: true })
})

test('deletes a value that cannot be read', async () => {
  const { v, box } = vault('{"origin":1}', true)
  expect(await v.load()).toBeUndefined()
  expect(box.value).toBeNull()
})

test('keep awake trusts only the state from the server, and treats a server that cannot do it as not having it', async () => {
  const c = { origin: 'https://mac.tail1.ts.net', token: 'tok', deviceName: 'phone' }
  const asked: { method: string | undefined; body: unknown }[] = []
  const answering = (body: unknown, status = 200) =>
    awake(
      (async (_url: string, init?: RequestInit) => {
        asked.push({ method: init?.method, body: init?.body })
        return Object.defineProperty(Response.json(body, { status }), 'url', { value: `${c.origin}/api/v1/awake` })
      }) as unknown as Fetch,
      c,
    )
  expect(await answering({ supported: true, mode: 'agents', screen: false, active: true }).get()).toEqual({
    mode: 'agents',
    screen: false,
    active: true,
  })
  expect(await answering({ supported: false }).get()).toBeUndefined()
  expect(
    await answering({ supported: true, mode: 'off', screen: true, active: false }).set({ mode: 'off', screen: true }),
  ).toEqual({ mode: 'off', screen: true, active: false })
  expect(asked.at(-1)).toEqual({ method: 'PUT', body: JSON.stringify({ mode: 'off', screen: true }) })
  await expect(answering({ ok: true }).get()).rejects.toMatchObject({ reason: 'refused' })
  await expect(
    answering({ code: 'bad_request', message: 'x' }, 400).set({ mode: 'on', screen: false }),
  ).rejects.toMatchObject({
    code: 'bad_request',
  })
})
