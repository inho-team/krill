import type { DeviceListResponse, EmulatorDeviceSummary } from '@krill/protocol'
import { act, createEvent, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { createKrillStore, type DeviceTab } from '../src/api/store.js'
import { DevicePane } from '../src/device/DevicePane.js'
import type { DeviceStreamDeps } from '../src/device/device-stream.js'
import { I18nProvider } from '../src/i18n/index.js'
import { DeviceSheet } from '../src/mobile/DeviceSheet.js'
import { NewTabSheet } from '../src/mobile/NewTabSheet.js'
import { connectedHost, fakeClient } from './fake-client.js'

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))

const iphone: EmulatorDeviceSummary = {
  hostId: 'h1',
  id: 'ios:UDID-1',
  platform: 'ios',
  name: 'iPhone 17',
  state: 'booted',
}
const liveStatus = { type: 'status', state: 'live', width: 100, height: 200 } as const

vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
  () => ({ drawImage: vi.fn(), clearRect: vi.fn() }) as never,
)
afterEach(() => vi.useRealTimers())

async function setup() {
  const fake = fakeClient({ hosts: [connectedHost()] })
  const store = createKrillStore(fake.client)
  await store.openDevice('h1', iphone)
  const tab = store.get().tabs[0] as DeviceTab
  const deps: DeviceStreamDeps = {
    createImageBitmap: vi.fn(async () => ({ width: 100, height: 200, close: vi.fn() }) as never),
  }
  render(
    <I18nProvider lang="en">
      <DevicePane store={store} tab={tab} active mobile deps={deps} />
    </I18nProvider>,
  )
  await flush()
  const conn = fake.deviceConns[0]!
  act(() => conn.handlers.status(liveStatus))
  return { fake, store, conn }
}

test('new tab sheet lists devices of worktree host', async () => {
  const fake = fakeClient({ hosts: [connectedHost(), connectedHost({ id: 'h2', name: 'Mac mini', isLocal: false })] })
  const list: DeviceListResponse = {
    devices: [
      { hostId: 'h2', id: 'ios:U2', platform: 'ios', name: 'iPad Air', state: 'shutdown' },
      { hostId: 'h2', id: 'android:Pixel_8', platform: 'android', name: 'Pixel_8', state: 'booted' },
    ],
    ios: { available: true },
    android: { available: true },
  }
  fake.deviceLists.h2 = list
  const store = createKrillStore(fake.client)
  const onSimulator = vi.fn()
  const onClose = vi.fn()
  const { unmount } = render(
    <I18nProvider lang="en">
      <NewTabSheet
        available={[]}
        running={[]}
        onTerminal={() => {}}
        onStartAgent={() => {}}
        onAttach={() => {}}
        onSimulator={onSimulator}
        onClose={() => {}}
      />
    </I18nProvider>,
  )
  fireEvent.click(screen.getByRole('menuitem', { name: /New simulator/ }))
  expect(onSimulator).toHaveBeenCalled()
  unmount()

  render(
    <I18nProvider lang="en">
      <DeviceSheet store={store} hostId="h2" onClose={onClose} />
    </I18nProvider>,
  )
  await flush()
  expect(fake.deviceCalls).toEqual(['list:h2'])
  expect(screen.getByRole('dialog', { name: 'Choose a device' })).toBeTruthy()
  const android = screen.getByRole('group', { name: 'Android' })
  expect(within(android).getByRole('menuitem', { name: /Pixel_8/ }).textContent).toContain('Booted')
  await act(async () => {
    fireEvent.click(within(screen.getByRole('group', { name: 'iOS' })).getByRole('menuitem', { name: /iPad Air/ }))
  })
  expect(store.get().tabs.at(-1)).toMatchObject({ kind: 'device', hostId: 'h2', deviceId: 'ios:U2' })
  expect(onClose).toHaveBeenCalled()
})

test('phone open sends phone true', async () => {
  const { fake } = await setup()
  expect(fake.deviceCalls).toEqual(['open:h1:ios:UDID-1:phone'])
})

test('touch events map to touch input', async () => {
  const { conn } = await setup()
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
  const at = (x: number, y: number, pointerId = 1) => ({
    pointerId,
    pointerType: 'touch',
    button: 0,
    clientX: x,
    clientY: y,
  })
  fireEvent.pointerDown(canvas, at(50, 100))
  fireEvent.pointerMove(canvas, at(50, 150))
  fireEvent.pointerUp(canvas, at(50, 150))
  // 취소되면 end로 끝낸다.
  fireEvent.pointerDown(canvas, at(10, 20))
  fireEvent.pointerCancel(canvas, at(10, 20))
  fireEvent.pointerMove(canvas, at(30, 40))
  expect(conn.sent).toEqual([
    { type: 'touch', phase: 'begin', x: 0.5, y: 0.5 },
    { type: 'touch', phase: 'move', x: 0.5, y: 0.75 },
    { type: 'touch', phase: 'end', x: 0.5, y: 0.75 },
    { type: 'touch', phase: 'begin', x: 0.1, y: 0.1 },
    { type: 'touch', phase: 'end', x: 0.1, y: 0.1 },
  ])
  // 페이지가 스크롤·확대되지 않게 한다.
  expect(canvas.style.touchAction).toBe('none')
})

test('toolbar collapses below screen', async () => {
  await setup()
  const toolbar = screen.getByRole('toolbar')
  const canvas = document.querySelector('canvas')!
  // 도구 줄은 화면 뒤(아래)에 있다.
  expect(canvas.compareDocumentPosition(toolbar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  // 자주 쓰는 것만 보이고 나머지는 더보기 뒤에 접혀 있다.
  expect(within(toolbar).getByRole('button', { name: 'Home' })).toBeTruthy()
  expect(within(toolbar).getByRole('button', { name: 'Type on device' })).toBeTruthy()
  expect(within(toolbar).queryByRole('button', { name: 'Rotate' })).toBeNull()
  expect(within(toolbar).queryByRole('button', { name: 'Shut down' })).toBeNull()
  fireEvent.click(within(toolbar).getByRole('button', { name: 'More' }))
  expect(within(toolbar).getByRole('button', { name: 'Rotate' })).toBeTruthy()
  expect(within(toolbar).getByRole('button', { name: 'Shut down' })).toBeTruthy()
})

// 폰 자판은 keydown 대신 beforeinput·input으로만 글자를 줄 때가 있다.
const inputEvent = (type: 'beforeinput' | 'input', box: HTMLElement, init: InputEventInit) => {
  const e = new InputEvent(type, { bubbles: true, cancelable: true, ...init })
  act(() => void box.dispatchEvent(e))
  return e
}

test('phone keyboard: plain insertText is sent once', async () => {
  const { conn } = await setup()
  const box = screen.getByRole('textbox', { name: 'Type on device' })
  fireEvent.keyDown(box, { key: 'Unidentified' })
  const before = inputEvent('beforeinput', box, { inputType: 'insertText', data: 'a' })
  expect(before.defaultPrevented).toBe(true)
  // 막히지 않아 input이 따라와도 같은 글자를 또 보내지 않는다.
  inputEvent('input', box, { inputType: 'insertText', data: 'a' })
  // input만 오는 자판.
  inputEvent('input', box, { inputType: 'insertText', data: 'b' })
  expect(conn.sent).toEqual([
    { type: 'text', text: 'a' },
    { type: 'text', text: 'b' },
  ])
})

test('phone keyboard: composition then input with the same data sends once', async () => {
  const { conn } = await setup()
  const box = screen.getByRole('textbox', { name: 'Type on device' })
  fireEvent.compositionStart(box)
  inputEvent('beforeinput', box, { inputType: 'insertCompositionText', data: '하', isComposing: true })
  inputEvent('input', box, { inputType: 'insertCompositionText', data: '하', isComposing: true })
  inputEvent('input', box, { inputType: 'insertCompositionText', data: '한', isComposing: true })
  expect(conn.sent).toEqual([])
  fireEvent.compositionEnd(box, { data: '한' })
  inputEvent('input', box, { inputType: 'insertFromComposition', data: '한' })
  expect(conn.sent).toEqual([{ type: 'text', text: '한' }])
  // 다음 글자는 다시 보낸다.
  inputEvent('beforeinput', box, { inputType: 'insertText', data: '한' })
  expect(conn.sent).toEqual([
    { type: 'text', text: '한' },
    { type: 'text', text: '한' },
  ])
})

test('phone keyboard: deleteContentBackward and line break map to keys', async () => {
  const { conn } = await setup()
  const box = screen.getByRole('textbox', { name: 'Type on device' })
  const del = inputEvent('beforeinput', box, { inputType: 'deleteContentBackward' })
  expect(del.defaultPrevented).toBe(true)
  inputEvent('beforeinput', box, { inputType: 'insertLineBreak' })
  inputEvent('beforeinput', box, { inputType: 'insertParagraph' })
  // 조합 중 지우기는 조합 글자를 고치는 것이라 보내지 않는다.
  inputEvent('beforeinput', box, { inputType: 'deleteContentBackward', isComposing: true })
  expect(conn.sent).toEqual([
    { type: 'key', key: 'backspace' },
    { type: 'key', key: 'enter' },
    { type: 'key', key: 'enter' },
  ])
  void createEvent
})
