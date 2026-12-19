import { chmodSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { createCloudflared, type Cloudflared } from '../src/cloudflared.js'

// 가짜 cloudflared: 인자·TUNNEL_TOKEN을 기록하고, --metrics 주소에서 /ready를 연다.
// FAKE_READY=0이면 503, FAKE_EXIT_MS가 있으면 그 뒤 스스로 끝난다.
const FAKE = `#!/usr/bin/env node
const http = require('node:http')
const fs = require('node:fs')
const args = process.argv.slice(2)
// 신호 처리기를 먼저 단다(늦게 달면 그 전에 온 SIGTERM에 기록 없이 죽는다).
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

function setup(env: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'krill-cfd-'))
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
  })
  const lines = () =>
    existsSync(out)
      ? readFileSync(out, 'utf8')
          .trim()
          .split('\n')
          .map((l) => JSON.parse(l) as { pid?: number; args?: string[]; token?: string; term?: number })
      : []
  return { cf, lines, logs }
}

async function until(f: () => boolean, ms = 5000) {
  const end = Date.now() + ms
  while (!f()) {
    if (Date.now() > end) throw new Error('시간 초과')
    await new Promise((r) => setTimeout(r, 20))
  }
}

test('토큰은 환경 변수로만 넘기고, /ready가 200이면 ok', async () => {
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

test('/ready가 200이 아니면 starting에 머문다', async () => {
  const t = setup({ FAKE_READY: '0' })
  t.cf.start('tok')
  await until(() => t.lines().length === 1)
  await new Promise((r) => setTimeout(r, 300))
  expect(t.cf.status().state).toBe('starting')
})

test('스스로 끝나면 error로 알리고 다시 띄운다', async () => {
  const t = setup({ FAKE_EXIT_MS: '150' })
  t.cf.start('tok')
  await until(() => t.lines().filter((l) => l.pid).length >= 2)
  expect(t.logs.some((l) => l.includes('cloudflared'))).toBe(true)
})

test('stop은 프로세스를 끝내고 off가 된다. 다시 시작하면 새 토큰을 쓴다', async () => {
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

test('실행 파일이 없으면 missing', () => {
  const c = createCloudflared({ bin: null, log: () => {} })
  c.start('tok')
  expect(c.status().state).toBe('missing')
})

test('끝나기 전 마지막 stderr 줄을 오류로 보인다', async () => {
  const t = setup({ FAKE_EXIT_MS: '50', FAKE_SAY: 'Provided Tunnel token is not valid.' })
  t.cf.start('bad')
  await until(() => t.cf.status().state === 'error')
  expect(t.cf.status().error).toBe('Provided Tunnel token is not valid.')
})
