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

test('the first list opens no tab; new scenes and versions open behind the tab being viewed', () => {
  const { fake, store } = setup(scene('old', 1))
  expect(store.get().scenesReady).toBe(true)
  expect(sceneTabs(store)).toEqual([])
  store.openScene(undefined, '목록')
  push(fake, scene('snow', 1), scene('old', 1))
  expect(store.get().activeTabId).toBe('scenes')
  expect(sceneTabs(store).at(-1)).toMatchObject({ name: 'snow', title: 'snow 1', fresh: true })
  store.openScene('snow')
  expect(sceneTabs(store).at(-1)!.fresh).toBe(false)
  // A new version of the scene being viewed gets no new mark.
  push(fake, scene('snow', 1, 2), scene('old', 1))
  expect(sceneTabs(store).filter((t) => t.name)).toMatchObject([{ title: 'snow 2', fresh: false }])
})

test('closes the tab of a deleted scene', () => {
  const { fake, store } = setup(scene('snow', 1), scene('old', 1))
  store.openScene('old')
  store.openScene('snow')
  push(fake, scene('old', 1))
  expect(sceneTabs(store).map((t) => t.name)).toEqual(['old'])
  expect(store.get().activeTabId).toBe('scene-old')
})

test('pins and colors on the tab stay when a new version arrives', () => {
  const { fake, store } = setup(scene('snow', 1))
  store.openScene('snow')
  store.pinTab('scene-snow', true)
  store.colorTab('scene-snow', '#3b82f6')
  push(fake, scene('snow', 1, 2))
  expect(sceneTabs(store)).toMatchObject([{ title: 'snow 2', pinned: true, color: '#3b82f6' }])
})

test('restores a closed scene tab with its new title, and skips deleted scenes', async () => {
  const { fake, store } = setup(scene('snow', 1), scene('old', 1))
  for (const name of ['snow', 'old']) {
    store.openScene(name)
    store.requestClose(`scene-${name}`)
  }
  expect(sceneTabs(store)).toEqual([])
  // While closed, old was deleted and snow got a new version. The tab opened by the new version is closed again.
  push(fake, scene('snow', 1, 2))
  store.requestClose('scene-snow')
  expect(await store.reopenTab()).toBe(true)
  expect(sceneTabs(store)).toMatchObject([{ name: 'snow', title: 'snow 2', fresh: false }])
  expect(await store.reopenTab()).toBe(false)
})

test('marks new scenes on the tab', () => {
  render(
    <I18nProvider lang="ko">
      <TabRow
        tabs={[{ id: 'a', kind: 'scene', name: 'a', title: 'Pangyo', fresh: true }]}
        activeTabId={undefined}
        onActivate={() => {}}
        onClose={() => {}}
        onNewTab={() => {}}
        menu={null}
      />
    </I18nProvider>,
  )
  expect(within(screen.getByRole('tab', { name: /Pangyo/ })).getByRole('img', { name: '새 장면' })).toBeTruthy()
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
/** Acts as if the frame sent it to its parent. What the frame received gathers in heard. */
function say(f: HTMLIFrameElement, m: SceneFrameMessage) {
  act(() => {
    window.dispatchEvent(new MessageEvent('message', { source: f.contentWindow, data: { pitterScene: m } }))
  })
}
const heard = (f: HTMLIFrameElement) => vi.spyOn(f.contentWindow!, 'postMessage')

test('the frame has only allow-scripts and is shown once ready; messages from other windows are not heard', async () => {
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

test('a new version is prepared behind and swapped in at the viewed position, and on failure the current one stays', async () => {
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

test('choosing an earlier version fetches it', async () => {
  const t = setup(scene('snow', 1, 2))
  show(t, 'snow')
  await flush()
  fireEvent.change(screen.getByRole('combobox', { name: '판 고르기' }), { target: { value: '1' } })
  await flush()
  expect(t.fake.sceneCalls).toEqual(['load:snow:2', 'load:snow:1'])
  expect(frames()).toHaveLength(1)
})

test('a hidden tab stops drawing and fetches no new versions, unloads the frame after 5 minutes, and reopens at the same position', async () => {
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

test('if the first picture does not appear, unloads the frame and says so', async () => {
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

test('opens from the list, and deletes after one more confirmation', async () => {
  const t = setup(scene('snow', 1), scene('old', 1))
  show(t)
  fireEvent.click(screen.getByRole('button', { name: 'snow 1 지우기' }))
  expect(t.fake.sceneCalls).toEqual([])
  fireEvent.click(screen.getByRole('button', { name: '모든 판 지우기' }))
  await flush()
  expect(t.fake.sceneCalls).toEqual(['remove:snow'])
  expect(screen.getByText(/아직 만든 장면이 없습니다/)).toBeTruthy()
})
