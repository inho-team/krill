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

test('shows one line for each of two operating systems, and hides them once registered', async () => {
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

test('removes the line when time runs out', async () => {
  await rig()
  await click('Install pitter command')
  await pass(301_000)
  expect(screen.queryByText(/ABCD2345/)).toBeNull()
  expect(screen.getByRole('alert').textContent).toContain('expired')
  expect(screen.getByRole('button', { name: 'Install pitter command' })).toBeTruthy()
})

test('when reinstalling, keeps the line until newly registered', async () => {
  const { state } = await rig([registered({ createdAt: NOW - 1000 })])
  await click('Reinstall')
  await pass(4_000)
  expect(screen.getByText('curl mac ABCD2345')).toBeTruthy()
  state.devices = [registered({ createdAt: Date.now() })]
  await pass(2_000)
  expect(screen.queryByText(/ABCD2345/)).toBeNull()
})

test('allowing every device is confirmed only when turning it on', async () => {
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

test('revoking is confirmed, and returns to the install button when done', async () => {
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
] as const)('shows the reason for %s', async (code, text) => {
  const { state } = await rig()
  state.fail = new ApiFailure({ code, message: '원문' })
  await click('Install pitter command')
  expect(screen.getByRole('alert').textContent).toMatch(text)
})

test('does not appear for this computer', async () => {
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

test('if it gets locked while waiting, one can unlock and check whether the install finished', async () => {
  const { state } = await rig()
  await click('Install pitter command')
  state.locked = true
  state.devices = [registered()]
  await pass(301_000)
  // It is unknown whether it was registered, so it does not claim that time ran out.
  expect(screen.queryByRole('alert')).toBeNull()
  await click('Unlock to check again')
  expect(screen.getByText(/Not used yet/)).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Unlock to check again' })).toBeNull()
  expect(screen.queryByRole('alert')).toBeNull()
})
