import { execFile, spawn } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { expect, test } from 'vitest'
import WebSocket from 'ws'
import { Clients } from '../src/clients.js'
import { startDaemon } from '../src/daemon.js'
import { keepServing, MAC_INSTALLED, screenCommand, tailscaleServe } from '../src/main.js'
import { decodeCode } from '../src/protocol.js'
import { ScreenSetting } from '../src/screen-module/setting.js'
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
  if (process.platform === 'darwin') expect(await screen('on')).toContain('켰다')
  else {
    await expect(screen('on')).rejects.toThrow('지원하지 않는다')
    new ScreenSetting(dir).set(true)
  }
  await waitFor(() => expect(launcher.helpers[0]?.count('request')).toBe(1))
  const missing = await screen('status')
  expect(missing).toContain('화면: 켜짐')
  expect(missing).toContain('화면 및 시스템 오디오 녹음: 허용됨')
  expect(missing).toMatch(/손쉬운 사용: 허용 안 됨.*시스템 설정 > 개인정보 보호 및 보안 > 손쉬운 사용/)

  new ScreenSetting(dir).setPermission({ screen: false, input: true })
  const denied = await screen('status')
  expect(denied).toMatch(
    /화면 및 시스템 오디오 녹음: 허용 안 됨.*보안 > 화면 및 시스템 오디오 녹음\(옛 macOS는 화면 기록\)/,
  )
  expect(denied).toContain('손쉬운 사용: 허용됨')
  for (const service of ['ScreenCapture', 'Accessibility'])
    expect(denied).toContain(`tccutil reset ${service} dev.krill.screen\n`)
  new ScreenSetting(dir).setPermission({ screen: true, input: true })
  expect(await screen('status')).not.toContain('tccutil')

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

test('화면을 지원하지 않는 기기에서는 screen on이 설정을 바꾸지 않고 실패한다', ({ onTestFinished }) => {
  const dir = testDir()
  mkdirSync(dir, { mode: 0o700 })
  onTestFinished(() => cleanup(dir))
  const setting = new ScreenSetting(dir)
  for (const platform of ['win32', 'linux'] as const)
    expect(() => screenCommand(setting, 'on', platform)).toThrow('지원하지 않는다')
  expect(setting.get()).toBe(false)
  expect(screenCommand(setting, 'on', 'darwin')).toContain('켰다')
  expect(setting.get()).toBe(true)
})

test('맥 설치 안내는 등록 코드를 만들고 Pitter 설정에서 켜라고 한다', () => {
  expect(MAC_INSTALLED).toContain('daemon.mjs pair')
  expect(MAC_INSTALLED).toContain('설정 > 데몬 · 원격')
  expect(MAC_INSTALLED).not.toContain('등록하지 않는다')
  expect(MAC_INSTALLED).not.toContain('screen on')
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

test('tailscale serve가 실패하면 간격을 두고 다시 시도한다', async () => {
  const logs: string[] = []
  let calls = 0
  const late = (args: string[]) =>
    args[1] === 'status' && ++calls <= 2 ? Promise.reject(new Error('아직 켜지지 않았다')) : Promise.resolve('')
  await keepServing(47810, (line) => logs.push(line), late, [1, 5])
  expect(calls).toBe(3)
  // 계속 실패해도 기록이 쌓이지 않게 처음 한 번과 성공만 적는다.
  expect(logs).toHaveLength(2)
  expect(logs[0]).toContain('아직 켜지지 않았다')

  // 사람이 고쳐야 하는 일은 다시 시도하지 않는다.
  calls = 0
  const taken = () => (calls++, Promise.resolve(JSON.stringify({ TCP: { 47810: { HTTPS: true } } })))
  await keepServing(47810, (line) => logs.push(line), taken, [1])
  expect(calls).toBe(1)
  expect(logs.at(-1)).toContain('이미')
})

test('status는 설치 정보가 깨졌으면 다시 설치하라고 한다', async ({ onTestFinished }) => {
  const base = testDir()
  onTestFinished(() => cleanup(base))
  mkdirSync(join(base, 'krill/daemon'), { recursive: true })
  writeFileSync(join(base, 'krill/daemon/current.json'), '{"runtime":')
  const env = { ...process.env, LOCALAPPDATA: base }
  const { stdout } = await run(process.execPath, [script, 'status'], { windowsHide: true, env })
  expect(stdout).toContain('설치 정보가 깨졌다. 설치 명령을 다시 실행한다\n')
})

test('status는 설치하지 않았으면 그렇다고 알리고 폴더를 만들지 않는다', async () => {
  const base = testDir()
  const env = { ...process.env, LOCALAPPDATA: base }
  const { stdout } = await run(process.execPath, [script, 'status'], { windowsHide: true, env })
  expect(stdout).toBe('꺼져 있다\n설치하지 않았다\n열린 터미널 0개\n')
  expect(existsSync(base)).toBe(false)
})
