import type { DeviceListResponse, EmulatorDeviceSummary } from '@pitter/protocol'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { App } from '../src/App.js'
import { createPitterStore } from '../src/api/store.js'
import { DevicePicker, groupDevices, searchDevices } from '../src/device/DevicePicker.js'
import { I18nProvider } from '../src/i18n/index.js'
import { connectedHost, fakeClient, sampleTree } from './fake-client.js'

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))

const macList: DeviceListResponse = {
  devices: [
    { hostId: 'h1', id: 'ios:U1', platform: 'ios', name: 'iPhone 17', state: 'booted' },
    { hostId: 'h1', id: 'ios:U2', platform: 'ios', name: 'iPad Air', state: 'shutdown' },
    { hostId: 'h1', id: 'android:Pixel_8', platform: 'android', name: 'Pixel_8', state: 'shutdown' },
  ],
  ios: { available: true },
  android: { available: true },
}

function setup() {
  const fake = fakeClient({
    hosts: [connectedHost(), connectedHost({ id: 'h2', name: 'Mac mini', isLocal: false })],
    trees: { h1: sampleTree, h2: sampleTree },
  })
  fake.deviceLists.h1 = macList
  fake.deviceLists.h2 = {
    devices: [{ hostId: 'h2', id: 'android:emulator-5554', platform: 'android', name: 'Pixel_7', state: 'booted' }],
    ios: { available: false, message: 'Xcode command line tools are missing' },
    android: { available: true },
  }
  const store = createPitterStore(fake.client)
  store.start()
  return { fake, store }
}

test('groups by platform with state', async () => {
  const { fake, store } = setup()
  await flush()
  const onClose = vi.fn()
  render(
    <I18nProvider lang="en">
      <DevicePicker store={store} onClose={onClose} />
    </I18nProvider>,
  )
  await flush()
  expect(screen.getByRole('dialog', { name: 'Choose a device' })).toBeTruthy()
  const ios = screen.getByRole('group', { name: 'iOS' })
  const android = screen.getByRole('group', { name: 'Android' })
  expect(within(ios).getByRole('button', { name: /iPhone 17/ }).textContent).toContain('Booted')
  expect(within(ios).getByRole('button', { name: /iPad Air/ }).textContent).toContain('Shut down')
  expect(within(android).getByRole('button', { name: /Pixel_8/ }).textContent).toContain('Shut down')
  // Choosing one opens a device tab and closes the picker.
  await act(async () => {
    fireEvent.click(within(ios).getByRole('button', { name: /iPhone 17/ }))
  })
  expect(onClose).toHaveBeenCalled()
  const tab = store.get().tabs.at(-1)
  expect(tab).toMatchObject({ kind: 'device', hostId: 'h1', deviceId: 'ios:U1', platform: 'ios', title: 'iPhone 17' })
  expect(store.get().activeTabId).toBe(tab?.id)
  expect(fake.deviceCalls).toEqual(['list:h1'])
})

const open = async (store: ReturnType<typeof setup>['store']) => {
  render(
    <I18nProvider lang="en">
      <DevicePicker store={store} onClose={() => {}} />
    </I18nProvider>,
  )
  await flush()
}

test('shows only devices of this computer even when a worktree on another device is selected', async () => {
  const { fake, store } = setup()
  await flush()
  store.selectWorktree({ hostId: 'h2', worktreeId: 'wt-main' })
  await open(store)
  expect(fake.deviceCalls).toEqual(['list:h1'])
  expect(screen.queryByRole('combobox')).toBeNull()
  expect(screen.queryByText('Mac mini')).toBeNull()
})

test('without the Android SDK, shows install guidance and the official download; for iOS, the reason given by orca', async () => {
  const { fake, store } = setup()
  fake.deviceLists.h1 = {
    devices: [],
    ios: { available: false, message: 'Xcode command line tools are missing' },
    android: { available: false, message: 'raw orca message' },
  }
  await flush()
  await open(store)
  expect(within(screen.getByRole('group', { name: 'iOS' })).getByText(/Xcode command line/)).toBeTruthy()
  const android = screen.getByRole('group', { name: 'Android' })
  expect(within(android).queryByText('raw orca message')).toBeNull()
  const link = within(android).getByRole('link', { name: 'Download Android Studio' })
  expect(link.getAttribute('href')).toBe('https://developer.android.com/studio')
})

test('when orca on this computer is not connected, says so without asking another device', async () => {
  const fake = fakeClient({ hosts: [connectedHost({ id: 'h2', name: 'Mac mini', isLocal: false })] })
  const store = createPitterStore(fake.client)
  store.start()
  await flush()
  await open(store)
  expect(screen.getByText(/is not connected/)).toBeTruthy()
  expect(fake.deviceCalls).toEqual([])
})

test('the + menu of the Windows app has no new simulator', async () => {
  const { store } = setup()
  vi.stubGlobal('pitter', { platform: 'win32' })
  render(
    <I18nProvider lang="en">
      <App store={store} version="0" renderTab={() => null} />
    </I18nProvider>,
  )
  await flush()
  fireEvent.click(screen.getByRole('button', { name: 'New tab' }))
  expect(screen.getByRole('menuitem', { name: /Terminal/ })).toBeTruthy()
  expect(screen.queryByRole('menuitem', { name: /New simulator/ })).toBeNull()
  vi.unstubAllGlobals()
})

test('New simulator in the + menu opens the picker (ko)', async () => {
  const { fake, store } = setup()
  render(
    <I18nProvider lang="ko">
      <App store={store} version="0" renderTab={(tab) => <div data-testid={`body-${tab.id}`} />} />
    </I18nProvider>,
  )
  await flush()
  fireEvent.click(screen.getByRole('button', { name: '새 탭' }))
  fireEvent.click(screen.getByRole('menuitem', { name: /새 시뮬레이터/ }))
  await flush()
  expect(screen.queryByRole('menu')).toBeNull()
  expect(screen.getByRole('dialog', { name: '기기 고르기' })).toBeTruthy()
  expect(fake.deviceCalls).toEqual(['list:h1'])
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /iPhone 17/ }))
  })
  expect(screen.queryByRole('dialog', { name: '기기 고르기' })).toBeNull()
  expect(screen.getByRole('tab', { name: /iPhone 17/ })).toBeTruthy()
})

test('hides the earlier device list when the connection of this Mac drops', async () => {
  const { fake, store } = setup()
  await flush()
  render(
    <I18nProvider lang="en">
      <DevicePicker store={store} onClose={() => {}} />
    </I18nProvider>,
  )
  await flush()
  expect(screen.getByRole('button', { name: /iPhone 17/ })).toBeTruthy()
  act(() => fake.emit({ v: 1, type: 'hosts.changed', hosts: [connectedHost({ state: 'disconnected' })] }))
  expect(screen.queryByRole('button', { name: /iPhone 17/ })).toBeNull()
})

test('search matches every word in the name and OS, puts used devices first and ones that cannot be opened last', () => {
  const d = (id: string, o: Partial<EmulatorDeviceSummary> = {}): EmulatorDeviceSummary => ({
    hostId: 'h',
    id,
    platform: 'ios',
    name: id,
    state: 'shutdown',
    ...o,
  })
  const all = [
    d('iPad', { os: 'iOS 26.1' }),
    d('iPhone old', { unavailable: '' }),
    d('iPhone 17', { os: 'iOS 27.2', lastUsedAt: '2026-12-01' }),
    d('iPhone 18', { os: 'iOS 27.2', lastUsedAt: '2026-12-20' }),
    d('iPhone booting', { state: 'booting' }),
  ]
  const ids = (g: EmulatorDeviceSummary[]) => g.map((x) => x.id)
  const g = groupDevices(all)
  expect([ids(g.used), ids(g.other), ids(g.unavailable)]).toEqual([
    ['iPhone booting', 'iPhone 18', 'iPhone 17'],
    ['iPad'],
    ['iPhone old'],
  ])
  expect(ids(searchDevices(all, ' 27.2  iphone '))).toEqual(['iPhone 17', 'iPhone 18'])
  expect(searchDevices(all, '')).toHaveLength(5)
})
