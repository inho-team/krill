import type { ServerMessage } from '@pitter/protocol'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { awake, check, claim, RequestFailed, tree, unpair, type Fetch } from '../src/connection/api'
import { ServerLink, type Phase, type Socket } from '../src/connection/link'
import { readPairLink, readTyped } from '../src/connection/pair-link'
import { Vault } from '../src/connection/vault'

test('데스크톱 QR에서 주소와 코드를 읽는다', () => {
  expect(readPairLink('https://mac.tail1.ts.net:47843/pair?code=ABCD2345')).toEqual({
    origin: 'https://mac.tail1.ts.net:47843',
    code: 'ABCD2345',
  })
})

test.each([
  ['https://mac.tail1.ts.net/other?code=ABCD2345', 'not_pair_link'],
  ['그냥 글', 'not_pair_link'],
  ['javascript:alert(1)', 'not_pair_link'],
  ['https://user:pass@mac.tail1.ts.net/pair?code=ABCD2345', 'not_pair_link'],
  ['http://mac.tail1.ts.net/pair?code=ABCD2345', 'needs_https'],
  ['https://mac.tail1.ts.net/pair?code=ABC', 'bad_code'],
  ['https://mac.tail1.ts.net/pair?code=ABCD0OI1', 'bad_code'],
  ['https://mac.tail1.ts.net/pair', 'bad_code'],
])('맞지 않는 QR %s는 %s', (text, problem) => {
  expect(readPairLink(text)).toBe(problem)
})

test('손으로 적은 주소는 https를 빼도 되고 코드는 소문자와 빈칸을 고친다', () => {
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

const who = { kind: 'device', deviceName: '폰', appApi: 1 }
const cred = { origin: 'https://mac', token: 'secret', deviceName: '폰' }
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

test('등록은 토큰을 본문에서 받고 쿠키를 쓰지 않는다', async () => {
  const { f, calls } = answers(200, { ...who, token: 'secret' })
  expect(await claim(f, { origin: 'https://mac', code: 'ABCD2345' }, '폰')).toEqual(cred)
  expect(calls[0]!.init.credentials).toBe('omit')
  expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ code: 'ABCD2345', name: '폰', client: 'app' })
})

test('토큰은 헤더로만 보내고 주소에 넣지 않는다', async () => {
  const { f, calls } = answers(200, [])
  await tree(f, cred, 'a/b')
  expect(calls[0]!.url).toBe('https://mac/api/v1/hosts/a%2Fb/tree')
  expect(calls[0]!.init.headers).toMatchObject({ authorization: 'Bearer secret' })
})

test('실패한 이유를 나눈다. Pitter가 준 401만 등록 해제로 본다', async () => {
  const at = (status: number, body: unknown, url?: string) => reason(check(answers(status, body, url).f, cred))
  expect(await at(200, who)).toBe('ok')
  expect(await at(401, { code: 'unauthorized', message: '' })).toBe('revoked')
  expect(await at(401, '<html>proxy</html>')).toBe('unreachable')
  expect(await at(401, { error: 'login' })).toBe('unreachable')
  expect(await at(502, 'bad gateway')).toBe('unreachable')
  expect(await at(200, '<html>다른 서버</html>')).toBe('unreachable')
  expect(await at(403, { code: 'forbidden', message: '' })).toBe('cloudflare')
  expect(await at(200, '<html/>', 'https://team.cloudflareaccess.com/cdn-cgi/access/login')).toBe('cloudflare')
  expect(await at(200, { ...who, appApi: undefined })).toBe('outdated_server')
  expect(await at(200, { ...who, appApi: 2 })).toBe('outdated_app')
  const down = (async () => {
    throw new TypeError('Network request failed')
  }) as unknown as Fetch
  expect(await reason(unpair(down, cred))).toBe('unreachable')
})

test('토큰을 주지 않는 옛 서버는 업데이트하라고 알린다', async () => {
  const { f } = answers(200, { kind: 'device', deviceName: '폰' })
  expect(await reason(claim(f, { origin: 'https://mac', code: 'ABCD2345' }, '폰'))).toBe('outdated_server')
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

test('연결하고 메시지를 받는다', async () => {
  const { link, sockets, log } = setup()
  link.start()
  await settle()
  sockets[0]!.onopen!()
  sockets[0]!.onmessage!({ data: JSON.stringify({ v: 1, type: 'hosts.changed', hosts: [] }) })
  expect(log).toEqual(['connecting', 'opened', 'connected', 'hosts.changed'])
})

test('끊기면 간격을 늘려 다시 붙고 최대 5초를 넘지 않는다', async () => {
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

test('저절로 다시 붙는 동안에는 끊긴 상태를 그대로 보인다', async () => {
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

test('4401과 401은 해제로 알리고 다시 붙지 않는다', async () => {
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

test('멈춘 뒤에 끝난 확인은 연결을 열지 않는다', async () => {
  const { link, sockets, state } = setup()
  let done!: () => void
  state.check = () => new Promise<void>((r) => (done = r))
  link.start()
  link.stop()
  done()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(sockets).toHaveLength(0)
})

test('닫힘 없이 끊긴 망을 확인 요청으로 알아챈다', async () => {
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

test('뒤로 갔다 오면 옛 소켓을 닫고 새로 붙는다', async () => {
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

test('등록 정보를 저장하고 다시 읽는다', async () => {
  const { v } = vault(null, true)
  await v.save(cred)
  expect(await v.load()).toEqual(cred)
  await v.clear()
  expect(await v.load()).toBeUndefined()
})

test('앱을 다시 설치하면 Keychain에 남은 토큰을 지운다', async () => {
  const { v, box } = vault(JSON.stringify(cred), false)
  expect(await v.load()).toBeUndefined()
  expect(box).toEqual({ value: null, installed: true })
})

test('읽을 수 없는 값은 지운다', async () => {
  const { v, box } = vault('{"origin":1}', true)
  expect(await v.load()).toBeUndefined()
  expect(box.value).toBeNull()
})

test('잠자기 막기는 서버가 준 상태만 믿고, 못 하는 서버는 없는 것으로 본다', async () => {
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
