import type { Scene } from '@pitter/protocol'
import type { SceneFrameMessage } from '@pitter/scene'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { createPitterStore, type SceneTab } from '../src/api/store.js'
import { TabRow } from '../src/chrome/TabRow.js'
import { I18nProvider } from '../src/i18n/index.js'
import { ScenePane } from '../src/scene/ScenePane.js'
import { fakeClient } from './fake-client.js'

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))
const scene = (name: string, ...ns: number[]): Scene => ({
  name,
  versions: ns.map((n) => ({ n, hash: `${n}`, title: `${name} ${n}`, files: 1, bytes: 1, at: n })),
  createdAt: 1,
})
const push = (fake: ReturnType<typeof fakeClient>, ...scenes: Scene[]) =>
  act(() => fake.emit({ v: 1, type: 'scenes.changed', available: true, scenes }))

function setup(...scenes: Scene[]) {
  const fake = fakeClient()
  const store = createPitterStore(fake.client)
  store.start()
  push(fake, ...scenes)
  return { fake, store }
}
const sceneTabs = (store: ReturnType<typeof createPitterStore>) =>
  store.get().tabs.filter((t): t is SceneTab => t.kind === 'scene')

test('처음 받은 목록은 탭을 열지 않고, 새 장면과 새 판은 보던 탭을 두고 뒤에 연다', () => {
  const { fake, store } = setup(scene('old', 1))
  expect(store.get().scenesReady).toBe(true)
  expect(sceneTabs(store)).toEqual([])
  store.openScene(undefined, '목록')
  push(fake, scene('snow', 1), scene('old', 1))
  expect(store.get().activeTabId).toBe('scenes')
  expect(sceneTabs(store).at(-1)).toMatchObject({ name: 'snow', title: 'snow 1', fresh: true })
  store.openScene('snow')
  expect(sceneTabs(store).at(-1)!.fresh).toBe(false)
  // 보고 있는 장면의 새 판에는 새 표시를 하지 않는다.
  push(fake, scene('snow', 1, 2), scene('old', 1))
  expect(sceneTabs(store).filter((t) => t.name)).toMatchObject([{ title: 'snow 2', fresh: false }])
})

test('지운 장면의 탭을 닫는다', () => {
  const { fake, store } = setup(scene('snow', 1), scene('old', 1))
  store.openScene('old')
  store.openScene('snow')
  push(fake, scene('old', 1))
  expect(sceneTabs(store).map((t) => t.name)).toEqual(['old'])
  expect(store.get().activeTabId).toBe('scene-old')
})

test('새 판이 와도 탭에 단 고정과 색은 남는다', () => {
  const { fake, store } = setup(scene('snow', 1))
  store.openScene('snow')
  store.pinTab('scene-snow', true)
  store.colorTab('scene-snow', '#3b82f6')
  push(fake, scene('snow', 1, 2))
  expect(sceneTabs(store)).toMatchObject([{ title: 'snow 2', pinned: true, color: '#3b82f6' }])
})

test('닫은 장면 탭을 새 제목으로 되살리고, 지운 장면은 건너뛴다', async () => {
  const { fake, store } = setup(scene('snow', 1), scene('old', 1))
  for (const name of ['snow', 'old']) {
    store.openScene(name)
    store.requestClose(`scene-${name}`)
  }
  expect(sceneTabs(store)).toEqual([])
  // 닫아 둔 사이 old는 지워지고 snow는 새 판이 됐다. 새 판이 연 탭은 다시 닫는다.
  push(fake, scene('snow', 1, 2))
  store.requestClose('scene-snow')
  expect(await store.reopenTab()).toBe(true)
  expect(sceneTabs(store)).toMatchObject([{ name: 'snow', title: 'snow 2', fresh: false }])
  expect(await store.reopenTab()).toBe(false)
})

test('탭에 새 장면 표시를 보인다', () => {
  render(
    <I18nProvider lang="ko">
      <TabRow
        tabs={[{ id: 'a', kind: 'scene', name: 'a', title: '판교', fresh: true }]}
        activeTabId={undefined}
        onActivate={() => {}}
        onClose={() => {}}
        onNewTab={() => {}}
        menu={null}
      />
    </I18nProvider>,
  )
  expect(within(screen.getByRole('tab', { name: /판교/ })).getByRole('img', { name: '새 장면' })).toBeTruthy()
})

const VIEW = { x: 1, y: 2, z: 3, yaw: 0.5, pitch: 0, drone: false }
function show(t: ReturnType<typeof setup>, name?: string) {
  t.store.openScene(name, '목록')
  const ui = (active: boolean) => {
    const tab = t.store.get().tabs.find((x): x is SceneTab => x.kind === 'scene' && x.name === name)!
    return (
      <I18nProvider lang="ko">
        <ScenePane store={t.store} tab={tab} active={active} />
      </I18nProvider>
    )
  }
  const { rerender } = render(ui(true))
  return { active: (on: boolean) => rerender(ui(on)) }
}
const frames = () => [...document.querySelectorAll('iframe')]
const front = () => frames().filter((f) => f.dataset.front === 'true')
/** 틀이 부모에게 보낸 것처럼 한다. 틀이 받은 말은 heard에 모인다. */
function say(f: HTMLIFrameElement, m: SceneFrameMessage) {
  act(() => {
    window.dispatchEvent(new MessageEvent('message', { source: f.contentWindow, data: { pitterScene: m } }))
  })
}
const heard = (f: HTMLIFrameElement) => vi.spyOn(f.contentWindow!, 'postMessage')

test('틀은 allow-scripts만 갖고, 준비되면 보인다. 다른 창의 말은 듣지 않는다', async () => {
  const t = setup(scene('snow', 1))
  show(t, 'snow')
  await flush()
  const [f] = frames()
  expect(f!.getAttribute('sandbox')).toBe('allow-scripts')
  expect(f!.srcdoc).toContain("default-src 'none'")
  const post = heard(f!)
  act(() => {
    window.dispatchEvent(new MessageEvent('message', { source: window, data: { pitterScene: { kind: 'ready' } } }))
  })
  expect(front()).toEqual([])
  say(f!, { kind: 'loaded' })
  expect(post).toHaveBeenCalledWith(
    { pitterScene: { kind: 'start', payload: expect.objectContaining({ kit: 'kit', lang: 'ko' }) } },
    '*',
  )
  say(f!, { kind: 'ready' })
  expect(front()).toEqual([f])
  say(f!, { kind: 'stats', fps: 59.6, view: VIEW })
  expect(screen.getByText('60fps')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '처음 위치' }))
  expect(post).toHaveBeenLastCalledWith({ pitterScene: { kind: 'home' } }, '*')
  say(f!, { kind: 'leave' })
  expect(document.activeElement).toBe(document.querySelector('.scene-pane'))
})

test('새 판은 뒤에서 준비해 보던 자리로 바꿔 넣고, 실패하면 보던 판을 둔다', async () => {
  const t = setup(scene('snow', 1))
  show(t, 'snow')
  await flush()
  const [one] = frames()
  say(one!, { kind: 'loaded' })
  say(one!, { kind: 'ready' })
  say(one!, { kind: 'stats', fps: 60, view: VIEW })
  push(t.fake, scene('snow', 1, 2))
  await flush()
  expect(front()).toEqual([one])
  const two = frames().find((f) => f !== one)!
  const post = heard(two)
  say(two, { kind: 'loaded' })
  expect(post.mock.calls[0]![0]).toMatchObject({ pitterScene: { payload: { view: VIEW } } })
  say(one!, { kind: 'stats', fps: 60, view: { ...VIEW, x: 9 } })
  say(two, { kind: 'ready' })
  expect(post).toHaveBeenCalledWith({ pitterScene: { kind: 'view', view: { ...VIEW, x: 9 } } }, '*')
  expect(frames()).toEqual([two])

  push(t.fake, scene('snow', 1, 2, 3))
  await flush()
  const three = frames().find((f) => f !== two)!
  say(three, { kind: 'error', message: '<b>x is not defined</b>' })
  expect(frames()).toEqual([two])
  expect(screen.getByRole('alert').textContent).toContain('3판을 실행하지 못해')
  expect(screen.getByText('<b>x is not defined</b>')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '다시 열기' }))
  await flush()
  expect(frames()).toHaveLength(2)
  expect(t.fake.sceneCalls.filter((c) => c === 'load:snow:3')).toHaveLength(2)
})

test('지난 판을 고르면 그 판을 받는다', async () => {
  const t = setup(scene('snow', 1, 2))
  show(t, 'snow')
  await flush()
  fireEvent.change(screen.getByRole('combobox', { name: '판 고르기' }), { target: { value: '1' } })
  await flush()
  expect(t.fake.sceneCalls).toEqual(['load:snow:2', 'load:snow:1'])
  expect(frames()).toHaveLength(1)
})

test('숨은 탭은 그리기를 멈추고 새 판도 받지 않으며, 5분 뒤 틀을 내렸다가 다시 볼 때 그 자리로 연다', async () => {
  const t = setup(scene('snow', 1))
  const pane = show(t, 'snow')
  await flush()
  const [f] = frames()
  const post = heard(f!)
  say(f!, { kind: 'loaded' })
  say(f!, { kind: 'ready' })
  say(f!, { kind: 'stats', fps: 60, view: VIEW })
  vi.useFakeTimers()
  try {
    pane.active(false)
    expect(post).toHaveBeenLastCalledWith({ pitterScene: { kind: 'active', on: false } }, '*')
    push(t.fake, scene('snow', 1, 2))
    expect(t.fake.sceneCalls).toEqual(['load:snow:1'])
    act(() => vi.advanceTimersByTime(5 * 60_000))
    expect(frames()).toEqual([])
  } finally {
    vi.useRealTimers()
  }
  pane.active(true)
  await flush()
  const again = heard(frames()[0]!)
  say(frames()[0]!, { kind: 'loaded' })
  expect(again.mock.calls[0]![0]).toMatchObject({ pitterScene: { payload: { view: VIEW } } })
})

test('첫 화면이 나오지 않으면 틀을 내리고 알린다', async () => {
  const t = setup(scene('snow', 1))
  vi.useFakeTimers()
  try {
    show(t, 'snow')
    await act(() => vi.advanceTimersByTimeAsync(1))
    expect(frames()).toHaveLength(1)
    act(() => vi.advanceTimersByTime(15_000))
    expect(frames()).toEqual([])
    expect(screen.getByRole('alert').textContent).toContain('장면이 응답하지 않습니다.')
  } finally {
    vi.useRealTimers()
  }
})

test('목록에서 열고, 한 번 더 확인한 뒤 지운다', async () => {
  const t = setup(scene('snow', 1), scene('old', 1))
  show(t)
  fireEvent.click(screen.getByRole('button', { name: 'snow 1 지우기' }))
  expect(t.fake.sceneCalls).toEqual([])
  fireEvent.click(screen.getByRole('button', { name: '모든 판 지우기' }))
  await flush()
  expect(t.fake.sceneCalls).toEqual(['remove:snow'])
  expect(screen.getByText(/아직 만든 장면이 없습니다/)).toBeTruthy()
})
