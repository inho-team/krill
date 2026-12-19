import { execFile, spawn } from 'node:child_process'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { expect, test } from 'vitest'
import WebSocket from 'ws'
import { Clients } from '../src/clients.js'
import { startDaemon } from '../src/daemon.js'
import { tailscaleServe } from '../src/main.js'
import { decodeCode } from '../src/protocol.js'
import { FakeLauncher } from './fake-helper.js'
import { cleanup, conptyDllPath, hostBinary, root, testDir, waitFor } from './helpers.js'

const run = promisify(execFile)
/** global-setup이 묶어 둔다. */
const script = join(root, 'out/app/daemon.mjs')

test('serve·pair·clients·revoke 명령이 같은 폴더로 이어진다', async ({ onTestFinished }) => {
  const dir = testDir()
  onTestFinished(() => cleanup(dir))
  const command = async (...args: string[]) =>
    (await run(process.execPath, [script, ...args, '--dir', dir], { windowsHide: true })).stdout
  const args = ['serve', '--dir', dir, '--binary', hostBinary, '--port', '0', '--no-tailscale']
  const daemon = spawn(process.execPath, [script, ...args, ...(conptyDllPath ? ['--conpty', conptyDllPath] : [])], {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  const exited = new Promise((r) => daemon.once('close', r))
  onTestFinished(async () => {
    daemon.kill()
    await exited
  })
  let log = ''
  for (const s of [daemon.stdout, daemon.stderr]) s.on('data', (d) => (log += d))
  const port = await waitFor(() => {
    const m = /127\.0\.0\.1:(\d+)/.exec(log)
    if (!m) throw new Error(`아직 켜지지 않았다: ${log}`)
    return Number(m[1])
  })

  const printed = await command('pair', '--address', '100.64.0.9', '--port', String(port))
  expect(printed.trim().split('\n')).toHaveLength(1)
  const { address, secret } = decodeCode(printed)
  expect(address).toBe('100.64.0.9')
  const claim = await fetch(`http://127.0.0.1:${port}/v1/claim`, {
    method: 'POST',
    body: JSON.stringify({ code: secret }),
  })
  const { id, token } = (await claim.json()) as { id: string; token: string }
  const ws = new WebSocket(`ws://127.0.0.1:${port}/v1/ws`, { headers: { authorization: `Bearer ${token}` } })
  let closed = 0
  ws.on('close', (code) => (closed = code))
  await new Promise((ok, fail) => ws.once('open', ok).once('error', fail))
  expect(await command('clients')).toContain(id)
  expect(await command('revoke', id)).toContain('해제했다')
  await waitFor(() => expect(closed).toBe(4401))
  expect(await command('clients')).not.toContain(id)
  await expect(command('revoke', id)).rejects.toThrow('등록한 적이 없는')
  await expect(command('모름')).rejects.toThrow('사용법')
  for (const s of [secret, token]) expect(log).not.toContain(s)
})

test('screen on·status·off 명령이 켜져 있는 데몬에 닿는다', async ({ onTestFinished }) => {
  const dir = testDir()
  onTestFinished(() => cleanup(dir))
  const launcher = new FakeLauncher(dir)
  launcher.hello = { input: false }
  const daemon = await startDaemon({ dir, port: 0, screen: launcher, log: () => undefined })
  onTestFinished(() => daemon.close())
  const screen = async (...args: string[]) =>
    (await run(process.execPath, [script, 'screen', ...args, '--dir', dir], { windowsHide: true })).stdout

  const before = await screen('status')
  expect(before).toContain('화면: 꺼짐')
  expect(before).toContain('아직 확인한 적이 없다')
  expect(await screen('on')).toContain('켰다')
  await waitFor(() => expect(launcher.helpers[0]?.count('request')).toBe(1))
  const missing = await screen('status')
  expect(missing).toContain('화면: 켜짐')
  expect(missing).toContain('화면 기록: 허용됨')
  expect(missing).toMatch(/손쉬운 사용: 허용 안 됨.*시스템 설정 > 개인정보 보호 및 보안 > 손쉬운 사용/)

  const clients = new Clients(dir)
  const { token } = clients.claim(clients.createCode())!
  const ws = new WebSocket(`ws://127.0.0.1:${daemon.port}/v1/screen`, { headers: { authorization: `Bearer ${token}` } })
  let closed = 0
  ws.on('close', (code) => (closed = code))
  await new Promise((ok, fail) => ws.once('open', ok).once('error', fail))
  expect(await screen('off')).toContain('껐다')
  await waitFor(() => expect(closed).toBe(4403))
  expect(await screen('status')).toContain('화면: 꺼짐')
  for (const bad of [[], ['모름']]) await expect(screen(...bad)).rejects.toThrow('사용법')
})

test('이미 같은 serve 항목이 있으면 건드리지 않고, 다른 것이 쓰면 멈춘다', async () => {
  const calls: string[][] = []
  const exec = (status: object) => (args: string[]) => {
    calls.push(args)
    return Promise.resolve(args[1] === 'status' ? JSON.stringify(status) : '')
  }
  await tailscaleServe(47810, exec({ TCP: { 8444: { HTTPS: true } } }))
  expect(calls.at(-1)).toEqual(['serve', '--bg', '--tcp=47810', 'tcp://127.0.0.1:47810'])
  calls.length = 0
  await tailscaleServe(47810, exec({ TCP: { 47810: { TCPForward: '127.0.0.1:47810' } } }))
  expect(calls).toHaveLength(1)
  await expect(tailscaleServe(47810, exec({ TCP: { 47810: { HTTPS: true } } }))).rejects.toThrow('이미')
  await tailscaleServe(47810, exec({}))
})
