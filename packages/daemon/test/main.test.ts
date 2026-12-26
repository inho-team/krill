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
/** Bundled by global-setup. */
const script = join(root, 'out/app/daemon.mjs')

test('the serve, pair, clients and revoke commands work together through the same folder', async ({
  onTestFinished,
}) => {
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
    if (!m) throw new Error(`Not running yet: ${log}`)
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
  expect(await command('revoke', id)).toContain('Revoked')
  await waitFor(() => expect(closed).toBe(4401))
  expect(await command('clients')).not.toContain(id)
  await expect(command('revoke', id)).rejects.toThrow('not registered')
  await expect(command('unknown')).rejects.toThrow('Usage')
  for (const s of [secret, token]) expect(log).not.toContain(s)
})

test('the screen on, status and off commands reach the running daemon', async ({ onTestFinished }) => {
  const dir = testDir()
  onTestFinished(() => cleanup(dir))
  const launcher = new FakeLauncher(dir)
  launcher.hello = { input: false }
  const daemon = await startDaemon({ dir, port: 0, screen: launcher, log: () => undefined })
  onTestFinished(() => daemon.close())
  const screen = async (...args: string[]) =>
    (await run(process.execPath, [script, 'screen', ...args, '--dir', dir], { windowsHide: true })).stdout

  const before = await screen('status')
  expect(before).toContain('Screen: off')
  expect(before).toContain('not checked yet')
  if (process.platform === 'darwin') expect(await screen('on')).toContain('turned on')
  else {
    await expect(screen('on')).rejects.toThrow('does not support')
    new ScreenSetting(dir).set(true)
  }
  await waitFor(() => expect(launcher.helpers[0]?.count('request')).toBe(1))
  const missing = await screen('status')
  expect(missing).toContain('Screen: on')
  expect(missing).toContain('Screen & System Audio Recording: allowed')
  expect(missing).toMatch(/Accessibility: not allowed.*System Settings > Privacy & Security > Accessibility/)

  new ScreenSetting(dir).setPermission({ screen: false, input: true })
  const denied = await screen('status')
  expect(denied).toMatch(
    /Screen & System Audio Recording: not allowed.*Security > Screen & System Audio Recording \(Screen Recording on older macOS\)/,
  )
  expect(denied).toContain('Accessibility: allowed')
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
  expect(await screen('off')).toContain('turned off')
  await waitFor(() => expect(closed).toBe(4403))
  expect(await screen('status')).toContain('Screen: off')
  for (const bad of [[], ['unknown']]) await expect(screen(...bad)).rejects.toThrow('Usage')
})

test('on a device without screen support, screen on fails without changing the setting', ({ onTestFinished }) => {
  const dir = testDir()
  mkdirSync(dir, { mode: 0o700 })
  onTestFinished(() => cleanup(dir))
  const setting = new ScreenSetting(dir)
  for (const platform of ['win32', 'linux'] as const)
    expect(() => screenCommand(setting, 'on', platform)).toThrow('does not support')
  expect(setting.get()).toBe(false)
  expect(screenCommand(setting, 'on', 'darwin')).toContain('turned on')
  expect(setting.get()).toBe(true)
})

test('the Mac install message says to make a pairing code and turn the screen on in the Pitter settings', () => {
  expect(MAC_INSTALLED).toContain('daemon.mjs pair')
  expect(MAC_INSTALLED).toContain('Settings > Daemons · remote')
  expect(MAC_INSTALLED).not.toContain('not registered')
  expect(MAC_INSTALLED).not.toContain('screen on')
})

test('leaves an identical serve entry alone, and stops if something else is using it', async () => {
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
  await expect(tailscaleServe(47810, exec({ TCP: { 47810: { HTTPS: true } } }))).rejects.toThrow('already')
  await tailscaleServe(47810, exec({}))
})

test('if tailscale serve fails, retries at intervals', async () => {
  const logs: string[] = []
  let calls = 0
  const late = (args: string[]) =>
    args[1] === 'status' && ++calls <= 2 ? Promise.reject(new Error('not running yet')) : Promise.resolve('')
  await keepServing(47810, (line) => logs.push(line), late, [1, 5])
  expect(calls).toBe(3)
  // Logs only the first failure and the success, so the log does not pile up if it keeps failing.
  expect(logs).toHaveLength(2)
  expect(logs[0]).toContain('not running yet')

  // What a person has to fix is not retried.
  calls = 0
  const taken = () => (calls++, Promise.resolve(JSON.stringify({ TCP: { 47810: { HTTPS: true } } })))
  await keepServing(47810, (line) => logs.push(line), taken, [1])
  expect(calls).toBe(1)
  expect(logs.at(-1)).toContain('already')
})

test('status says to install again if the install information is corrupt', async ({ onTestFinished }) => {
  const base = testDir()
  onTestFinished(() => cleanup(base))
  mkdirSync(join(base, 'krill/daemon'), { recursive: true })
  writeFileSync(join(base, 'krill/daemon/current.json'), '{"runtime":')
  const env = { ...process.env, LOCALAPPDATA: base }
  const { stdout } = await run(process.execPath, [script, 'status'], { windowsHide: true, env })
  expect(stdout).toContain('The install information is corrupt. Run the install command again\n')
})

test('status says so if it is not installed, and creates no folder', async () => {
  const base = testDir()
  const env = { ...process.env, LOCALAPPDATA: base }
  const { stdout } = await run(process.execPath, [script, 'status'], { windowsHide: true, env })
  expect(stdout).toBe('Not running\nNot installed\nOpen terminals: 0\n')
  expect(existsSync(base)).toBe(false)
})
