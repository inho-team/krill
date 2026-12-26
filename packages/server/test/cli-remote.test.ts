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
  const dir = mkdtempSync(join(tmpdir(), 'krill bundle-'))
  mkdirSync(join(dir, 'skills'))
  for (const s of ['pitter-tickets', 'pitter-browser', 'pitter-capture', 'pitter-design'])
    mkdirSync(join(dir, 'stubs', s), { recursive: true })
  for (const [f, s] of Object.entries({
    'pitter.mjs': '// command',
    'pitter.mjs.map': '{}',
    krill: '#!/bin/sh',
    'skills/pitter-tickets.md': '# Body',
    'skills/pitter-browser.md': '# Browser',
    'skills/pitter-capture.md': '# Capture',
    'skills/pitter-design.md': '# UI check',
    'stubs/pitter-tickets/SKILL.md': 'Guide',
    'stubs/pitter-browser/SKILL.md': 'Guide',
    'stubs/pitter-capture/SKILL.md': 'stub',
    'stubs/pitter-design/SKILL.md': 'Guide',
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

test('opens when a code is made, and closes when there is neither a registration nor a code', async () => {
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

test('after an app restart, opens only when there is a registration', async () => {
  const a = await start()
  const { token } = await a.claim(await a.add('mini', '1'))
  await a.stop()
  expect(a.serves()).not.toContainEqual(OFF)
  const b = await start({ dataDir: a.dataDir })
  expect((await b.ask(b.base(), token, 'GET', '/cli/v1/hosts')).status).toBe(200)
  await b.stop()

  // If it was quit after only making a code, the leftover serve entry is removed at the next start.
  const c = await start()
  await c.install(await c.add('mini', '1'))
  await c.stop()
  const d = await start({ dataDir: c.dataDir })
  expect(d.serves()).toEqual([OFF])
  await d.stop()
  const e = await start({ dataDir: c.dataDir })
  expect(e.serves()).toEqual([])
})

test('each token works only at its own door', async () => {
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
  // A phone code cannot register commands, and the reverse does not work either.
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
  // A phone has to open the extra lock to manage commands.
  for (const method of ['POST', 'PATCH', 'DELETE'])
    expect((await fetch(`${ext}/api/v1/hosts/${mini}/cli`, { method, headers: cookie })).status).toBe(403)
})

test('the install file holds only the address, and the bundle only the command and the skills', async () => {
  const t = await start()
  const { code } = await t.install(await t.add('mini', '1'))
  const base = t.base()
  for (const [path, text] of [
    ['/install.sh', `url='${URL47844}'`],
    ['/install.ps1', `$url = '${URL47844}'`],
    ['/pitter.mjs', '// command'],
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
  // A command installed before the rename knows only this name and this header.
  expect((await fetch(`${base}/bundle`)).headers.get('x-krill-cli')).toBe(b.version)
  expect(b.files).toEqual({
    'krill.mjs': '// command',
    'skills/pitter-tickets.md': '# Body',
    'stubs/pitter-tickets/SKILL.md': 'Guide',
  })
})

test('the switch acts at once, and revoking also cuts waiting requests', async () => {
  let asked = () => {}
  const waiting = new Promise<void>((r) => (asked = r))
  const t = await start({ orca: { waitForAgent: () => (asked(), new Promise(() => {})) } })
  // The registration of another device remains, so the door does not close.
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

test('installing again does not reopen the door and only cuts the previous token', async () => {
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

test('gives the reason instead of a code when it cannot be opened', async () => {
  const none = await start({ tailscale: null })
  expect((await none.ui('POST', `/api/v1/hosts/${await none.add('mini', '1')}/cli`)).json).toMatchObject({
    code: 'cli_tailscale_missing',
  })
  const broken = await start({
    tailscale: async (a) => {
      if (a[0] === 'status') return JSON.stringify({ Self: { DNSName: 'mac.tail1.ts.net.' } })
      throw new Error('serve failed')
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

test('makes no code when Tailscale goes off after access opened, and reopens at the new address when the name changes', async () => {
  let name: string | undefined = 'mac.tail1.ts.net.'
  let state = 'Running'
  const serves: string[] = []
  const t = await start({
    tailscale: async (a) => {
      if (a[0] !== 'status') serves.push(a.join(' '))
      else if (name === undefined) throw new Error('off')
      return a[0] === 'status' ? JSON.stringify({ BackendState: state, Self: { DNSName: name } }) : ''
    },
  })
  const mini = await t.add('mini', '1')
  expect((await t.install(mini)).mac).toContain(URL47844)
  // Even when off, tailscale tells the device name.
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

test('gives the reason when another program uses the port', async () => {
  const other = createServer()
  await new Promise<void>((r) => other.listen(0, '127.0.0.1', r))
  cleanup.push(() => new Promise<void>((r) => other.close(() => r())))
  const t = await start({ cliPort: (other.address() as AddressInfo).port })
  const { json } = await t.ui('POST', `/api/v1/hosts/${await t.add('mini', '1')}/cli`)
  expect(json.code).toBe('cli_port_busy')
  expect(t.serves()).toEqual([])
})

test('closes when an unused code expires', async () => {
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

test('registered devices attach again even when Tailscale starts later than Pitter', async () => {
  const a = await start()
  const { token } = await a.claim(await a.add('mini', '1'))
  await a.stop()
  let up = false
  const runs: string[][] = []
  const b = await start({
    dataDir: a.dataDir,
    cliRetryMs: 20,
    tailscale: async (args) => {
      if (!up) throw new Error('off')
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
