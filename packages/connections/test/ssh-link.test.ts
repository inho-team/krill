import { spawn, execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import type { ConnectionState } from '@pitter/protocol'
import { SshFailure, SshLink, type SshAuth, type SshOptions, type SshShell } from '../src/index.js'
import { newKey, startFakeSshd, type FakeSshd, type FakeSshdOptions } from './fake-sshd.js'

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f()
})

async function sshd(opts: FakeSshdOptions = {}): Promise<FakeSshd> {
  const s = await startFakeSshd({ password: 'pw-s3cret', ...opts })
  cleanup.push(() => s.stop())
  return s
}

function link(s: { port: number; hostKey?: FakeSshd['hostKey'] }, auth: SshAuth, options: SshOptions = {}) {
  const l = new SshLink(
    { host: '127.0.0.1', port: s.port, user: 'u', auth, ...(s.hostKey ? { trusted: s.hostKey } : {}) },
    { readyTimeoutMs: 3000, ...options },
  )
  cleanup.push(() => l.close())
  return l
}

/** Gets the reason for the failure. If it connects, the test fails. */
async function failure(l: SshLink): Promise<SshFailure> {
  const e = await l.connect().then(
    () => undefined,
    (x: unknown) => x,
  )
  expect(e).toBeInstanceOf(SshFailure)
  return e as SshFailure
}

const password: SshAuth = { kind: 'password', password: 'pw-s3cret' }

/** Collects the text the shell prints and waits until the wanted text appears. */
function reading(shell: SshShell) {
  let text = ''
  let wake = () => {}
  shell.on('data', (d) => {
    text += d
    wake()
  })
  return {
    get text() {
      return text
    },
    async until(part: string) {
      const end = Date.now() + 3000
      while (!text.includes(part)) {
        if (Date.now() > end)
          throw new Error(`The awaited text is missing: ${JSON.stringify(part)} / ${JSON.stringify(text)}`)
        await new Promise<void>((r) => {
          wake = r
          setTimeout(r, 50)
        })
      }
    },
  }
}

describe('host key', () => {
  test('connects when it equals the accepted key', async () => {
    const s = await sshd()
    const l = link(s, password)
    const states: ConnectionState[] = []
    l.on('state', (state) => states.push(state))
    await l.connect()
    expect(states).toEqual(['connecting', 'open'])
    expect(l.state).toBe('open')
  })

  test('does not connect to a new server and reports the key it saw. Does not send the password', async () => {
    const s = await sshd()
    const l = link({ port: s.port }, password)
    const e = await failure(l)
    expect(e.code).toBe('host_key')
    expect(e.hostKey).toEqual({ seen: s.hostKey })
    expect(l.state).toBe('failed')
    expect(s.events.filter((x) => x.startsWith('auth'))).toEqual([])
  })

  test('does not connect when the key changed, and reports the old and new keys', async () => {
    const old = await startFakeSshd({ password: 'pw-s3cret' })
    await old.stop()
    const s = await sshd({ port: old.port })
    expect(s.hostKey.fingerprint).not.toBe(old.hostKey.fingerprint)
    const e = await failure(link({ port: s.port, hostKey: old.hostKey }, password))
    expect(e.code).toBe('host_key')
    expect(e.hostKey).toEqual({ seen: s.hostKey, previous: old.hostKey })
    expect(s.events.filter((x) => x.startsWith('auth'))).toEqual([])
  })

  test('the fingerprint is in SHA256 form and comes with the algorithm name', async () => {
    const s = await sshd()
    expect(s.hostKey.algorithm).toBe('ssh-ed25519')
    expect(s.hostKey.fingerprint).toMatch(/^SHA256:[A-Za-z0-9+/]{43}$/)
  })
})

describe('authentication', () => {
  test('a wrong password fails with auth and the error text does not contain the password', async () => {
    const s = await sshd()
    const e = await failure(link(s, { kind: 'password', password: 'wr0ng-pw' }))
    expect(e.code).toBe('auth')
    expect(`${e.message} ${String(e.cause)} ${JSON.stringify(e)}`).not.toContain('wr0ng-pw')
  })

  test('also connects to a server that takes the password only through prompts', async () => {
    const s = await sshd({ methods: ['keyboard-interactive'] })
    await link(s, password).connect()
    expect(s.events).toContain('auth keyboard-interactive')
  })

  test('connects with a private key', async () => {
    const key = newKey()
    const s = await sshd({ keys: [key] })
    await link(s, { kind: 'key', privateKey: key.private }).connect()
  })

  test('connects with a private key that has a passphrase', async () => {
    const key = newKey('key-pass')
    const s = await sshd({ keys: [key] })
    await link(s, { kind: 'key', privateKey: key.private, passphrase: 'key-pass' }).connect()
  })

  test('fails with key when the passphrase of the private key is wrong or the format is invalid', async () => {
    const key = newKey('key-pass')
    const s = await sshd({ keys: [key] })
    for (const auth of [
      { kind: 'key', privateKey: key.private, passphrase: 'nope' },
      { kind: 'key', privateKey: key.private },
      { kind: 'key', privateKey: 'not a key' },
    ] satisfies SshAuth[]) {
      const l = link(s, auth)
      expect((await failure(l)).code).toBe('key')
      expect(l.state).toBe('failed')
    }
  })

  test('a key unknown to the server fails with auth', async () => {
    const s = await sshd({ keys: [newKey()] })
    expect((await failure(link(s, { kind: 'key', privateKey: newKey().private }))).code).toBe('auth')
  })

  test('connects by answering prompts', async () => {
    const s = await sshd({ code: '123456', methods: ['keyboard-interactive'] })
    const asked: unknown[] = []
    const l = link(s, { kind: 'keyboard' }, { answer: async (prompts) => (asked.push(prompts), ['123456']) })
    await l.connect()
    expect(asked).toEqual([[{ prompt: 'Password: ', echo: false }]])
  })

  test('fails with auth when nothing can answer the prompts', async () => {
    const s = await sshd({ code: '123456', methods: ['keyboard-interactive'] })
    expect((await failure(link(s, { kind: 'keyboard' }))).code).toBe('auth')
  })

  test.skipIf(process.platform === 'win32')('connects with a key from ssh-agent', async () => {
    const key = newKey()
    const s = await sshd({ keys: [key] })
    const dir = mkdtempSync(join(tmpdir(), 'pitter-ssh-agent-'))
    const socket = join(dir, 'agent.sock')
    writeFileSync(join(dir, 'id'), key.private, { mode: 0o600 })
    const agent = spawn('ssh-agent', ['-D', '-a', socket], { stdio: 'ignore' })
    cleanup.push(() => {
      agent.kill('SIGTERM')
      rmSync(dir, { recursive: true, force: true })
    })
    for (let i = 0; i < 40; i++) {
      try {
        execFileSync('ssh-add', [join(dir, 'id')], { env: { ...process.env, SSH_AUTH_SOCK: socket }, stdio: 'ignore' })
        break
      } catch {
        await new Promise((r) => setTimeout(r, 50))
      }
    }
    await link(s, { kind: 'agent', socket }).connect()
  })
})

describe('reasons for not connecting', () => {
  test('an unknown name is dns', async () => {
    const l = new SshLink(
      { host: 'no-such-host.invalid', port: 22, user: 'u', auth: password },
      { readyTimeoutMs: 5000 },
    )
    expect((await failure(l)).code).toBe('dns')
  })

  test('a closed port is refused', async () => {
    const s = await startFakeSshd()
    await s.stop()
    expect((await failure(link(s, password))).code).toBe('refused')
  })

  test('a silent server is timeout', async () => {
    const silent = net.createServer(() => {})
    await new Promise<void>((r) => silent.listen(0, '127.0.0.1', r))
    cleanup.push(() => silent.close())
    const port = (silent.address() as AddressInfo).port
    const l = new SshLink({ host: '127.0.0.1', port, user: 'u', auth: password }, { readyTimeoutMs: 300 })
    cleanup.push(() => l.close())
    expect((await failure(l)).code).toBe('timeout')
  })

  test('disconnecting while connecting ends with lost', async () => {
    const silent = net.createServer(() => {})
    await new Promise<void>((r) => silent.listen(0, '127.0.0.1', r))
    cleanup.push(() => silent.close())
    const l = new SshLink({
      host: '127.0.0.1',
      port: (silent.address() as AddressInfo).port,
      user: 'u',
      auth: password,
    })
    const pending = failure(l)
    await new Promise((r) => setTimeout(r, 100))
    l.close()
    expect((await pending).code).toBe('lost')
    expect(l.state).toBe('closed')
  })

  test('connecting again while connected is an error', async () => {
    const s = await sshd()
    const l = link(s, password)
    await l.connect()
    expect(() => l.connect()).toThrow('Already')
  })
})

describe('shell', () => {
  test('opens with a size and TERM, and exchanges text', async () => {
    const s = await sshd()
    const l = link(s, password)
    await l.connect()
    const shell = await l.openShell({ cols: 100, rows: 30 })
    const out = reading(shell)
    await out.until('ready 100x30')
    shell.write('ls\r')
    await out.until('echo:ls\r')
    expect(s.events).toContain('pty 100x30 xterm-256color')
  })

  test('the server learns about a size change', async () => {
    const s = await sshd()
    const l = link(s, password)
    await l.connect()
    const shell = await l.openShell({ cols: 80, rows: 24 })
    const out = reading(shell)
    shell.resize(120, 40)
    await out.until('size 120x40')
  })

  test('two shells run separately on one connection', async () => {
    const s = await sshd()
    const l = link(s, password)
    await l.connect()
    const [a, b] = [await l.openShell({ cols: 80, rows: 24 }), await l.openShell({ cols: 90, rows: 20 })]
    const [ra, rb] = [reading(a), reading(b)]
    a.write('first\r')
    b.write('second\r')
    await ra.until('echo:first')
    await rb.until('echo:second')
    expect(ra.text).toContain('ready 80x24')
    expect(rb.text).toContain('ready 90x20')
    expect(ra.text).not.toContain('second')
  })

  test('when a shell ends, reports the exit value and keeps the connection', async () => {
    const s = await sshd()
    const l = link(s, password)
    await l.connect()
    const shell = await l.openShell({ cols: 80, rows: 24 })
    const exit = new Promise((r) => shell.on('exit', r))
    shell.write('exit 3\r')
    expect(await exit).toEqual({ code: 3 })
    expect(shell.closed).toBe(true)
    expect(l.state).toBe('open')
    shell.write('ignored')
  })

  test('does not break Korean split into chunks', async () => {
    const s = await sshd()
    const l = link(s, password)
    await l.connect()
    const out = reading(await l.openShell({ cols: 80, rows: 24 }))
    await out.until('ready')
    const bytes = Buffer.from('가나다')
    s.say(bytes.subarray(0, 4))
    await new Promise((r) => setTimeout(r, 50))
    s.say(Buffer.concat([bytes.subarray(4), Buffer.from('!')]))
    await out.until('!')
    expect(out.text).toContain('가나다!')
    expect(out.text).not.toContain('\ufffd')
  })

  test('cannot open a shell on a connection that is not open', async () => {
    const s = await sshd()
    await expect(link(s, password).openShell({ cols: 80, rows: 24 })).rejects.toMatchObject({ code: 'lost' })
  })
})

describe('disconnect', () => {
  test('when the server disconnects, closes with lost and the shells end too. Does not reconnect', async () => {
    const s = await sshd()
    const l = link(s, password)
    await l.connect()
    const shell = await l.openShell({ cols: 80, rows: 24 })
    const exit = new Promise((r) => shell.on('exit', r))
    const closed = new Promise<SshFailure | undefined>((r) => l.on('state', (state, f) => state === 'closed' && r(f)))
    s.drop()
    expect((await closed)?.code).toBe('lost')
    await exit
    await new Promise((r) => setTimeout(r, 200))
    expect(l.state).toBe('closed')
    expect(s.events.filter((x) => x === 'auth password')).toHaveLength(1)
  })

  test('detects an unresponsive server with keepalive', async () => {
    const s = await sshd()
    let stall = false
    const proxy = net.createServer((near) => {
      const far = net.connect(s.port, '127.0.0.1')
      near.on('data', (d) => stall || far.write(d))
      far.on('data', (d) => stall || near.write(d))
      near.on('error', () => {})
      far.on('error', () => {})
      near.on('close', () => far.destroy())
    })
    await new Promise<void>((r) => proxy.listen(0, '127.0.0.1', r))
    cleanup.push(() => proxy.close())
    const l = link({ port: (proxy.address() as AddressInfo).port, hostKey: s.hostKey }, password, {
      keepaliveMs: 100,
      keepaliveMisses: 2,
    })
    await l.connect()
    const closed = new Promise<SshFailure | undefined>((r) => l.on('state', (state, f) => state === 'closed' && r(f)))
    stall = true
    expect((await closed)?.code).toBe('lost')
  })

  test('closes without a reason when we disconnect', async () => {
    const s = await sshd()
    const l = link(s, password)
    await l.connect()
    const closed = new Promise<SshFailure | undefined>((r) => l.on('state', (state, f) => state === 'closed' && r(f)))
    l.close()
    expect(await closed).toBeUndefined()
  })
})
