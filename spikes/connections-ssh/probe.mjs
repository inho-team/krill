// Throwaway test: sees whether ssh2 does what is needed in Node and in Electron's Node.
import { createRequire } from 'node:module'
import net from 'node:net'
import { spawn, execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'

const rss0 = process.memoryUsage().rss
const require = createRequire(new URL('../../packages/connections/package.json', import.meta.url))
const ssh2 = require('ssh2')
const { Client, Server, utils } = ssh2
const rss1 = process.memoryUsage().rss
const out = { runtime: process.versions.electron ? `electron ${process.versions.electron}` : `node ${process.version}`, openssl: process.versions.openssl ?? process.versions.boringssl }
const ok = (name, v) => { out[name] = v; console.log(name, JSON.stringify(v)) }

const hostKey = utils.generateKeyPairSync('ed25519')
const userKey = utils.generateKeyPairSync('ed25519')
const lockedKey = utils.generateKeyPairSync('ed25519', { passphrase: 'secret', cipher: 'aes256-ctr' })
const rsaKey = utils.generateKeyPairSync('rsa', { bits: 2048 })
const allowed = [userKey, lockedKey, rsaKey].map((k) => utils.parseKey(k.public))
const events = []

const server = new Server({ hostKeys: [hostKey.private] }, (client) => {
  client.on('authentication', (ctx) => {
    if (ctx.method === 'password') return ctx.password === 'pw' ? ctx.accept() : ctx.reject()
    if (ctx.method === 'publickey') {
      const hit = allowed.find((k) => ctx.key.algo === k.type && ctx.key.data.equals(k.getPublicSSH()))
      if (!hit) return ctx.reject()
      if (ctx.signature && hit.verify(ctx.blob, ctx.signature, ctx.hashAlgo) !== true) return ctx.reject()
      return ctx.accept()
    }
    if (ctx.method === 'keyboard-interactive')
      return ctx.prompt([{ prompt: 'code: ', echo: false }], (answers) => (answers[0] === '123' ? ctx.accept() : ctx.reject()))
    ctx.reject(['password', 'publickey', 'keyboard-interactive'])
  })
  client.on('ready', () => {
    client.on('session', (accept) => {
      const session = accept()
      let size
      session.on('pty', (a, _r, info) => { size = `${info.cols}x${info.rows}`; events.push(`pty ${size} ${info.term}`); a?.() })
      session.on('window-change', (a, _r, info) => { events.push(`resize ${info.cols}x${info.rows}`); a?.() })
      session.on('shell', (a) => {
        const stream = a()
        stream.write(`hello ${size}\r\n`)
        stream.on('data', (d) => (String(d).includes('exit') ? (stream.exit(0), stream.end()) : stream.write(`echo:${d}`)))
      })
    })
  })
  client.on('error', () => {})
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const port = server.address().port
const expected = createHash('sha256').update(utils.parseKey(hostKey.public).getPublicSSH()).digest('base64')

function connect(extra, hook) {
  return new Promise((resolve) => {
    const c = new Client()
    let seen
    hook?.(c)
    c.on('ready', () => resolve({ c, seen }))
    c.on('error', (e) => resolve({ error: `${e.level ?? ''}:${e.message}`, seen }))
    c.connect({
      host: '127.0.0.1', port, username: 'u', readyTimeout: 5000,
      hostVerifier: (key, cb) => { seen = createHash('sha256').update(key).digest('base64'); setTimeout(() => cb(extra.reject !== true), 20) },
      ...extra,
    })
  })
}
const auth = async (name, extra, hook) => { const r = await connect(extra, hook); ok(name, r.error ?? 'ready'); r.c?.end(); return r }

const first = await auth('auth.password', { password: 'pw' })
ok('hostkey.raw-matches', first.seen === expected)
await auth('auth.password.wrong', { password: 'no' })
await auth('auth.key', { privateKey: userKey.private })
await auth('auth.key.rsa', { privateKey: rsaKey.private })
await auth('auth.key.passphrase', { privateKey: lockedKey.private, passphrase: 'secret' })
try { await auth('auth.key.passphrase.wrong', { privateKey: lockedKey.private, passphrase: 'x' }) } catch (e) { ok('auth.key.passphrase.wrong', `throws:${e.message}`) }
await auth('auth.keyboard', { tryKeyboard: true }, (c) => c.on('keyboard-interactive', (_n, _i, _l, prompts, finish) => finish(prompts.map(() => '123'))))
await auth('hostkey.rejected', { password: 'pw', reject: true })

// ssh-agent
if (process.platform !== 'win32') {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-ssh-probe-'))
  const sock = join(dir, 'agent.sock'), keyFile = join(dir, 'id')
  writeFileSync(keyFile, userKey.private, { mode: 0o600 })
  const agent = spawn('ssh-agent', ['-D', '-a', sock], { stdio: 'ignore' })
  await new Promise((r) => setTimeout(r, 400))
  try {
    execFileSync('ssh-add', [keyFile], { env: { ...process.env, SSH_AUTH_SOCK: sock }, stdio: 'ignore' })
    await auth('auth.agent', { agent: sock })
  } catch (e) { ok('auth.agent', `failed:${e.message}`) }
  agent.kill('SIGTERM'); rmSync(dir, { recursive: true, force: true })
}

// Shell, size, two channels
{
  const { c } = await connect({ password: 'pw' })
  const shell = (cols, rows) => new Promise((res, rej) => c.shell({ term: 'xterm-256color', cols, rows }, (e, s) => (e ? rej(e) : res(s))))
  const a = await shell(100, 30), b = await shell(80, 24)
  let ta = '', tb = ''
  a.on('data', (d) => (ta += d)); b.on('data', (d) => (tb += d))
  a.write('ls\r'); b.write('pwd\r'); a.setWindow(40, 120, 0, 0)
  await new Promise((r) => setTimeout(r, 300))
  ok('shell.two-channels', { a: ta, b: tb })
  const closed = new Promise((r) => a.on('close', (code) => r(code)))
  a.write('exit\r')
  ok('shell.exit-code', await closed)
  ok('server.events', events)
  ok('rss.mb', { before: +(rss0 / 1048576).toFixed(1), loaded: +(rss1 / 1048576).toFixed(1), connected: +(process.memoryUsage().rss / 1048576).toFixed(1) })
  c.end()
}

// Keepalive check: stop forwarding midway
{
  let stall = false
  const proxy = net.createServer((s) => {
    const up = net.connect(port, '127.0.0.1')
    s.on('data', (d) => stall || up.write(d)); up.on('data', (d) => stall || s.write(d))
    s.on('error', () => {}); up.on('error', () => {}); s.on('close', () => up.destroy())
  })
  await new Promise((r) => proxy.listen(0, '127.0.0.1', r))
  const c = new Client()
  const t0 = Date.now()
  const died = new Promise((r) => { c.on('error', (e) => r(`error:${e.message}`)); c.on('close', () => r('close')) })
  await new Promise((r) => c.on('ready', r).connect({ host: '127.0.0.1', port: proxy.address().port, username: 'u', password: 'pw', keepaliveInterval: 200, keepaliveCountMax: 2 }))
  stall = true
  ok('keepalive.dead-peer', { result: await Promise.race([died, new Promise((r) => setTimeout(() => r('none in 5s'), 5000))]), ms: Date.now() - t0 })
  c.destroy(); proxy.close()
}
server.close()
setTimeout(() => process.exit(0), 100)
