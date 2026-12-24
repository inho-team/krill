import type { CliDevice as Device, CliInstall } from '@pitter/protocol'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ApiFailure } from '../src/api/client.js'
import { I18nProvider } from '../src/i18n/index.js'
import { CliDevice } from '../src/settings/CliDevice.js'
import { connectedHost } from './fake-client.js'

const NOW = new Date('2026-12-20T03:00:00Z').getTime()
beforeEach(() => void vi.useFakeTimers({ now: NOW }))
afterEach(() => void vi.useRealTimers())

const pass = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms))
const made = (code = 'ABCD2345'): CliInstall => ({
  code,
  expiresAt: Date.now() + 300_000,
  mac: `curl mac ${code}`,
  windows: `irm windows ${code}`,
})
const registered = (over: Partial<Device> = {}): Device => ({
  hostId: 'h1',
  createdAt: NOW,
  lastUsedAt: null,
  everywhere: false,
  ...over,
})

async function rig(devices: Device[] = []) {
  const state: { devices: Device[]; fail?: Error; locked?: boolean } = { devices }
  const calls: string[] = []
  const did = (s: string) => {
    calls.push(s)
    if (state.fail) throw state.fail
  }
  const api = {
    list: async (o?: { quiet?: boolean }) => {
      if (state.locked && o?.quiet) throw new ApiFailure({ code: 'locked', message: '' })
      return state.devices
    },
    install: async (id: string) => (did(`install:${id}`), made()),
    setEverywhere: async (id: string, on: boolean) => {
      did(`everywhere:${id}:${on}`)
      state.devices = state.devices.map((d) => ({ ...d, everywhere: on }))
    },
    revoke: async (id: string) => {
      did(`revoke:${id}`)
      state.devices = []
    },
  }
  const copied: string[] = []
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: async (s: string) => void copied.push(s) } })
  render(
    <I18nProvider lang="en">
      <CliDevice host={connectedHost({ isLocal: false })} api={api} />
    </I18nProvider>,
  )
  await pass()
  return { state, calls, copied }
}
const click = async (name: string, i = 0) => {
  fireEvent.click(screen.getAllByRole('button', { name })[i]!)
  await pass()
}

test('두 운영체제의 한 줄을 보이고, 등록되면 사라진다', async () => {
  const { state, calls, copied } = await rig()
  await click('Install pitter command')
  expect(calls).toEqual(['install:h1'])
  expect(screen.getByText('curl mac ABCD2345')).toBeTruthy()
  expect(screen.getByText('irm windows ABCD2345')).toBeTruthy()
  expect(screen.getByText(/5:00/)).toBeTruthy()
  await click('Copy', 1)
  expect(copied).toEqual(['irm windows ABCD2345'])
  await pass(61_000)
  expect(screen.getByText(/3:59/)).toBeTruthy()
  state.devices = [registered()]
  await pass(2_000)
  expect(screen.queryByText(/ABCD2345/)).toBeNull()
  expect(screen.getByText(/Not used yet/)).toBeTruthy()
})

test('시간이 지나면 한 줄을 지운다', async () => {
  await rig()
  await click('Install pitter command')
  await pass(301_000)
  expect(screen.queryByText(/ABCD2345/)).toBeNull()
  expect(screen.getByRole('alert').textContent).toContain('expired')
  expect(screen.getByRole('button', { name: 'Install pitter command' })).toBeTruthy()
})

test('다시 설치할 때는 새로 등록될 때까지 한 줄을 남긴다', async () => {
  const { state } = await rig([registered({ createdAt: NOW - 1000 })])
  await click('Reinstall')
  await pass(4_000)
  expect(screen.getByText('curl mac ABCD2345')).toBeTruthy()
  state.devices = [registered({ createdAt: Date.now() })]
  await pass(2_000)
  expect(screen.queryByText(/ABCD2345/)).toBeNull()
})

test('모든 기기 허용은 켤 때만 확인받는다', async () => {
  const { calls } = await rig([registered({ lastUsedAt: NOW })])
  const box = () => screen.getByRole('checkbox') as HTMLInputElement
  expect(screen.getByText(/Last used/)).toBeTruthy()
  fireEvent.click(box())
  await pass()
  expect(calls).toEqual([])
  expect(box().checked).toBe(false)
  expect(screen.getByText(/can also run commands on this computer/)).toBeTruthy()
  await click('Allow')
  expect(calls).toEqual(['everywhere:h1:true'])
  expect(box().checked).toBe(true)
  fireEvent.click(box())
  await pass()
  expect(calls).toEqual(['everywhere:h1:true', 'everywhere:h1:false'])
  expect(box().checked).toBe(false)
})

test('해제는 확인받고, 끝나면 설치 버튼으로 돌아간다', async () => {
  const { calls } = await rig([registered()])
  await click('Revoke')
  expect(calls).toEqual([])
  await click('Yes, revoke')
  expect(calls).toEqual(['revoke:h1'])
  expect(screen.getByRole('button', { name: 'Install pitter command' })).toBeTruthy()
})

test.each([
  ['cli_tailscale_missing', /Tailscale is not/],
  ['cli_tailscale_error', /Tailscale could not/],
  ['cli_port_busy', /another program/],
  ['cli_no_bundle', /no command to install/],
] as const)('%s 이유를 보인다', async (code, text) => {
  const { state } = await rig()
  state.fail = new ApiFailure({ code, message: '원문' })
  await click('Install pitter command')
  expect(screen.getByRole('alert').textContent).toMatch(text)
})

test('이 컴퓨터에는 나오지 않는다', async () => {
  const list = vi.fn(async () => [])
  render(
    <I18nProvider lang="en">
      <CliDevice
        host={connectedHost({ isLocal: true })}
        api={{ list, install: async () => made(), setEverywhere: async () => {}, revoke: async () => {} }}
      />
    </I18nProvider>,
  )
  await pass()
  expect(screen.queryByRole('button')).toBeNull()
  expect(list).not.toHaveBeenCalled()
})

test('기다리는 사이 잠겨도, 설치가 끝났는지 풀고 확인할 수 있다', async () => {
  const { state } = await rig()
  await click('Install pitter command')
  state.locked = true
  state.devices = [registered()]
  await pass(301_000)
  // 등록됐는지 모르므로 시간이 지났다고 단정하지 않는다.
  expect(screen.queryByRole('alert')).toBeNull()
  await click('Unlock to check again')
  expect(screen.getByText(/Not used yet/)).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Unlock to check again' })).toBeNull()
  expect(screen.queryByRole('alert')).toBeNull()
})
