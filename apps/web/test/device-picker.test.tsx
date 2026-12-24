import type { DeviceListResponse } from '@pitter/protocol'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { App } from '../src/App.js'
import { createPitterStore } from '../src/api/store.js'
import { DevicePicker, defaultDeviceHost } from '../src/device/DevicePicker.js'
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
  // 고르면 기기 탭이 열리고 고르기가 닫힌다.
  await act(async () => {
    fireEvent.click(within(ios).getByRole('button', { name: /iPhone 17/ }))
  })
  expect(onClose).toHaveBeenCalled()
  const tab = store.get().tabs.at(-1)
  expect(tab).toMatchObject({ kind: 'device', hostId: 'h1', deviceId: 'ios:U1', platform: 'ios', title: 'iPhone 17' })
  expect(store.get().activeTabId).toBe(tab?.id)
  expect(fake.deviceCalls).toEqual(['list:h1'])
})

test('browser and space tabs have no host, so the default falls back to the worktree host', async () => {
  const { store } = setup()
  await flush()
  store.selectWorktree({ hostId: 'h2', worktreeId: 'wt-main' })
  const state = store.get()
  for (const tab of [
    { id: 'b1', kind: 'browser' as const, pageId: 'p1', title: 'Example' },
    { id: 's1', kind: 'space' as const, spaceId: 'sp1', title: 'Space' },
  ])
    expect(defaultDeviceHost({ ...state, tabs: [tab], activeTabId: tab.id })).toBe('h2')
})

test('defaults to tab worktree host', async () => {
  const { fake, store } = setup()
  await flush()
  // 활성 탭이 없으면 고른 워크트리의 기기.
  store.selectWorktree({ hostId: 'h2', worktreeId: 'wt-main' })
  expect(defaultDeviceHost(store.get())).toBe('h2')
  // 활성 탭이 있으면 그 탭의 기기.
  store.attachTerminal('h1', 'term-1', 'zsh')
  expect(defaultDeviceHost(store.get())).toBe('h1')
  store.attachTerminal('h2', 'term-1', 'zsh')
  render(
    <I18nProvider lang="en">
      <DevicePicker store={store} onClose={() => {}} />
    </I18nProvider>,
  )
  await flush()
  expect(fake.deviceCalls).toEqual(['list:h2'])
  expect((screen.getByRole('combobox', { name: 'Computer' }) as HTMLSelectElement).value).toBe('h2')
  expect(screen.getByRole('button', { name: /Pixel_7/ })).toBeTruthy()
  // 다른 기기로 바꿀 수 있다.
  fireEvent.change(screen.getByRole('combobox', { name: 'Computer' }), { target: { value: 'h1' } })
  await flush()
  expect(fake.deviceCalls).toEqual(['list:h2', 'list:h1'])
  expect(screen.getByRole('button', { name: /iPhone 17/ })).toBeTruthy()
})

test('shows availability message when ios unavailable', async () => {
  const { store } = setup()
  await flush()
  store.selectWorktree({ hostId: 'h2', worktreeId: 'wt-main' })
  render(
    <I18nProvider lang="en">
      <DevicePicker store={store} onClose={() => {}} />
    </I18nProvider>,
  )
  await flush()
  const ios = screen.getByRole('group', { name: 'iOS' })
  expect(within(ios).getByText('Xcode command line tools are missing')).toBeTruthy()
  expect(within(ios).queryAllByRole('button')).toHaveLength(0)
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
