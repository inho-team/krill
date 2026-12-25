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

test('status.get이 되면 버전을 담아 connected가 된다', async () => {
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

test('끊기면 1000·2000ms 간격으로 다시 시도한다', async () => {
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

test('연결된 동안 실패를 알리면 곧바로 다시 확인한다', async () => {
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

test('검증하지 않은 버전이면 verified false로 연결된다', async () => {
  const host = new HostConnection({ getStatus: async () => status('1.4.400') })
  const states = track(host)
  host.start()
  await vi.advanceTimersByTimeAsync(0)
  expect(states.at(-1)).toMatchObject({ kind: 'connected', version: { verified: false, appVersion: '1.4.400' } })
  host.stop()
})

test('stop 뒤에는 다시 시도하지 않는다', async () => {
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

test('연결 상태에 status.get 왕복 시간을 싣는다', async () => {
  const host = new HostConnection({
    getStatus: () => new Promise((resolve) => setTimeout(() => resolve(status()), 30)),
  })
  const states = track(host)
  host.start()
  await vi.advanceTimersByTimeAsync(30)
  expect(states.at(-1)).toMatchObject({ kind: 'connected', latencyMs: 30 })
  host.stop()
})

test('Windows에서만 셸 기본값과 Git Bash 상태를 보관한다', async () => {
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
])('터미널 입력을 위해 기기 %s와 기본 셸 %s를 구분한다', async (hostPlatform, terminalWindowsShell, terminalHost) => {
  const host = new HostConnection({ getStatus: async () => ({ ...status(), hostPlatform, terminalWindowsShell }) })
  host.start()
  await vi.advanceTimersByTimeAsync(0)
  expect(host.state).toMatchObject({ kind: 'connected', terminalHost })
  host.stop()
})
