import { createServer, type AddressInfo } from 'node:net'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CliBundle, CliDevice, CliInstall, RemoteStatus } from '@pitter/protocol'
import { expect, test, vi } from 'vitest'
import { startPitterServer, type TailscaleExec } from '../src/index.js'
import type { OrcaDeps } from '../src/orca/orca-deps.js'
import { cleanup, fakeDeps } from './cli-fixture.js'
import { TOKEN } from './helpers.js'

const URL47844 = 'https://mac.tail1.ts.net:47844'
const on = (port: string) => ['serve', '--bg', '--https=47844', `http://127.0.0.1:${port}`]
const OFF = ['serve', '--https=47844', 'off']

function bundle() {
  const dir = mkdtempSync(join(tmpdir(), 'krill 묶음-'))
  mkdirSync(join(dir, 'skills'))
  for (const s of ['pitter-tickets', 'pitter-browser', 'pitter-capture', 'pitter-design'])
    mkdirSync(join(dir, 'stubs', s), { recursive: true })
  for (const [f, s] of Object.entries({
    'pitter.mjs': '// 명령',
    'pitter.mjs.map': '{}',
    krill: '#!/bin/sh',
    'skills/pitter-tickets.md': '# 본문',
    'skills/pitter-browser.md': '# 브라우저',
    'skills/pitter-capture.md': '# Capture',
    'skills/pitter-design.md': '# UI 검사',
    'stubs/pitter-tickets/SKILL.md': '안내',
    'stubs/pitter-browser/SKILL.md': '안내',
    'stubs/pitter-capture/SKILL.md': 'stub',
    'stubs/pitter-design/SKILL.md': '안내',
    'install.sh': "url='__PITTER_URL__'",
    'install.ps1': "$url = '__PITTER_URL__'",
  }))
    writeFileSync(join(dir, f), s)
  return dir
}

async function start(
  o: {
    dataDir?: string
    tailscale?: TailscaleExec | null
    orca?: Partial<OrcaDeps>
    cliBundle?: string | null
    cliRetryMs?: number
    cliPort?: number
  } = {},
) {
  const dataDir = o.dataDir ?? mkdtempSync(join(tmpdir(), 'krill-cli-remote-'))
  const runs: string[][] = []
  const logs: string[] = []
  const server = await startPitterServer({
    dataDir,
    sessionToken: TOKEN,
    port: 0,
    externalPort: 0,
    cliPort: o.cliPort ?? 0,
    ...(o.cliRetryMs === undefined ? {} : { cliRetryMs: o.cliRetryMs }),
    ...(o.cliBundle === null ? {} : { cliBundle: o.cliBundle ?? bundle() }),
    orca: { ...fakeDeps([{ name: 'mac', local: true }, { name: 'mini' }]), ...o.orca },
    log: (l) => logs.push(l),
    tailscale:
      o.tailscale === undefined
        ? async (args) => {
            runs.push(args)
            return args[0] === 'status' ? JSON.stringify({ Self: { DNSName: 'mac.tail1.ts.net.' } }) : ''
          }
        : o.tailscale,
  })
  let closed = false
  const stop = async () => {
    if (!closed) await server.close()
    closed = true
  }
  cleanup.push(stop)
  const ask = async (base: string, token: string | undefined, method: string, path: string, body?: unknown) => {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    const text = await r.text()
    const json = text.startsWith('{') ? (JSON.parse(text) as Record<string, unknown>) : {}
    return { status: r.status, text, json, version: r.headers.get('x-pitter-cli') }
  }
  const ui = (method: string, path: string, body?: unknown) => ask(server.url, TOKEN, method, path, body)
  const serves = () => runs.filter((r) => r[0] === 'serve')
  const base = () =>
    `http://127.0.0.1:${serves()
      .findLast((r) => r[1] === '--bg')![3]!
      .split(':')
      .at(-1)}`
  const add = async (name: string, code: string) =>
    (await ui('POST', '/api/v1/hosts', { name, pairingCode: code })).json.id as string
  const install = async (id: string) => (await ui('POST', `/api/v1/hosts/${id}/cli`)).json as unknown as CliInstall
  const claim = async (id: string) => {
    const { code } = await install(id)
    return (await ask(base(), undefined, 'POST', '/claim', { code })).json as { token: string; hostId: string }
  }
  const devices = async () => (await ui('GET', '/api/v1/cli-devices')).json.devices as CliDevice[]
  return { dataDir, server, stop, runs, logs, ask, ui, serves, base, add, install, claim, devices }
}

test('코드를 만들면 열고, 등록도 코드도 없으면 닫는다', async () => {
  const t = await start()
  const mini = await t.add('mini', '1')
  expect(t.serves()).toEqual([])
  const made = await t.install(mini)
  expect(t.serves()).toEqual([on(t.base().split(':').at(-1)!)])
  expect(made).toMatchObject({
    mac: `curl -fsS ${URL47844}/install.sh | sh -s -- ${made.code}`,
    windows: `& ([scriptblock]::Create((irm ${URL47844}/install.ps1))) ${made.code}`,
  })
  const base = t.base()
  const claimed = await t.ask(base, undefined, 'POST', '/claim', { code: made.code })
  expect(claimed.json).toEqual({ token: expect.any(String), hostId: mini })
  expect(await t.devices()).toEqual([
    { hostId: mini, createdAt: expect.any(Number), lastUsedAt: null, everywhere: false },
  ])
  expect((await t.ask(base, undefined, 'POST', '/claim', { code: made.code })).status).toBe(400)
  expect(t.logs.join('\n')).not.toMatch(new RegExp(`${made.code}|${String(claimed.json.token)}`))

  expect((await t.ui('DELETE', `/api/v1/hosts/${mini}/cli`)).status).toBe(200)
  expect(t.serves().at(-1)).toEqual(OFF)
  await expect(t.ask(base, undefined, 'GET', '/bundle')).rejects.toThrow()
  expect(t.runs.flat().join(' ')).not.toContain('47843')
})

test('앱을 다시 켜면 등록이 있을 때만 연다', async () => {
  const a = await start()
  const { token } = await a.claim(await a.add('mini', '1'))
  await a.stop()
  expect(a.serves()).not.toContainEqual(OFF)
  const b = await start({ dataDir: a.dataDir })
  expect((await b.ask(b.base(), token, 'GET', '/cli/v1/hosts')).status).toBe(200)
  await b.stop()

  // 코드만 만들고 껐으면 다음에 켤 때 남은 serve 항목을 지운다.
  const c = await start()
  await c.install(await c.add('mini', '1'))
  await c.stop()
  const d = await start({ dataDir: c.dataDir })
  expect(d.serves()).toEqual([OFF])
  await d.stop()
  const e = await start({ dataDir: c.dataDir })
  expect(e.serves()).toEqual([])
})

test('토큰은 저마다의 문에서만 통한다', async () => {
  const t = await start()
  const mini = await t.add('mini', '1')
  const { token } = await t.claim(mini)
  const base = t.base()
  const local = (JSON.parse(readFileSync(join(t.dataDir, 'cli.json'), 'utf8')) as { token: string }).token
  const { port } = (await t.ui('PATCH', '/api/v1/remote', { enabled: true })).json as unknown as RemoteStatus
  const { code } = (await t.ui('POST', '/api/v1/remote/code')).json as { code: string }
  const paired = await fetch(`http://127.0.0.1:${port}/api/v1/pair`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code, name: 'iPhone' }),
  })
  const phone = /pitter_device=([^;]+)/.exec(paired.headers.get('set-cookie') ?? '')![1]!
  for (const bad of [undefined, local, TOKEN, phone])
    expect((await t.ask(base, bad, 'GET', '/cli/v1/hosts')).status).toBe(401)
  // 폰 코드로는 명령을 등록하지 못하고, 그 반대도 안 된다.
  const phoneCode = (await t.ui('POST', '/api/v1/remote/code')).json.code
  expect((await t.ask(base, undefined, 'POST', '/claim', { code: phoneCode })).status).toBe(400)
  const ours = (await t.install(mini)).code
  const ext = `http://127.0.0.1:${port}`
  expect((await t.ask(ext, undefined, 'POST', '/api/v1/pair', { code: ours, name: 'x' })).status).toBe(400)

  for (const path of ['/', '/api/v1/hosts', '/api/v1/cli-devices', '/x'])
    expect((await t.ask(base, token, 'GET', path)).status, path).toBe(404)
  expect((await t.ask(t.server.url, token, 'GET', '/cli/v1/hosts')).status).toBe(401)
  expect((await t.ask(t.server.url, token, 'GET', '/api/v1/hosts')).status).toBe(401)
  for (const bad of [token, undefined])
    expect((await t.ask(ext, bad, 'POST', `/api/v1/hosts/${mini}/cli`)).status).toBe(401)
  const cookie = { cookie: `pitter_device=${phone}` }
  // 폰은 추가 잠금을 풀어야 명령을 관리한다.
  for (const method of ['POST', 'PATCH', 'DELETE'])
    expect((await fetch(`${ext}/api/v1/hosts/${mini}/cli`, { method, headers: cookie })).status).toBe(403)
})

test('설치 파일에는 주소만 들어가고, 묶음에는 명령과 스킬만 있다', async () => {
  const t = await start()
  const { code } = await t.install(await t.add('mini', '1'))
  const base = t.base()
  for (const [path, text] of [
    ['/install.sh', `url='${URL47844}'`],
    ['/install.ps1', `$url = '${URL47844}'`],
    ['/pitter.mjs', '// 명령'],
  ]) {
    const r = await fetch(`${base}${path}`, { headers: { 'x-forwarded-host': 'evil.example' } })
    expect(r.headers.get('content-type')).toContain('charset=utf-8')
    const got = await r.text()
    expect(got).toBe(text)
    expect(got).not.toContain(code)
  }
  const r = await t.ask(base, undefined, 'GET', '/bundle')
  const b = r.json as unknown as CliBundle
  expect(b.version).toMatch(/^[0-9a-f]{16}$/)
  expect(r.version).toBe(b.version)
  // 이름을 바꾸기 전에 설치한 명령은 이 이름과 이 머리글만 안다.
  expect((await fetch(`${base}/bundle`)).headers.get('x-krill-cli')).toBe(b.version)
  expect(b.files).toEqual({
    'krill.mjs': '// 명령',
    'skills/pitter-tickets.md': '# 본문',
    'stubs/pitter-tickets/SKILL.md': '안내',
  })
})

test('스위치는 바로 듣고, 해제하면 기다리던 요청도 끊긴다', async () => {
  let asked = () => {}
  const waiting = new Promise<void>((r) => (asked = r))
  const t = await start({ orca: { waitForAgent: () => (asked(), new Promise(() => {})) } })
  // 다른 기기의 등록이 남아 있어 문은 닫히지 않는다.
  const other = await t.claim(await t.add('other', '0'))
  const mini = await t.add('mini', '1')
  const { token } = await t.claim(mini)
  const base = t.base()
  const body = { requestId: crypto.randomUUID(), retry: false, worktreeId: 'r1::/p/krill', host: 'other' }
  expect((await t.ask(base, token, 'POST', '/cli/v1/terminals', body)).status).toBe(403)
  expect((await t.ui('PATCH', `/api/v1/hosts/${mini}/cli`, { everywhere: true })).status).toBe(200)
  expect((await t.ask(base, token, 'POST', '/cli/v1/terminals', body)).status).toBe(200)
  expect((await t.ui('PATCH', `/api/v1/hosts/${mini}/cli`, { everywhere: 1 })).status).toBe(400)

  const wait = t.ask(base, token, 'GET', `/cli/v1/requests/${body.requestId}/wait?timeoutMs=50000&host=mini`)
  await Promise.all([waiting.then(() => t.ui('DELETE', `/api/v1/hosts/${mini}/cli`)), expect(wait).rejects.toThrow()])
  expect(await t.devices()).toMatchObject([{ hostId: other.hostId }])
  expect((await t.ask(base, token, 'GET', '/cli/v1/hosts')).status).toBe(401)
  expect((await t.ask(base, other.token, 'GET', '/cli/v1/hosts')).status).toBe(200)
})

test('다시 설치해도 문을 새로 열지 않고 앞 토큰만 끊는다', async () => {
  const t = await start()
  const mini = await t.add('mini', '1')
  const first = await t.claim(mini)
  const second = await t.claim(mini)
  const base = t.base()
  expect((await t.ask(base, first.token, 'GET', '/cli/v1/hosts')).status).toBe(401)
  const hosts = await t.ask(base, second.token, 'GET', '/cli/v1/hosts')
  expect(hosts.json).toMatchObject({ hosts: [{ id: mini, isLocal: true }] })
  expect(t.serves()).toHaveLength(1)
})

test('열 수 없으면 코드를 만들지 않고 이유를 준다', async () => {
  const none = await start({ tailscale: null })
  expect((await none.ui('POST', `/api/v1/hosts/${await none.add('mini', '1')}/cli`)).json).toMatchObject({
    code: 'cli_tailscale_missing',
  })
  const broken = await start({
    tailscale: async (a) => {
      if (a[0] === 'status') return JSON.stringify({ Self: { DNSName: 'mac.tail1.ts.net.' } })
      throw new Error('serve 실패')
    },
  })
  const id = await broken.add('mini', '1')
  expect((await broken.ui('POST', `/api/v1/hosts/${id}/cli`)).json).toMatchObject({ code: 'cli_tailscale_error' })
  const bare = await start({ cliBundle: null })
  expect((await bare.ui('POST', `/api/v1/hosts/${await bare.add('mini', '1')}/cli`)).json).toMatchObject({
    code: 'cli_no_bundle',
  })
  const t = await start({ orca: { localPairingCode: async () => '0' } })
  const mac = (await t.ui('POST', '/api/v1/hosts/local', { name: 'mac' })).json.id as string
  expect(mac).toEqual(expect.any(String))
  expect((await t.ui('POST', `/api/v1/hosts/${mac}/cli`)).status).toBe(400)
  expect((await t.ui('POST', '/api/v1/hosts/none/cli')).status).toBe(404)
  expect(t.serves()).toEqual([])
})

test('접속이 열린 뒤 Tailscale이 꺼지면 코드를 만들지 않고, 이름이 바뀌면 새 주소로 다시 연다', async () => {
  let name: string | undefined = 'mac.tail1.ts.net.'
  let state = 'Running'
  const serves: string[] = []
  const t = await start({
    tailscale: async (a) => {
      if (a[0] !== 'status') serves.push(a.join(' '))
      else if (name === undefined) throw new Error('꺼짐')
      return a[0] === 'status' ? JSON.stringify({ BackendState: state, Self: { DNSName: name } }) : ''
    },
  })
  const mini = await t.add('mini', '1')
  expect((await t.install(mini)).mac).toContain(URL47844)
  // 꺼져 있어도 tailscale은 기기 이름을 알려 준다.
  state = 'Stopped'
  expect((await t.ui('POST', `/api/v1/hosts/${mini}/cli`)).json).toMatchObject({ code: 'cli_tailscale_error' })
  state = 'Running'
  name = undefined
  expect((await t.ui('POST', `/api/v1/hosts/${mini}/cli`)).json).toMatchObject({ code: 'cli_tailscale_error' })
  name = 'new.tail1.ts.net.'
  expect((await t.install(mini)).mac).toContain('https://new.tail1.ts.net:47844/install.sh')
  expect(serves).toHaveLength(2)
  const port = serves[1]!.split(':').at(-1)
  expect((await t.ask(`http://127.0.0.1:${port}`, undefined, 'GET', '/install.sh')).text).toContain('new.tail1.ts.net')
})

test('포트를 다른 프로그램이 쓰면 이유를 알린다', async () => {
  const other = createServer()
  await new Promise<void>((r) => other.listen(0, '127.0.0.1', r))
  cleanup.push(() => new Promise<void>((r) => other.close(() => r())))
  const t = await start({ cliPort: (other.address() as AddressInfo).port })
  const { json } = await t.ui('POST', `/api/v1/hosts/${await t.add('mini', '1')}/cli`)
  expect(json.code).toBe('cli_port_busy')
  expect(t.serves()).toEqual([])
})

test('쓰지 않은 코드가 지나면 닫는다', async () => {
  const t = await start()
  const timers = vi.spyOn(globalThis, 'setTimeout')
  const mini = await t.add('mini', '1')
  const { expiresAt } = await t.install(mini)
  const expire = timers.mock.calls.find(([, ms]) => ms! > 290_000 && ms! < 310_000)![0] as () => void
  timers.mockRestore()
  const now = vi.spyOn(Date, 'now').mockReturnValue(expiresAt + 1000)
  expire()
  await vi.waitFor(() => expect(t.serves().at(-1)).toEqual(OFF))
  now.mockRestore()
})

test('Tailscale이 Pitter보다 늦게 켜져도 등록된 기기가 다시 붙는다', async () => {
  const a = await start()
  const { token } = await a.claim(await a.add('mini', '1'))
  await a.stop()
  let up = false
  const runs: string[][] = []
  const b = await start({
    dataDir: a.dataDir,
    cliRetryMs: 20,
    tailscale: async (args) => {
      if (!up) throw new Error('꺼짐')
      runs.push(args)
      return args[0] === 'status' ? JSON.stringify({ Self: { DNSName: 'mac.tail1.ts.net.' } }) : ''
    },
  })
  up = true
  await vi.waitFor(() => expect(runs.some((r) => r[1] === '--bg')).toBe(true))
  const base = `http://127.0.0.1:${runs
    .find((r) => r[1] === '--bg')![3]!
    .split(':')
    .at(-1)}`
  expect((await b.ask(base, token, 'GET', '/cli/v1/hosts')).status).toBe(200)
})
