import { encodeDeviceFrame, type EmulatorDeviceSummary } from '@krill/protocol'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { createKrillStore, type DeviceTab } from '../src/api/store.js'
import { DevicePane } from '../src/device/DevicePane.js'
import type { DeviceStreamDeps } from '../src/device/device-stream.js'
import { I18nProvider } from '../src/i18n/index.js'
import { connectedHost, fakeClient } from './fake-client.js'

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))

const iphone: EmulatorDeviceSummary = {
  hostId: 'h1',
  id: 'ios:UDID-1',
  platform: 'ios',
  name: 'iPhone 17',
  state: 'booted',
}
const pixel: EmulatorDeviceSummary = {
  hostId: 'h1',
  id: 'android:Pixel_8',
  platform: 'android',
  name: 'Pixel 8',
  state: 'booted',
}

// jsdom에는 캔버스 그리기가 없어 2d 문맥을 가짜로 둔다.
const drawImage = vi.fn()
vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
  () => ({ drawImage, clearRect: vi.fn() }) as never,
)
afterEach(() => drawImage.mockClear())

async function setup(device = iphone, deps?: DeviceStreamDeps) {
  const fake = fakeClient({ hosts: [connectedHost()] })
  const store = createKrillStore(fake.client)
  await store.openDevice('h1', device)
  const tab = store.get().tabs[0] as DeviceTab
  const bitmap = { width: 100, height: 200, close: vi.fn() }
  const used: DeviceStreamDeps = deps ?? { createImageBitmap: vi.fn(async () => bitmap as never) }
  render(
    <I18nProvider lang="en">
      <DevicePane store={store} tab={tab} active deps={used} />
    </I18nProvider>,
  )
  await flush()
  return { fake, store, tab, deps: used, bitmap }
}

test('shows starting then draws jpeg', async () => {
  const { fake, deps, bitmap } = await setup()
  expect(fake.deviceCalls).toEqual(['open:h1:ios:UDID-1'])
  const conn = fake.deviceConns[0]!
  expect(conn.session).toBe('s-1')
  act(() => conn.handlers.status({ type: 'status', state: 'starting' }))
  expect(screen.getByText('Starting device…')).toBeTruthy()
  act(() => conn.handlers.status({ type: 'status', state: 'live', width: 100, height: 200 }))
  expect(screen.queryByText('Starting device…')).toBeNull()
  const frame = encodeDeviceFrame(1, 100, 200, 0, new Uint8Array([0xff, 0xd8, 0xff, 0xd9]))
  await act(async () => {
    conn.handlers.frame(frame.buffer as ArrayBuffer)
    await new Promise((r) => setTimeout(r, 0))
  })
  expect(deps.createImageBitmap).toHaveBeenCalledTimes(1)
  expect(drawImage).toHaveBeenCalledWith(bitmap, 0, 0)
  expect(bitmap.close).toHaveBeenCalled()
})

test('shows reconnecting and disconnected with reopen button', async () => {
  const { fake } = await setup()
  const conn = fake.deviceConns[0]!
  act(() => conn.handlers.status({ type: 'status', state: 'reconnecting' }))
  expect(screen.getByText('Reconnecting…')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Reopen' })).toBeTruthy()
  act(() => conn.handlers.status({ type: 'status', state: 'disconnected' }))
  expect(screen.getByText('Disconnected')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Reopen' }))
  await flush()
  await flush()
  expect(fake.deviceCalls).toEqual(['open:h1:ios:UDID-1', 'open:h1:ios:UDID-1'])
  expect(conn.closed).toBe(true)
  expect(fake.deviceConns).toHaveLength(2)
  expect(fake.deviceConns[1]!.session).toBe('s-2')
})

test('error code android_boot_refused shows message', async () => {
  const { fake } = await setup(pixel, {
    createImageBitmap: vi.fn(),
    VideoDecoder: class {} as never,
    EncodedVideoChunk: class {} as never,
  })
  act(() =>
    fake.deviceConns[0]!.handlers.status({
      type: 'status',
      state: 'error',
      code: 'android_boot_refused',
      message: '그 기기의 orca에서 에뮬레이터를 켜 주세요',
    }),
  )
  expect(screen.getByText('Turn on the emulator in orca on that computer')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Reopen' })).toBeTruthy()
})

test('input failure shows a transient notice without leaving live', async () => {
  const { fake } = await setup()
  const conn = fake.deviceConns[0]!
  act(() => conn.handlers.status({ type: 'status', state: 'live', width: 100, height: 200 }))
  act(() =>
    conn.handlers.status({
      type: 'status',
      state: 'live',
      width: 100,
      height: 200,
      code: 'input_failed',
      message: 'x',
    }),
  )
  expect(screen.getByText('The device did not take that input')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Reopen' })).toBeNull()
})

test('copy device id button copies orca id', async () => {
  const writeText = vi.fn(async () => {})
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  await setup()
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Copy device id' }))
  })
  expect(writeText).toHaveBeenCalledWith('UDID-1')
})

test('shutdown asks confirm twice', async () => {
  const { fake } = await setup()
  fireEvent.click(screen.getByRole('button', { name: 'Shut down' }))
  expect(fake.deviceCalls).not.toContain('shutdown:h1:ios:UDID-1')
  expect(screen.getByText(/orca panes and agents using it/)).toBeTruthy()
  // 취소하면 다시 처음으로.
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(screen.queryByText(/orca panes and agents using it/)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Shut down' }))
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Shut down now' }))
  })
  expect(fake.deviceCalls).toContain('shutdown:h1:ios:UDID-1')
})

test('toolbar sends home, back only on android, and rotate', async () => {
  const { fake } = await setup()
  const conn = fake.deviceConns[0]!
  // live 전에는 누를 수 없다.
  expect((screen.getByRole('button', { name: 'Home' }) as HTMLButtonElement).disabled).toBe(true)
  act(() => conn.handlers.status({ type: 'status', state: 'live', width: 100, height: 200 }))
  expect(screen.queryByRole('button', { name: 'Back' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Home' }))
  fireEvent.click(screen.getByRole('button', { name: 'Rotate' }))
  expect(conn.sent).toEqual([{ type: 'button', name: 'home' }, { type: 'rotate' }])
})

test('no VideoDecoder shows unsupported message for android', async () => {
  const { fake } = await setup(pixel, { createImageBitmap: vi.fn() })
  expect(screen.getByText("This browser doesn't support Android screens")).toBeTruthy()
  // 그릴 수 없으면 화면 세션을 열지 않는다.
  expect(fake.deviceCalls).toEqual([])
  expect(fake.deviceConns).toHaveLength(0)
})
