import { encodeDeviceFrame, SCREEN_CLOSE, type HostSummary, type ScreenStatus } from '@pitter/protocol'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { StrictMode, type ReactNode } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { App } from '../src/App.js'
import { createPitterStore, screenHosts, type ScreenTab, type Tab } from '../src/api/store.js'
import type { DeviceStreamDeps } from '../src/device/device-stream.js'
import { I18nProvider } from '../src/i18n/index.js'
import { MobileApp } from '../src/mobile/MobileApp.js'
import { ScreenPane } from '../src/screen/ScreenPane.js'
import { connectedHost, fakeClient, sampleTree, type FakeScreenConn } from './fake-client.js'

const bytes = (...b: number[]) => new Uint8Array([0, 0, 0, 1, ...b])
const frame = (kind: 2 | 3 | 4, data: Uint8Array) => encodeDeviceFrame(kind, 1920, 1080, 0, data).buffer as ArrayBuffer
const config = frame(2, bytes(0x67, 0x64, 0x00, 0x28, 0xac))
const key = frame(3, bytes(0x65, 1))
const delta = frame(4, bytes(0x41, 1))
const live: ScreenStatus = { type: 'status', state: 'live', width: 1920, height: 1080, canControl: true }

/** 그림을 시험이 시킬 때만 내보내는 디코더. */
class FakeDecoder {
  static last: FakeDecoder
  state = 'unconfigured'
  decodeQueueSize = 0
  constructor(readonly init: { output(f: unknown): void; error(e: Error): void }) {
    FakeDecoder.last = this
  }
  configure() {
    this.state = 'configured'
  }
  decode() {}
  reset() {}
  close() {
    this.state = 'closed'
  }
}
const deps: DeviceStreamDeps = { VideoDecoder: FakeDecoder as never, EncodedVideoChunk: class {} as never }

const drawImage = vi.fn()
vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ({ drawImage }) as never)
vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue({
  left: 0,
  top: 0,
  width: 200,
  height: 100,
} as DOMRect)

let visibility: DocumentVisibilityState = 'visible'
vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
const setVisibility = (v: DocumentVisibilityState) => {
  visibility = v
  fireEvent(document, new Event('visibilitychange'))
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  visibility = 'visible'
  drawImage.mockClear()
})
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

const mini = (
  daemon: HostSummary['daemon'] = { state: 'connected', terminals: false, screen: { enabled: true } },
): HostSummary => ({ ...connectedHost({ id: 'h2', name: 'Mac mini', isLocal: false }), ...(daemon ? { daemon } : {}) })

async function setup(opts: { deps?: DeviceStreamDeps; mobile?: boolean; strict?: boolean } = {}) {
  const fake = fakeClient({ hosts: [connectedHost(), mini()] })
  const store = createPitterStore(fake.client)
  const stop = store.start()
  await advance(0)
  act(() => store.openScreen('h2'))
  const tab = store.get().tabs[0] as ScreenTab
  const ui = (active: boolean) => {
    const pane = (
      <I18nProvider lang="ko">
        <ScreenPane
          store={store}
          tab={tab}
          active={active}
          deps={opts.deps ?? deps}
          {...(opts.mobile ? { mobile: true } : {})}
        />
      </I18nProvider>
    )
    return opts.strict ? <StrictMode>{pane}</StrictMode> : pane
  }
  const view = render(ui(true))
  const conns = fake.screenConns
  return {
    fake,
    store,
    conns,
    conn: () => conns.at(-1)!,
    setActive: (a: boolean) => view.rerender(ui(a)),
    setHosts: (...hosts: HostSummary[]) => act(() => fake.emit({ v: 1, type: 'hosts.changed', hosts })),
    close: () => {
      view.unmount()
      stop()
    },
  }
}
const state = () => document.querySelector('[data-screen-state]')!.getAttribute('data-screen-state')
const pane = () => document.querySelector<HTMLElement>('[data-screen-pane] [tabindex="0"]')!
const canvas = () => document.querySelector('canvas')!
const draw = () =>
  act(() => FakeDecoder.last.init.output({ displayWidth: 1920, displayHeight: 1080, close: () => undefined }))
/** 설정과 키프레임을 받아 그림 한 장을 그린다. */
const picture = (c: FakeScreenConn) => {
  act(() => {
    c.handlers.frame(config)
    c.handlers.frame(key)
  })
  draw()
}
const goLive = (c: FakeScreenConn, s: ScreenStatus = live) => {
  act(() => c.handlers.status(s))
  picture(c)
}
const inputs = (c: FakeScreenConn) => c.sent.filter((i) => i.type !== 'ack')
const release = { type: 'release' }

// ── 메뉴와 탭 ──

test('화면이 켜진 기기만 새 탭 메뉴에 나오고, 같은 기기는 탭이 하나다', async () => {
  const hosts = [
    connectedHost(),
    mini(),
    { ...mini({ state: 'connected', screen: { enabled: false } }), id: 'off', name: 'Off' },
    { ...mini({ state: 'disconnected', screen: { enabled: true } }), id: 'lost', name: 'Lost' },
  ]
  expect(screenHosts(hosts)).toEqual([{ hostId: 'h2', name: 'Mac mini' }])
  const store = createPitterStore(fakeClient({ hosts }).client)
  render(
    <I18nProvider lang="ko">
      <App store={store} version="0" renderTab={() => null} />
    </I18nProvider>,
  )
  await advance(0)
  for (let i = 0; i < 2; i++) {
    fireEvent.click(screen.getByRole('button', { name: '새 탭' }))
    const items = screen.getAllByRole('menuitem', { name: /^화면 · / })
    expect(items.map((x) => x.textContent)).toEqual(['화면 · Mac mini'])
    fireEvent.click(items[0]!)
    expect(screen.queryByRole('menu')).toBeNull()
  }
  expect(store.get().tabs).toEqual([{ id: expect.any(String), kind: 'screen', hostId: 'h2', title: 'Mac mini' }])
  expect(store.get().activeTabId).toBe(store.get().tabs[0]!.id)
})

test('폰의 새 탭 시트에서도 화면을 연다', async () => {
  const store = createPitterStore(fakeClient({ hosts: [connectedHost(), mini()], trees: { h1: sampleTree } }).client)
  const renderTab = (tab: Tab): ReactNode => <div data-testid="body">{tab.kind}</div>
  render(
    <I18nProvider lang="ko">
      <MobileApp store={store} who={{ kind: 'local' }} lang="ko" onLang={() => {}} renderTab={renderTab} />
    </I18nProvider>,
  )
  await advance(0)
  act(() => {
    store.selectWorktree({ hostId: 'h1', worktreeId: 'wt-main' })
    store.attachTerminal('h1', 'term-1', 'zsh')
  })
  fireEvent.click(screen.getByRole('button', { name: '스페이스' }))
  fireEvent.click(screen.getByRole('button', { name: /^zsh/ }))
  fireEvent.click(screen.getByRole('button', { name: '새 탭' }))
  fireEvent.click(screen.getByRole('menuitem', { name: '화면 · Mac mini' }))
  expect(store.get().tabs.at(-1)).toMatchObject({ kind: 'screen', hostId: 'h2' })
  expect(screen.getAllByTestId('body').at(-1)!.textContent).toBe('screen')
})

// ── 연결 ──

test('첫 그림을 그리기 전과 끊긴 뒤에는 정상으로 보이지 않는다', async () => {
  const { conns, conn } = await setup()
  expect(conn().hostId).toBe('h2')
  expect(state()).toBe('starting')
  expect(screen.getByText('화면을 여는 중…')).toBeTruthy()
  act(() => conn().handlers.status(live))
  expect(state()).toBe('starting')
  picture(conn())
  expect(state()).toBe('live')
  expect(screen.queryByRole('status')).toBeNull()
  act(() => conn().handlers.closed(SCREEN_CLOSE.retry))
  expect(state()).toBe('reconnecting')
  expect(screen.getByText('다시 연결하는 중…')).toBeTruthy()
  await advance(500)
  expect(conns).toHaveLength(2)
  act(() => conn().handlers.status({ type: 'status', state: 'starting' }))
  act(() => conn().handlers.status(live))
  expect(state()).toBe('reconnecting')
  picture(conn())
  expect(state()).toBe('live')
})

test('12초 조용하면 다시 연결하고, 다시 그리면 정상이 된다', async () => {
  const { conns, conn } = await setup()
  goLive(conn())
  await advance(11_000)
  act(() => conn().handlers.status(live))
  await advance(11_999)
  expect(state()).toBe('live')
  await advance(1)
  expect(state()).toBe('reconnecting')
  expect(conns[0]!.closed).toBe(true)
  await advance(500)
  goLive(conns[1]!)
  expect(state()).toBe('live')
})

test('다시 연결 간격은 0.5, 1, 2, 5, 5초이고 그림이 나오면 처음부터 다시 센다', async () => {
  const { conns, conn } = await setup()
  const waits = async (ms: number) => {
    const before = conns.length
    act(() => conn().handlers.closed(1006))
    await advance(ms - 1)
    expect(conns).toHaveLength(before)
    await advance(1)
    expect(conns).toHaveLength(before + 1)
  }
  for (const ms of [500, 1000, 2000, 5000, 5000, 5000]) await waits(ms)
  goLive(conn())
  await waits(500)
})

test('디코더가 그림 없이 세 번 망가지면 멈추고 다시 열기를 보인다', async () => {
  const { conns, conn } = await setup()
  const fail = () => {
    act(() => {
      conn().handlers.status(live)
      conn().handlers.frame(config)
      FakeDecoder.last.init.error(new Error('x'))
    })
  }
  // 그림이 나온 뒤의 오류는 새로 센다.
  fail()
  await advance(500)
  goLive(conn())
  fail()
  await advance(500)
  fail()
  expect(state()).toBe('reconnecting')
  await advance(1000)
  fail()
  expect(state()).toBe('decode_failed')
  const count = conns.length
  await advance(60_000)
  expect(conns).toHaveLength(count)
  fireEvent.click(screen.getByRole('button', { name: '다시 열기' }))
  expect(conns).toHaveLength(count + 1)
  goLive(conn())
  expect(state()).toBe('live')
})

test.each([
  [SCREEN_CLOSE.disabled, '이 컴퓨터의 화면이 꺼져 있어요. 맥북 Pitter의 설정 > 데몬 · 원격에서 켜세요.'],
  [SCREEN_CLOSE.unavailable, '이 컴퓨터의 화면을 볼 수 없어요. 설정 > 데몬 · 원격에서 Pitter 데몬 연결을 확인하세요.'],
  [4401, '연결이 끊겼어요'],
])('닫기 코드 %i은 다시 시도하지 않고 이유를 보인다', async (code, text) => {
  const { conns, conn, setHosts } = await setup()
  goLive(conn())
  // 끄면 요약이 먼저 꺼짐으로 바뀐다.
  if (code !== 4401) setHosts(mini({ state: 'connected', screen: { enabled: false } }))
  act(() => conn().handlers.closed(code))
  expect(screen.getByText(text)).toBeTruthy()
  expect(state()).not.toBe('live')
  await advance(60_000)
  expect(conns).toHaveLength(1)
})

test('멈춘 화면은 기기 상태가 바뀌어 화면을 볼 수 있게 되면 한 번만 다시 연결한다', async () => {
  const { conns, conn, setHosts } = await setup()
  const on = mini()
  setHosts(mini({ state: 'connected', screen: { enabled: false } }))
  act(() => conn().handlers.closed(SCREEN_CLOSE.disabled))
  // 이 기기의 화면과 상관없는 변화로는 붙지 않는다.
  setHosts(connectedHost({ latencyMs: 3 }), {
    ...mini({ state: 'connected', screen: { enabled: false } }),
    latencyMs: 9,
  })
  expect(conns).toHaveLength(1)
  expect(conns).toHaveLength(1)
  setHosts(on)
  expect(conns).toHaveLength(2)
  expect(state()).toBe('starting')
  // 서버가 또 거절하면 다시 바뀔 때까지 기다린다.
  act(() => conn().handlers.closed(SCREEN_CLOSE.unavailable))
  setHosts({ ...on, latencyMs: 11 })
  await advance(60_000)
  expect(conns).toHaveLength(2)
  // 등록을 풀었다가 다시 했다.
  setHosts(connectedHost({ id: 'h2' }))
  setHosts(mini({ state: 'connecting' }))
  expect(conns).toHaveLength(2)
  setHosts(on)
  expect(conns).toHaveLength(3)
  goLive(conn())
  // 보고 있을 때의 변화는 연결을 건드리지 않는다.
  setHosts(mini({ state: 'disconnected', screen: { enabled: true } }))
  setHosts(on)
  expect(conns).toHaveLength(3)
  expect(state()).toBe('live')
})

test.each([SCREEN_CLOSE.disabled, SCREEN_CLOSE.unavailable])(
  '요약이 닫기 %i보다 먼저 켜짐으로 와도 한 번 다시 붙고, 또 거절당하면 멈춘다',
  async (code) => {
    const { conns, conn, setHosts } = await setup()
    // 요약(꺼짐→켜짐)이 먼저 오고, 닫기가 나중에 온다.
    setHosts(mini({ state: 'connected', screen: { enabled: false } }))
    setHosts(mini())
    act(() => conn().handlers.closed(code))
    await advance(0)
    expect(conns).toHaveLength(2)
    expect(state()).toBe('starting')
    act(() => conn().handlers.closed(code))
    await advance(60_000)
    expect(conns).toHaveLength(2)
    expect(state()).toBe(code === SCREEN_CLOSE.disabled ? 'disabled' : 'unavailable')
    // 멈춘 화면에서 다시 열기를 보인다.
    fireEvent.click(screen.getByRole('button', { name: '다시 열기' }))
    expect(conns).toHaveLength(3)
  },
)

test('정상으로 끄면 닫기가 요약보다 먼저 와도 재시도는 한 번이고 disabled로 끝난다', async () => {
  const { conns, conn, setHosts } = await setup()
  act(() => conn().handlers.closed(SCREEN_CLOSE.disabled))
  await advance(0)
  expect(conns).toHaveLength(2)
  act(() => conn().handlers.closed(SCREEN_CLOSE.disabled))
  setHosts(mini({ state: 'connected', screen: { enabled: false } }))
  await advance(60_000)
  expect(conns).toHaveLength(2)
  expect(state()).toBe('disabled')
})

test('멈춘 화면이 꺼짐·사용 불가이면 다시 열기를 보인다', async () => {
  const { conn, setHosts } = await setup()
  setHosts(mini({ state: 'connected', screen: { enabled: false } }))
  act(() => conn().handlers.closed(SCREEN_CLOSE.disabled))
  expect(screen.getByRole('button', { name: '다시 열기' })).toBeTruthy()
})

test('탭이나 문서가 가려지면 release를 보내고 닫고, 다시 보이면 새로 연결한다', async () => {
  const { conns, setActive } = await setup()
  goLive(conns[0]!)
  setActive(false)
  expect(inputs(conns[0]!)).toEqual([release])
  expect(conns[0]!.closed).toBe(true)
  await advance(60_000)
  expect(conns).toHaveLength(1)
  setActive(true)
  expect(conns).toHaveLength(2)
  expect(state()).toBe('starting')
  goLive(conns[1]!)
  act(() => setVisibility('hidden'))
  expect(inputs(conns[1]!)).toEqual([release])
  expect(conns[1]!.closed).toBe(true)
  act(() => setVisibility('visible'))
  expect(conns).toHaveLength(3)
})

test('다시 연결을 기다리다 가려지거나 닫히면 더 시도하지 않는다', async () => {
  const { conns, conn, setActive, close } = await setup()
  act(() => conn().handlers.closed(1006))
  setActive(false)
  await advance(60_000)
  expect(conns).toHaveLength(1)
  setActive(true)
  expect(conns).toHaveLength(2)
  act(() => conn().handlers.closed(1006))
  close()
  await advance(60_000)
  expect(conns).toHaveLength(2)
})

test('StrictMode에서도 열린 연결은 하나다', async () => {
  const { conns, conn } = await setup({ strict: true })
  expect(conns.filter((c) => !c.closed)).toEqual([conn()])
  goLive(conn())
  expect(state()).toBe('live')
})

test('H.264를 풀 수 없으면 연결하지 않고 알린다', async () => {
  const { conns, setHosts } = await setup({ deps: {} })
  expect(screen.getByText('이 브라우저에서는 컴퓨터 화면을 볼 수 없어요.')).toBeTruthy()
  setHosts(mini({ state: 'disconnected' }))
  setHosts(mini())
  await advance(60_000)
  expect(conns).toHaveLength(0)
})

// ── 서버가 알린 오류 ──

test('화면 권한이 없으면 검은 화면 대신 설정 이름을 보인다', async () => {
  const { conns, conn } = await setup()
  goLive(conn())
  act(() => {
    conn().handlers.frame(delta)
    conn().handlers.status({ type: 'status', state: 'error', code: 'no_screen_permission' })
  })
  // 디코더에 남아 있던 옛 그림은 세지 않는다.
  draw()
  expect(screen.getByRole('button', { name: '다시 열기' })).toBeTruthy()
  expect(screen.getByRole('status').textContent).toBe(
    '그 컴퓨터에서 화면 기록을 허용해야 해요. 시스템 설정 > 개인정보 보호 및 보안 > 화면 및 시스템 오디오 녹음에서 krill Screen을 켜세요.',
  )
  expect(conn().closed).toBe(false)
  // 허용하면 같은 연결에서 되살아난다.
  act(() => conn().handlers.status(live))
  expect(state()).toBe('starting')
  picture(conn())
  expect(state()).toBe('live')
  expect(conns).toHaveLength(1)
})

test('화면 앱이 거듭 멈추면 알리고, 다시 열기가 새로 연결한다', async () => {
  const { conns, conn } = await setup()
  goLive(conn())
  act(() => conn().handlers.status({ type: 'status', state: 'error', code: 'helper_failed' }))
  expect(screen.getByText('그 컴퓨터의 화면 앱이 거듭 멈췄어요.')).toBeTruthy()
  expect(conns[0]!.closed).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: '다시 열기' }))
  expect(conns[0]!.closed).toBe(true)
  expect(conns).toHaveLength(2)
})

test('보는 중에 화면 앱이 다시 뜨면 새 그림이 나올 때까지 정상으로 보이지 않는다', async () => {
  const { conn } = await setup()
  goLive(conn())
  act(() => conn().handlers.status({ type: 'status', state: 'starting' }))
  act(() => conn().handlers.status(live))
  expect(state()).toBe('starting')
  picture(conn())
  expect(state()).toBe('live')
})

test('화면 앱이 다시 뜨기 전에 받은 그림이 늦게 나와도 정상으로 보이지 않는다', async () => {
  const { conn } = await setup()
  goLive(conn())
  // 두 장이 디코더 안에 있는 채로 앱이 다시 뜬다.
  act(() => {
    conn().handlers.frame(delta)
    conn().handlers.frame(delta)
    conn().handlers.status({ type: 'status', state: 'starting' })
  })
  draw()
  act(() => conn().handlers.status(live))
  expect(state()).toBe('starting')
  draw()
  expect(state()).toBe('starting')
  fireEvent.pointerDown(canvas(), { pointerId: 1, clientX: 10, clientY: 10, buttons: 1 })
  expect(inputs(conn())).toEqual([release])
  picture(conn())
  expect(state()).toBe('live')
})

test('모니터가 켜지는 동안(starting) 새로 받은 그림은 센다', async () => {
  const { conn } = await setup()
  goLive(conn())
  act(() => {
    conn().handlers.frame(delta)
    conn().handlers.status({ type: 'status', state: 'starting' })
    conn().handlers.frame(key)
  })
  draw()
  draw()
  expect(state()).toBe('starting')
  act(() => conn().handlers.status(live))
  expect(state()).toBe('live')
})

test('오류 뒤에 늦게 나온 그림은 다시 연결 간격을 되돌리지 않는다', async () => {
  const { conns, conn } = await setup()
  act(() => conn().handlers.closed(1006))
  await advance(500)
  act(() => {
    conn().handlers.status(live)
    conn().handlers.frame(config)
    conn().handlers.frame(key)
    conn().handlers.status({ type: 'status', state: 'error', code: 'helper_failed' })
  })
  draw()
  act(() => conn().handlers.closed(1006))
  await advance(999)
  expect(conns).toHaveLength(2)
  await advance(1)
  expect(conns).toHaveLength(3)
})

// ── 입력 ──

test('화면에 초점이 있으면 Cmd+W와 Ctrl+`가 원격으로만 간다', async () => {
  const fake = fakeClient({ hosts: [connectedHost(), mini()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  const openTerminal = vi.spyOn(store, 'openTerminal')
  render(
    <I18nProvider lang="ko">
      <App
        store={store}
        version="0"
        renderTab={(tab, active) =>
          tab.kind === 'screen' && <ScreenPane store={store} tab={tab} active={active} deps={deps} />
        }
      />
    </I18nProvider>,
  )
  await advance(0)
  act(() => {
    store.selectWorktree({ hostId: 'h1', worktreeId: 'wt-main' })
    store.openScreen('h2')
  })
  const conn = fake.screenConns.at(-1)!
  goLive(conn)
  act(() => pane().focus())
  expect(screen.getByText('입력이 이 컴퓨터로 가요')).toBeTruthy()
  expect(fireEvent.keyDown(pane(), { key: '`', code: 'Backquote', ctrlKey: true })).toBe(false)
  expect(fireEvent.keyUp(pane(), { key: '`', code: 'Backquote', ctrlKey: true })).toBe(false)
  expect(openTerminal).not.toHaveBeenCalled()
  expect(fireEvent.keyDown(pane(), { key: 'w', code: 'KeyW', metaKey: true })).toBe(false)
  expect(inputs(conn)).toEqual([
    { type: 'key', code: 'Backquote', down: true, mods: 2 },
    { type: 'key', code: 'Backquote', down: false, mods: 2 },
    { type: 'key', code: 'KeyW', down: true, mods: 8 },
  ])
  // 초점이 없으면 Pitter의 단축키다.
  act(() => pane().blur())
  expect(screen.queryByText('입력이 이 컴퓨터로 가요')).toBeNull()
  fireEvent.keyDown(document.body, { key: '`', code: 'Backquote', ctrlKey: true })
  expect(openTerminal).toHaveBeenCalledOnce()
})

test('조작할 수 없으면 키를 가로채지 않고, 다시 연결하는 동안에는 가로챈다', async () => {
  const { conn, setHosts } = await setup()
  const onWindow = vi.fn()
  window.addEventListener('keydown', onWindow)
  const closeTab = () => fireEvent.keyDown(pane(), { key: 'w', code: 'KeyW', metaKey: true })
  const accent = () => pane().style.border.includes('--accent')
  try {
    act(() => pane().focus())
    // 여는 중: 막지만 입력이 간다고 하지 않는다.
    expect(closeTab()).toBe(false)
    expect(accent()).toBe(false)
    goLive(conn())
    expect(closeTab()).toBe(false)
    expect(accent()).toBe(true)
    act(() => conn().handlers.closed(1006))
    expect(closeTab()).toBe(false)
    expect(accent()).toBe(false)
    expect(onWindow).not.toHaveBeenCalled()
    await advance(500)
    // 보기 전용.
    goLive(conn(), { ...live, canControl: false })
    expect(closeTab()).toBe(true)
    expect(accent()).toBe(false)
    expect(onWindow).toHaveBeenCalledTimes(1)
    // Errors reported by the server and a stalled screen.
    act(() => conn().handlers.status({ type: 'status', state: 'error', code: 'helper_failed' }))
    expect(closeTab()).toBe(true)
    setHosts(mini({ state: 'connected', screen: { enabled: false } }))
    act(() => conn().handlers.closed(SCREEN_CLOSE.disabled))
    expect(closeTab()).toBe(true)
    expect(accent()).toBe(false)
    expect(screen.queryByText('입력이 이 컴퓨터로 가요')).toBeNull()
    expect(onWindow).toHaveBeenCalledTimes(3)
    expect(inputs(conn())).toEqual([])
  } finally {
    window.removeEventListener('keydown', onWindow)
  }
})

test('the element that takes focus is not a text field', async () => {
  await setup()
  expect(pane().matches('input, textarea, [contenteditable]')).toBe(false)
})

test('losing focus or blurring the window while a key is held sends release and keeps the connection', async () => {
  const { conn } = await setup()
  goLive(conn())
  act(() => pane().focus())
  fireEvent.keyDown(pane(), { key: 'a', code: 'KeyA' })
  act(() => pane().blur())
  expect(inputs(conn()).at(-1)).toEqual(release)
  conn().sent.length = 0
  fireEvent.blur(window)
  expect(inputs(conn())).toEqual([release])
  expect(conn().closed).toBe(false)
})

test('pointer: presses, drags and releases; ignores a second finger and a pointer that enters already pressed', async () => {
  const { conn } = await setup()
  const at = (pointerId: number, clientX: number, buttons: number) => ({ pointerId, clientX, clientY: 50, buttons })
  const sent = (x: number, buttons: number) => ({ type: 'pointer', x, y: 0.5, buttons, clicks: 1 })
  // A press before the first picture is not sent.
  fireEvent.pointerDown(canvas(), at(1, 100, 1))
  goLive(conn())
  fireEvent.pointerMove(canvas(), at(1, 100, 1))
  fireEvent.pointerDown(canvas(), at(1, 100, 1))
  expect(document.activeElement).toBe(pane())
  fireEvent.pointerDown(canvas(), at(2, 20, 1))
  fireEvent.pointerMove(canvas(), at(2, 40, 1))
  fireEvent.pointerMove(canvas(), at(1, 150, 1))
  fireEvent.pointerUp(canvas(), at(1, 150, 0))
  await advance(45)
  expect(inputs(conn())).toEqual([sent(0.5, 0), sent(0.5, 1), sent(0.75, 1), sent(0.75, 0)])
  conn().sent.length = 0
  // If the window loses focus during a drag, treat it as released.
  fireEvent.pointerDown(canvas(), at(1, 20, 2))
  fireEvent.blur(window)
  fireEvent.pointerMove(canvas(), at(1, 40, 2))
  expect(inputs(conn())).toEqual([sent(0.1, 2), release, sent(0.2, 0)])
  conn().sent.length = 0
  fireEvent.pointerDown(canvas(), at(3, 150, 1))
  fireEvent.pointerCancel(canvas(), at(3, 150, 0))
  expect(inputs(conn())).toEqual([sent(0.75, 1), release])
})

test('sends the wheel without scrolling the page', async () => {
  const { conn } = await setup()
  goLive(conn())
  expect(fireEvent.wheel(canvas(), { deltaY: 12 })).toBe(false)
  expect(inputs(conn())).toEqual([{ type: 'wheel', dx: 0, dy: 12 }])
})

test('shortcut buttons leave no key held and return focus to the screen', async () => {
  const { conn } = await setup()
  const bar = within(screen.getByRole('toolbar'))
  const names = ['한/영', '앱 전환', 'Spotlight', 'Mission Control']
  expect(bar.getAllByRole('button').map((b) => b.textContent)).toEqual(names)
  const button = (name: string) => bar.getByRole('button', { name }) as HTMLButtonElement
  expect(button('한/영').disabled).toBe(true)
  goLive(conn())
  // Pressing the button does not move focus to it.
  expect(fireEvent.mouseDown(button('앱 전환'))).toBe(false)
  fireEvent.click(button('앱 전환'))
  expect(document.activeElement).toBe(pane())
  expect(inputs(conn())).toEqual([
    { type: 'key', code: 'MetaLeft', down: true, mods: 8 },
    { type: 'key', code: 'Tab', down: true, mods: 8 },
    { type: 'key', code: 'Tab', down: false, mods: 8 },
    { type: 'key', code: 'MetaLeft', down: false, mods: 0 },
  ])
})

test('view only sends acks but no input', async () => {
  const { conn, setActive } = await setup()
  goLive(conn(), { ...live, canControl: false })
  expect(state()).toBe('live')
  expect(
    screen.getByText(
      '보기만 돼요. 조작하려면 그 컴퓨터의 시스템 설정 > 개인정보 보호 및 보안 > 손쉬운 사용에서 krill Screen을 켜세요.',
    ),
  ).toBeTruthy()
  for (const b of within(screen.getByRole('toolbar')).getAllByRole('button'))
    expect((b as HTMLButtonElement).disabled).toBe(true)
  act(() => pane().focus())
  expect(screen.queryByText('입력이 이 컴퓨터로 가요')).toBeNull()
  fireEvent.keyDown(pane(), { key: 'a', code: 'KeyA' })
  fireEvent.pointerDown(canvas(), { pointerId: 1, clientX: 10, clientY: 10, buttons: 1 })
  fireEvent.wheel(canvas(), { deltaY: 30 })
  fireEvent.blur(window)
  setActive(false)
  expect(conn().sent).toEqual([{ type: 'ack', frames: 1 }])
})

test('on a phone, one finger presses and drags, with no shortcut buttons', async () => {
  const { conn } = await setup({ mobile: true })
  goLive(conn())
  expect(screen.queryByRole('button')).toBeNull()
  expect(pane()).toBeNull()
  expect(canvas().style.touchAction).toBe('none')
  fireEvent.pointerDown(canvas(), { pointerId: 5, clientX: 20, clientY: 50, buttons: 1 })
  fireEvent.pointerUp(canvas(), { pointerId: 5, clientX: 20, clientY: 50, buttons: 0 })
  expect(inputs(conn())).toEqual([
    { type: 'pointer', x: 0.1, y: 0.5, buttons: 1, clicks: 1 },
    { type: 'pointer', x: 0.1, y: 0.5, buttons: 0, clicks: 1 },
  ])
})

test('a fast drag and drop moves to the last position while pressed, then releases', async () => {
  const { conn } = await setup()
  goLive(conn())
  const at = (clientX: number, buttons: number) => ({ pointerId: 1, clientX, clientY: 50, buttons })
  fireEvent.pointerDown(canvas(), at(10, 1))
  fireEvent.pointerMove(canvas(), at(20, 1))
  fireEvent.pointerUp(canvas(), at(200, 0))
  expect(inputs(conn()).at(-1)).toMatchObject({ x: 1, buttons: 1 })
  await advance(45)
  expect(inputs(conn())).toEqual([
    { type: 'pointer', x: 0.05, y: 0.5, buttons: 1, clicks: 1 },
    { type: 'pointer', x: 0.1, y: 0.5, buttons: 1, clicks: 1 },
    { type: 'pointer', x: 1, y: 0.5, buttons: 1, clicks: 1 },
    { type: 'pointer', x: 1, y: 0.5, buttons: 0, clicks: 1 },
  ])
})

test('pressing the Korean/English button 40 times presses and releases Ctrl+Space in order every time', async () => {
  const { conn } = await setup()
  goLive(conn())
  const button = within(screen.getByRole('toolbar')).getByRole('button', { name: '한/영' })
  for (let i = 0; i < 40; i++) fireEvent.click(button)
  await advance(120)
  expect(inputs(conn())).toEqual(
    Array.from({ length: 40 }, () => [
      { type: 'key', code: 'Space', down: true, mods: 2 },
      { type: 'key', code: 'Space', down: false, mods: 0 },
    ]).flat(),
  )
})

test('the Korean/English button queues keys in order while the input source switches and drops the queue when focus is lost', async () => {
  const { conn } = await setup()
  goLive(conn())
  const press = () => fireEvent.click(screen.getByRole('button', { name: '한/영' }))
  press()
  expect(inputs(conn())).toHaveLength(2)
  press()
  fireEvent.keyDown(pane(), { key: 'a', code: 'KeyA' })
  fireEvent.keyUp(pane(), { key: 'a', code: 'KeyA' })
  await advance(150)
  expect(inputs(conn()).at(-1)).toMatchObject({ code: 'Space', down: false })
  await advance(60)
  expect(inputs(conn()).slice(-3)).toEqual([
    { type: 'key', code: 'Space', down: false, mods: 0 },
    { type: 'key', code: 'KeyA', down: true, mods: 0 },
    { type: 'key', code: 'KeyA', down: false, mods: 0 },
  ])
  press()
  fireEvent.keyDown(pane(), { key: 'b', code: 'KeyB' })
  fireEvent.blur(window)
  await advance(250)
  expect(inputs(conn()).at(-1)).toEqual(release)
})

test('a drag continues until release even if captured moves report buttons 0, and releases before the next click', async () => {
  const { conn } = await setup()
  goLive(conn())
  const at = (clientX: number, buttons: number) => ({ pointerId: 4, clientX, clientY: 50, buttons })
  fireEvent.pointerDown(canvas(), at(10, 1))
  fireEvent.lostPointerCapture(canvas(), at(100, 0))
  fireEvent.pointerMove(canvas(), at(150, 0))
  fireEvent.pointerUp(canvas(), at(150, 0))
  expect(inputs(conn()).at(-1)).toMatchObject({ x: 0.75, buttons: 1 })
  fireEvent.pointerDown(canvas(), at(100, 1))
  expect(inputs(conn()).slice(-2)).toMatchObject([
    { x: 0.75, buttons: 0 },
    { x: 0.5, buttons: 1 },
  ])
  fireEvent.pointerUp(canvas(), at(200, 0))
  fireEvent.blur(window)
  await advance(150)
  expect(inputs(conn()).at(-1)).toEqual(release)
})

test('releases the remote button when pointerup never arrives after capture is lost', async () => {
  const { conn } = await setup()
  goLive(conn())
  const at = { pointerId: 4, clientX: 10, clientY: 50, buttons: 1 }
  fireEvent.pointerDown(canvas(), at)
  fireEvent.lostPointerCapture(canvas(), at)
  await advance(110)
  expect(inputs(conn()).at(-1)).toEqual(release)
})
