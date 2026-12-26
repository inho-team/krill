import { DEFAULT_SETTINGS, encodeDeviceFrame, type EmulatorDeviceSummary } from '@pitter/protocol'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { ApiFailure } from '../src/api/client.js'
import { createPitterStore, type DeviceTab } from '../src/api/store.js'
import { DevicePane } from '../src/device/DevicePane.js'
import type { DeviceStreamDeps } from '../src/device/device-stream.js'
import { SettingsProvider } from '../src/settings/SettingsProvider.js'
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

// jsdom has no canvas drawing, so the 2d context is faked.
const drawImage = vi.fn()
vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
  () => ({ drawImage, clearRect: vi.fn() }) as never,
)
afterEach(() => {
  drawImage.mockClear()
  vi.useRealTimers()
})
const advance = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
const liveStatus = { type: 'status', state: 'live', width: 100, height: 200 } as const

async function setup(device = iphone, deps?: DeviceStreamDeps, settings = DEFAULT_SETTINGS) {
  const fake = fakeClient({ hosts: [connectedHost()] })
  const store = createPitterStore(fake.client)
  await store.openDevice('h1', device)
  const tab = store.get().tabs[0] as DeviceTab
  const bitmap = { width: 100, height: 200, close: vi.fn() }
  const used: DeviceStreamDeps = deps ?? {
    createImageBitmap: vi.fn(async () => bitmap as never),
    VideoDecoder: vi.fn() as never,
    EncodedVideoChunk: vi.fn() as never,
  }
  const client = { ...fake.client, settings: { ...fake.client.settings, get: async () => settings } }
  const ui = (active: boolean) => (
    <I18nProvider lang="en">
      <SettingsProvider client={client} hosts={[]} notify={() => undefined}>
        <DevicePane store={store} tab={tab} active={active} deps={used} />
      </SettingsProvider>
    </I18nProvider>
  )
  const { rerender } = render(ui(true))
  await flush()
  return { fake, store, tab, deps: used, bitmap, setActive: (a: boolean) => rerender(ui(a)) }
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

test('error code boot_timeout shows its own message', async () => {
  const { fake } = await setup(pixel, {
    createImageBitmap: vi.fn(),
    VideoDecoder: class {} as never,
    EncodedVideoChunk: class {} as never,
  })
  act(() =>
    fake.deviceConns[0]!.handlers.status({
      type: 'status',
      state: 'error',
      code: 'boot_timeout',
      message: 'Timed out waiting for the emulator to start',
    }),
  )
  expect(screen.getByText('Timed out waiting for the emulator to start')).toBeTruthy()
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
  // Cancelling returns to the start.
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(screen.queryByText(/orca panes and agents using it/)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Shut down' }))
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Shut down now' }))
  })
  expect(fake.deviceCalls).toContain('shutdown:h1:ios:UDID-1')
})

test('shutdown failure from the server shows a notice', async () => {
  const { fake, store } = await setup(pixel)
  // If the server finds no running emulator, it answers 404 not_found (it does not pretend to have stopped it).
  fake.client.devices.shutdown = async () => {
    throw new ApiFailure({ code: 'not_found', message: 'No running emulator was found' })
  }
  fireEvent.click(screen.getByRole('button', { name: 'Shut down' }))
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Shut down now' }))
  })
  await flush()
  expect(store.get().notices.map((n) => n.message)).toEqual(['No running emulator was found'])
})

test('toolbar sends home, back only on android, and rotate', async () => {
  const { fake } = await setup()
  const conn = fake.deviceConns[0]!
  // Cannot be pressed before live.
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
  // Does not open a screen session if it cannot draw.
  expect(fake.deviceCalls).toEqual([])
  expect(fake.deviceConns).toHaveLength(0)
})

test('ws close 1006 reopens the session after a delay', async () => {
  const { fake } = await setup()
  vi.useFakeTimers()
  act(() => fake.deviceConns[0]!.handlers.closed(1006))
  expect(screen.getByText('Reconnecting…')).toBeTruthy()
  expect(fake.deviceCalls).toHaveLength(1)
  await advance(1000)
  expect(fake.deviceCalls).toEqual(['open:h1:ios:UDID-1', 'open:h1:ios:UDID-1'])
  expect(fake.deviceConns).toHaveLength(2)
})

test.each([4404, 4401])('ws close %i does not retry and shows disconnected', async (code) => {
  const { fake } = await setup()
  vi.useFakeTimers()
  act(() => fake.deviceConns[0]!.handlers.closed(code))
  expect(screen.getByText('Disconnected')).toBeTruthy()
  await advance(60_000)
  expect(fake.deviceCalls).toHaveLength(1)
  expect(fake.deviceConns).toHaveLength(1)
  expect(screen.getByRole('button', { name: 'Reopen' })).toBeTruthy()
})

test('retries stop after about 30 seconds and show disconnected with reopen', async () => {
  const { fake } = await setup()
  vi.useFakeTimers()
  let waited = 0
  for (const delay of [1000, 2000, 3000, 5000, 5000, 7000, 7000]) {
    act(() => fake.deviceConns.at(-1)!.handlers.closed(1006))
    expect(screen.getByText('Reconnecting…')).toBeTruthy()
    await advance(delay)
    waited += delay
  }
  expect(waited).toBe(30_000)
  expect(fake.deviceConns).toHaveLength(8)
  act(() => fake.deviceConns.at(-1)!.handlers.closed(1006))
  expect(screen.getByText('Disconnected')).toBeTruthy()
  await advance(60_000)
  expect(fake.deviceConns).toHaveLength(8)
  fireEvent.click(screen.getByRole('button', { name: 'Reopen' }))
  await advance(0)
  expect(fake.deviceConns).toHaveLength(9)
})

test('hidden tab closes the device ws and reconnects when shown again', async () => {
  const { fake, setActive } = await setup()
  const first = fake.deviceConns[0]!
  setActive(false)
  await flush()
  expect(first.closed).toBe(true)
  expect(fake.deviceConns).toHaveLength(1)
  setActive(true)
  await flush()
  expect(fake.deviceCalls).toEqual(['open:h1:ios:UDID-1', 'open:h1:ios:UDID-1'])
  expect(fake.deviceConns).toHaveLength(2)
  expect(fake.deviceConns[1]!.closed).toBe(false)
})

test('pointer: one active pointer, drag state resets when not live', async () => {
  const { fake } = await setup()
  const conn = fake.deviceConns[0]!
  act(() => conn.handlers.status(liveStatus))
  const canvas = document.querySelector('canvas')!
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    top: 0,
    x: 0,
    y: 0,
    width: 100,
    height: 200,
    right: 100,
    bottom: 200,
    toJSON: () => ({}),
  } as DOMRect)
  const at = (pointerId: number, x: number, y: number) => ({ pointerId, button: 0, clientX: x, clientY: y })
  fireEvent.pointerDown(canvas, at(1, 50, 100))
  // The second finger is ignored.
  fireEvent.pointerDown(canvas, at(2, 10, 10))
  fireEvent.pointerMove(canvas, at(2, 20, 20))
  fireEvent.pointerMove(canvas, at(1, 75, 150))
  fireEvent.pointerUp(canvas, at(1, 75, 150))
  expect(conn.sent).toEqual([
    { type: 'touch', phase: 'begin', x: 0.5, y: 0.5 },
    { type: 'touch', phase: 'move', x: 0.75, y: 0.75 },
    { type: 'touch', phase: 'end', x: 0.75, y: 0.75 },
  ])
  conn.sent.length = 0
  // Forgets the drag if it stops being live mid-drag. Once live again, it does not send a move without a release.
  fireEvent.pointerDown(canvas, at(1, 50, 100))
  act(() => conn.handlers.status({ type: 'status', state: 'reconnecting' }))
  fireEvent.pointerUp(canvas, at(1, 50, 100))
  act(() => conn.handlers.status(liveStatus))
  fireEvent.pointerMove(canvas, at(1, 60, 120))
  expect(conn.sent).toEqual([{ type: 'touch', phase: 'begin', x: 0.5, y: 0.5 }])
  // A new press works again.
  fireEvent.pointerDown(canvas, at(3, 50, 100))
  expect(conn.sent.at(-1)).toEqual({ type: 'touch', phase: 'begin', x: 0.5, y: 0.5 })
})

test('IME composition sends the composed text once', async () => {
  const { fake } = await setup()
  const conn = fake.deviceConns[0]!
  act(() => conn.handlers.status(liveStatus))
  const box = screen.getByRole('textbox', { name: 'Type on device' })
  fireEvent.compositionStart(box)
  fireEvent.keyDown(box, { key: 'Process' })
  fireEvent.keyDown(box, { key: 'ㅎ' })
  fireEvent.compositionEnd(box, { data: '한글' })
  fireEvent.keyDown(box, { key: 'a' })
  fireEvent.keyDown(box, { key: 'Enter' })
  expect(conn.sent).toEqual([
    { type: 'text', text: '한글' },
    { type: 'text', text: 'a' },
    { type: 'key', key: 'enter' },
  ])
})

const sized = () =>
  vi
    .spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect')
    .mockReturnValue({ left: 0, top: 0, width: 400, height: 200 } as DOMRect)

test('landscape iOS rotates the image upright, and sends presses and the home bar relative to the device', async () => {
  const rect = sized()
  const { fake } = await setup()
  const conn = fake.deviceConns[0]!
  act(() => conn.handlers.status({ ...liveStatus, turn: 90 }))
  const canvas = document.querySelector('canvas')!
  // The bottom center of the visible screen. On the device image it is the right edge.
  fireEvent.pointerDown(canvas, { pointerId: 1, button: 0, clientX: 200, clientY: 196 })
  fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 200, clientY: 100 })
  fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 200, clientY: 100 })
  expect(conn.sent).toEqual([
    { type: 'touch', phase: 'begin', x: 0.98, y: 0.5, edge: 4 },
    { type: 'touch', phase: 'move', x: 0.5, y: 0.5, edge: 4 },
    { type: 'touch', phase: 'end', x: 0.5, y: 0.5, edge: 4 },
  ])
  rect.mockRestore()
})

test('text copied on the device goes to the clipboard only while this window is in use', async () => {
  const writeText = vi.fn(async () => {})
  vi.stubGlobal('navigator', Object.create(navigator, { clipboard: { value: { writeText } } }))
  const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(false)
  const { fake } = await setup(pixel, { VideoDecoder: vi.fn() as never, EncodedVideoChunk: vi.fn() as never })
  const { handlers } = fake.deviceConns[0]!
  act(() => handlers.status(liveStatus))
  act(() => handlers.status({ type: 'copied', text: 'using another app' }))
  expect(writeText).not.toHaveBeenCalled()
  focus.mockReturnValue(true)
  act(() => handlers.status({ type: 'copied', text: 'Copied text' }))
  await flush()
  expect(writeText.mock.calls).toEqual([['Copied text']])
  expect(screen.getByText('Copied from the device to this computer')).toBeTruthy()
  // A copy notice does not change the connection state.
  expect(document.querySelector('[data-device-state=live]')).toBeTruthy()
  focus.mockRestore()
  vi.unstubAllGlobals()
})

test('sends Android buttons, and a real phone has no power off', async () => {
  const { fake } = await setup(pixel, { VideoDecoder: vi.fn() as never, EncodedVideoChunk: vi.fn() as never })
  const conn = fake.deviceConns[0]!
  act(() => conn.handlers.status(liveStatus))
  for (const name of ['Recent apps', 'Volume up', 'Volume down', 'Lock screen'])
    fireEvent.click(screen.getByRole('button', { name }))
  expect(conn.sent.map((m) => 'name' in m && m.name)).toEqual(['recents', 'volumeUp', 'volumeDown', 'lock'])
  expect(screen.getByRole('button', { name: 'Shut down' })).toBeTruthy()
  act(() => conn.handlers.status({ ...liveStatus, physical: true }))
  expect(screen.queryByRole('button', { name: 'Shut down' })).toBeNull()
})

test('when Device Hub grabs the input, says so until it is released', async () => {
  const { fake } = await setup()
  const { handlers } = fake.deviceConns[0]!
  act(() => handlers.status({ ...liveStatus, blocked: true }))
  expect(screen.getByRole('alert').textContent).toContain('Device Hub')
  act(() => handlers.status(liveStatus))
  expect(screen.queryByRole('alert')).toBeNull()
})

test('Android gets the pressed position too, while iOS gets only text', async () => {
  const deps = { VideoDecoder: vi.fn() as never, EncodedVideoChunk: vi.fn() as never }
  for (const device of [pixel, iphone]) {
    const { fake } = await setup(device, deps)
    const conn = fake.deviceConns[0]!
    act(() => conn.handlers.status(liveStatus))
    const box = screen.getByRole('textbox')
    fireEvent.keyDown(box, { key: 'A', code: 'KeyA', shiftKey: true })
    fireEvent.keyDown(box, { key: 'Enter', code: 'Enter' })
    expect(conn.sent).toEqual(
      device === pixel
        ? [
            { type: 'text', text: 'A', code: 'KeyA', shift: true },
            { type: 'key', key: 'enter', code: 'Enter' },
          ]
        : [
            { type: 'text', text: 'A' },
            { type: 'key', key: 'enter' },
          ],
    )
    cleanup()
  }
})

test('when turned off in settings, text copied on the device does not reach this computer', async () => {
  const writeText = vi.fn(async () => {})
  vi.stubGlobal('navigator', Object.create(navigator, { clipboard: { value: { writeText } } }))
  const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  const deps = { VideoDecoder: vi.fn() as never, EncodedVideoChunk: vi.fn() as never }
  const { fake } = await setup(pixel, deps, { ...DEFAULT_SETTINGS, mobileEmulatorAndroidClipboardSync: false })
  const { handlers } = fake.deviceConns[0]!
  act(() => handlers.status(liveStatus))
  act(() => handlers.status({ type: 'copied', text: 'Copied text' }))
  await flush()
  expect(writeText).not.toHaveBeenCalled()
  focus.mockRestore()
  vi.unstubAllGlobals()
})
