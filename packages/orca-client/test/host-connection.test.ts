import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { HostConnection, type HostState } from '../src/host-connection.js'

const status = (appVersion = '1.4.310') => ({ runtimeId: 'r', appVersion, runtimeProtocolVersion: 3 })

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

function track(host: HostConnection): HostState[] {
  const states: HostState[] = []
  host.on('state', (s: HostState) => states.push(s))
  return states
}

test('becomes connected with the version once status.get works', async () => {
  const host = new HostConnection({ getStatus: async () => status() })
  const states = track(host)
  host.start()
  await vi.advanceTimersByTimeAsync(0)
  expect(states.at(-1)).toEqual({
    kind: 'connected',
    version: { verified: true, appVersion: '1.4.310', protocol: 3 },
    latencyMs: 0,
  })
  host.stop()
})

test('retries at 1000 and 2000ms intervals when disconnected', async () => {
  let calls = 0
  const host = new HostConnection({
    getStatus: async () => {
      calls++
      if (calls <= 2) throw new Error('ECONNREFUSED')
      return status()
    },
  })
  const states = track(host)
  host.start()
  await vi.advanceTimersByTimeAsync(0)
  expect(states.at(-1)).toMatchObject({ kind: 'disconnected', reason: 'ECONNREFUSED' })
  await vi.advanceTimersByTimeAsync(999)
  expect(calls).toBe(1)
  await vi.advanceTimersByTimeAsync(1)
  expect(calls).toBe(2)
  await vi.advanceTimersByTimeAsync(1999)
  expect(calls).toBe(2)
  await vi.advanceTimersByTimeAsync(1)
  expect(calls).toBe(3)
  expect(states.at(-1)?.kind).toBe('connected')
  host.stop()
})

test('checks again right away when a failure is reported while connected', async () => {
  let ok = true
  const host = new HostConnection({
    getStatus: async () => {
      if (!ok) throw new Error('socket closed')
      return status()
    },
  })
  const states = track(host)
  host.start()
  await vi.advanceTimersByTimeAsync(0)
  ok = false
  host.reportFailure('stream closed 1006')
  await vi.advanceTimersByTimeAsync(0)
  expect(states.at(-1)).toMatchObject({ kind: 'disconnected', reason: 'socket closed' })
  host.stop()
})

test('connects with verified false for an unverified version', async () => {
  const host = new HostConnection({ getStatus: async () => status('1.4.400') })
  const states = track(host)
  host.start()
  await vi.advanceTimersByTimeAsync(0)
  expect(states.at(-1)).toMatchObject({ kind: 'connected', version: { verified: false, appVersion: '1.4.400' } })
  host.stop()
})

test('does not retry after stop', async () => {
  let calls = 0
  const host = new HostConnection({
    getStatus: async () => {
      calls++
      throw new Error('down')
    },
  })
  host.start()
  await vi.advanceTimersByTimeAsync(0)
  host.stop()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(calls).toBe(1)
})

test('puts the status.get round-trip time in the connection state', async () => {
  const host = new HostConnection({
    getStatus: () => new Promise((resolve) => setTimeout(() => resolve(status()), 30)),
  })
  const states = track(host)
  host.start()
  await vi.advanceTimersByTimeAsync(30)
  expect(states.at(-1)).toMatchObject({ kind: 'connected', latencyMs: 30 })
  host.stop()
})

test('keeps the default shell and Git Bash state only on Windows', async () => {
  const host = new HostConnection({
    getStatus: async () => ({
      ...status(),
      hostPlatform: 'win32',
      terminalWindowsShell: 'pwsh.exe',
      gitBashAvailable: false,
    }),
  })
  host.start()
  await vi.advanceTimersByTimeAsync(0)
  expect(host.state).toMatchObject({ windows: { defaultShell: 'pwsh.exe', gitBashAvailable: false } })
  host.stop()
})

test.each([
  ['darwin', null, 'posix'],
  ['linux', null, 'posix'],
  ['win32', 'wsl.exe', 'posix'],
  ['win32', 'cmd.exe', 'cmd'],
  ['win32', 'powershell.exe', 'windows'],
  ['win32', null, 'windows'],
])(
  'distinguishes device %s and default shell %s for terminal input',
  async (hostPlatform, terminalWindowsShell, terminalHost) => {
    const host = new HostConnection({ getStatus: async () => ({ ...status(), hostPlatform, terminalWindowsShell }) })
    host.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(host.state).toMatchObject({ kind: 'connected', terminalHost })
    host.stop()
  },
)
