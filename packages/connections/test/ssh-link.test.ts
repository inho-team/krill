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

/** 실패한 이유를 받는다. 붙어 버리면 시험이 실패한다. */
async function failure(l: SshLink): Promise<SshFailure> {
  const e = await l.connect().then(
    () => undefined,
    (x: unknown) => x,
  )
  expect(e).toBeInstanceOf(SshFailure)
  return e as SshFailure
}

const password: SshAuth = { kind: 'password', password: 'pw-s3cret' }

/** 셸이 낸 글을 모으고, 바라는 글이 나올 때까지 기다린다. */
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
        if (Date.now() > end) throw new Error(`기다린 글이 없다: ${JSON.stringify(part)} / ${JSON.stringify(text)}`)
        await new Promise<void>((r) => {
          wake = r
          setTimeout(r, 50)
        })
      }
    },
  }
}

describe('호스트 키', () => {
  test('받아 둔 키와 같으면 붙는다', async () => {
    const s = await sshd()
    const l = link(s, password)
    const states: ConnectionState[] = []
    l.on('state', (state) => states.push(state))
    await l.connect()
    expect(states).toEqual(['connecting', 'open'])
    expect(l.state).toBe('open')
  })

  test('처음 보는 서버에는 붙지 않고 본 키를 알린다. 비밀번호를 보내지 않는다', async () => {
    const s = await sshd()
    const l = link({ port: s.port }, password)
    const e = await failure(l)
    expect(e.code).toBe('host_key')
    expect(e.hostKey).toEqual({ seen: s.hostKey })
    expect(l.state).toBe('failed')
    expect(s.events.filter((x) => x.startsWith('auth'))).toEqual([])
  })

  test('키가 바뀌었으면 붙지 않고 옛 키와 새 키를 알린다', async () => {
    const old = await startFakeSshd({ password: 'pw-s3cret' })
    await old.stop()
    const s = await sshd({ port: old.port })
    expect(s.hostKey.fingerprint).not.toBe(old.hostKey.fingerprint)
    const e = await failure(link({ port: s.port, hostKey: old.hostKey }, password))
    expect(e.code).toBe('host_key')
    expect(e.hostKey).toEqual({ seen: s.hostKey, previous: old.hostKey })
    expect(s.events.filter((x) => x.startsWith('auth'))).toEqual([])
  })

  test('지문은 SHA256 꼴이고 알고리즘 이름이 붙는다', async () => {
    const s = await sshd()
    expect(s.hostKey.algorithm).toBe('ssh-ed25519')
    expect(s.hostKey.fingerprint).toMatch(/^SHA256:[A-Za-z0-9+/]{43}$/)
  })
})

describe('인증', () => {
  test('틀린 비밀번호는 auth로 실패하고 오류 글에 비밀번호가 없다', async () => {
    const s = await sshd()
    const e = await failure(link(s, { kind: 'password', password: 'wr0ng-pw' }))
    expect(e.code).toBe('auth')
    expect(`${e.message} ${String(e.cause)} ${JSON.stringify(e)}`).not.toContain('wr0ng-pw')
  })

  test('비밀번호를 묻는 말로만 받는 서버에도 붙는다', async () => {
    const s = await sshd({ methods: ['keyboard-interactive'] })
    await link(s, password).connect()
    expect(s.events).toContain('auth keyboard-interactive')
  })

  test('개인 키로 붙는다', async () => {
    const key = newKey()
    const s = await sshd({ keys: [key] })
    await link(s, { kind: 'key', privateKey: key.private }).connect()
  })

  test('암호가 걸린 개인 키로 붙는다', async () => {
    const key = newKey('key-pass')
    const s = await sshd({ keys: [key] })
    await link(s, { kind: 'key', privateKey: key.private, passphrase: 'key-pass' }).connect()
  })

  test('개인 키의 암호가 틀리거나 형식이 아니면 key로 실패한다', async () => {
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

  test('서버가 모르는 키는 auth로 실패한다', async () => {
    const s = await sshd({ keys: [newKey()] })
    expect((await failure(link(s, { kind: 'key', privateKey: newKey().private }))).code).toBe('auth')
  })

  test('묻는 말에 답해 붙는다', async () => {
    const s = await sshd({ code: '123456', methods: ['keyboard-interactive'] })
    const asked: unknown[] = []
    const l = link(s, { kind: 'keyboard' }, { answer: async (prompts) => (asked.push(prompts), ['123456']) })
    await l.connect()
    expect(asked).toEqual([[{ prompt: 'Password: ', echo: false }]])
  })

  test('묻는 말에 답할 곳이 없으면 auth로 실패한다', async () => {
    const s = await sshd({ code: '123456', methods: ['keyboard-interactive'] })
    expect((await failure(link(s, { kind: 'keyboard' }))).code).toBe('auth')
  })

  test.skipIf(process.platform === 'win32')('ssh-agent의 키로 붙는다', async () => {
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

describe('붙지 못하는 이유', () => {
  test('없는 이름은 dns다', async () => {
    const l = new SshLink(
      { host: 'no-such-host.invalid', port: 22, user: 'u', auth: password },
      { readyTimeoutMs: 5000 },
    )
    expect((await failure(l)).code).toBe('dns')
  })

  test('닫힌 포트는 refused다', async () => {
    const s = await startFakeSshd()
    await s.stop()
    expect((await failure(link(s, password))).code).toBe('refused')
  })

  test('말이 없는 서버는 timeout이다', async () => {
    const silent = net.createServer(() => {})
    await new Promise<void>((r) => silent.listen(0, '127.0.0.1', r))
    cleanup.push(() => silent.close())
    const port = (silent.address() as AddressInfo).port
    const l = new SshLink({ host: '127.0.0.1', port, user: 'u', auth: password }, { readyTimeoutMs: 300 })
    cleanup.push(() => l.close())
    expect((await failure(l)).code).toBe('timeout')
  })

  test('붙는 중에 끊으면 lost로 끝난다', async () => {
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

  test('붙어 있는데 다시 붙으라고 하면 오류다', async () => {
    const s = await sshd()
    const l = link(s, password)
    await l.connect()
    expect(() => l.connect()).toThrow('이미')
  })
})

describe('셸', () => {
  test('크기와 TERM을 주고 열어 글을 주고받는다', async () => {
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

  test('크기를 바꾸면 서버가 안다', async () => {
    const s = await sshd()
    const l = link(s, password)
    await l.connect()
    const shell = await l.openShell({ cols: 80, rows: 24 })
    const out = reading(shell)
    shell.resize(120, 40)
    await out.until('size 120x40')
  })

  test('한 연결에서 셸 둘이 따로 돈다', async () => {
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

  test('셸이 끝나면 끝난 값을 알리고 연결은 남는다', async () => {
    const s = await sshd()
    const l = link(s, password)
    await l.connect()
    const shell = await l.openShell({ cols: 80, rows: 24 })
    const exit = new Promise((r) => shell.on('exit', r))
    shell.write('exit 3\r')
    expect(await exit).toEqual({ code: 3 })
    expect(shell.closed).toBe(true)
    expect(l.state).toBe('open')
    shell.write('무시된다')
  })

  test('조각난 한글을 깨뜨리지 않는다', async () => {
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

  test('열려 있지 않은 연결에서는 셸을 열지 못한다', async () => {
    const s = await sshd()
    await expect(link(s, password).openShell({ cols: 80, rows: 24 })).rejects.toMatchObject({ code: 'lost' })
  })
})

describe('끊김', () => {
  test('서버가 끊으면 lost와 함께 닫히고 셸도 끝난다. 다시 붙지 않는다', async () => {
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

  test('답이 없는 서버를 살아 있음 확인으로 알아챈다', async () => {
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

  test('우리가 끊으면 이유 없이 닫힌다', async () => {
    const s = await sshd()
    const l = link(s, password)
    await l.connect()
    const closed = new Promise<SshFailure | undefined>((r) => l.on('state', (state, f) => state === 'closed' && r(f)))
    l.close()
    expect(await closed).toBeUndefined()
  })
})
