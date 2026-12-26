import { spawn } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { createCloudflared, type Cloudflared } from '../src/remote/cloudflared.js'

// A fake cloudflared: records its arguments and TUNNEL_TOKEN and opens /ready at the --metrics address.
// FAKE_READY=0 gives 503, and with FAKE_EXIT_MS it ends by itself after that time.
const FAKE = `#!/usr/bin/env node
const http = require('node:http')
const fs = require('node:fs')
const args = process.argv.slice(2)
// Attaches the signal handler first (attached late, an earlier SIGTERM would kill it with nothing recorded).
process.on('SIGTERM', () => { fs.appendFileSync(process.env.FAKE_OUT, JSON.stringify({ term: process.pid }) + '\\n'); process.exit(0) })
fs.appendFileSync(process.env.FAKE_OUT, JSON.stringify({ pid: process.pid, args, token: process.env.TUNNEL_TOKEN }) + '\\n')
const [host, port] = args[args.indexOf('--metrics') + 1].split(':')
http.createServer((q, r) => { r.statusCode = q.url === '/ready' && process.env.FAKE_READY !== '0' ? 200 : 503; r.end() }).listen(Number(port), host)
if (process.env.FAKE_SAY) process.stderr.write(process.env.FAKE_SAY + '\\n')
if (process.env.FAKE_EXIT_MS) setTimeout(() => process.exit(3), Number(process.env.FAKE_EXIT_MS))
`

let cf: Cloudflared | undefined
afterEach(async () => {
  await cf?.stop()
  cf = undefined
})

function setup(env: Record<string, string> = {}, dir = mkdtempSync(join(tmpdir(), 'krill-cfd-'))) {
  const bin = join(dir, 'cloudflared')
  writeFileSync(bin, FAKE)
  chmodSync(bin, 0o755)
  const out = join(dir, 'out.jsonl')
  const logs: string[] = []
  cf = createCloudflared({
    bin,
    log: (l) => logs.push(l),
    env: { ...process.env, FAKE_OUT: out, ...env },
    pollMs: 50,
    backoffMs: [100, 200],
    pidFile: join(dir, 'cloudflared.pid'),
  })
  const lines = () =>
    existsSync(out)
      ? readFileSync(out, 'utf8')
          // The last line, which the other side is still writing, is not read yet.
          .split('\n')
          .slice(0, -1)
          .map((l) => JSON.parse(l) as { pid?: number; args?: string[]; token?: string; term?: number })
      : []
  return { cf, lines, logs, dir, bin, out }
}

async function until(f: () => boolean, ms = 5000) {
  const end = Date.now() + ms
  while (!f()) {
    if (Date.now() > end) throw new Error('timed out')
    await new Promise((r) => setTimeout(r, 20))
  }
}

test('passes the token only as an environment variable, and is ok when /ready gives 200', async () => {
  const t = setup()
  t.cf.start('SECRET-TOKEN')
  expect(t.cf.status().state).toBe('starting')
  await until(() => t.cf.status().state === 'ok')
  const [run] = t.lines()
  expect(run!.token).toBe('SECRET-TOKEN')
  expect(run!.args).toEqual([
    'tunnel',
    '--no-autoupdate',
    '--metrics',
    expect.stringMatching(/^127\.0\.0\.1:\d+$/),
    'run',
  ])
  expect(JSON.stringify(run!.args)).not.toContain('SECRET')
  expect(t.logs.join('\n')).not.toContain('SECRET')
})

test('stays at starting when /ready does not give 200', async () => {
  const t = setup({ FAKE_READY: '0' })
  t.cf.start('tok')
  await until(() => t.lines().length === 1)
  await new Promise((r) => setTimeout(r, 300))
  expect(t.cf.status().state).toBe('starting')
})

test('reports an error and starts again when it ends by itself', async () => {
  const t = setup({ FAKE_EXIT_MS: '150' })
  t.cf.start('tok')
  await until(() => t.lines().filter((l) => l.pid).length >= 2)
  expect(t.logs.some((l) => l.includes('cloudflared'))).toBe(true)
})

test('stop ends the process and turns it off; starting again uses the new token', async () => {
  const t = setup()
  t.cf.start('one')
  await until(() => t.cf.status().state === 'ok')
  t.cf.start('two')
  await until(() => t.lines().filter((l) => l.pid).length === 2)
  const runs = t.lines().filter((l) => l.pid)
  expect(t.lines().some((l) => l.term === runs[0]!.pid)).toBe(true)
  expect(runs[1]!.token).toBe('two')
  await t.cf.stop()
  expect(t.cf.status().state).toBe('off')
  expect(t.lines()).toContainEqual({ term: runs[1]!.pid })
})

test('missing when there is no executable', () => {
  const c = createCloudflared({ bin: null, log: () => {} })
  c.start('tok')
  expect(c.status().state).toBe('missing')
})

test('shows the last stderr line before it ended as the error', async () => {
  const t = setup({ FAKE_EXIT_MS: '50', FAKE_SAY: 'Provided Tunnel token is not valid.' })
  t.cf.start('bad')
  await until(() => t.cf.status().state === 'error')
  expect(t.cf.status().error).toBe('Provided Tunnel token is not valid.')
})

test('first ends a cloudflared left by an earlier run (pid file)', async () => {
  const t = setup()
  // Imitates an orphan left because Pitter died without cleaning up.
  const orphan = spawn(t.bin, ['tunnel', '--no-autoupdate', '--metrics', '127.0.0.1:0', 'run'], {
    env: { ...process.env, FAKE_OUT: t.out },
    stdio: 'ignore',
  })
  try {
    await until(() => t.lines().some((l) => l.pid === orphan.pid))
    writeFileSync(join(t.dir, 'cloudflared.pid'), String(orphan.pid))
    t.cf.start('tok')
    await until(() => t.cf.status().state === 'ok')
    expect(t.lines()).toContainEqual({ term: orphan.pid })
    const mine = t.lines().filter((l) => l.pid && l.pid !== orphan.pid)
    expect(readFileSync(join(t.dir, 'cloudflared.pid'), 'utf8')).toBe(String(mine[0]!.pid))
    await t.cf.stop()
    expect(existsSync(join(t.dir, 'cloudflared.pid'))).toBe(false)
  } finally {
    // Keeps the fake orphan from staying when the test fails midway (it has happened).
    if (orphan.exitCode === null && orphan.signalCode === null) orphan.kill('SIGKILL')
  }
})

test('does not touch the process in the pid file when it is not cloudflared', async () => {
  const t = setup()
  const other = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 10000)'], { stdio: 'ignore' })
  try {
    writeFileSync(join(t.dir, 'cloudflared.pid'), String(other.pid))
    t.cf.start('tok')
    await until(() => t.cf.status().state === 'ok')
    expect(other.exitCode).toBeNull()
    expect(other.signalCode).toBeNull()
  } finally {
    other.kill()
  }
})

test('reports an error when the executable cannot run, stops the check timer and tries again', async () => {
  const logs: string[] = []
  const missing = join(mkdtempSync(join(tmpdir(), 'krill-cfd-')), 'gone')
  cf = createCloudflared({ bin: missing, log: (l) => logs.push(l), pollMs: 20, backoffMs: [50] })
  cf.start('tok')
  await until(() => cf!.status().state === 'error')
  expect(cf.status().error).toMatch(/ENOENT/)
  await until(() => logs.filter((l) => l.includes('restarting')).length >= 2)
})
