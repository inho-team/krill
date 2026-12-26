import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import { App } from '../src/App.js'
import { createPitterStore } from '../src/api/store.js'
import { useCovered } from '../src/browser/cover.js'
import { panelLayoutFor } from '../src/chrome/panel-layout.js'
import { I18nProvider } from '../src/i18n/index.js'
import { connectedHost, fakeClient, sampleTree, summary } from './fake-client.js'

const initial = window.innerWidth
const setWidth = (w: number) =>
  act(() => {
    window.innerWidth = w
    window.dispatchEvent(new Event('resize'))
  })
afterEach(() => void (window.innerWidth = initial))

test.each([
  [641, 'drawer', 'drawer'],
  [899, 'drawer', 'drawer'],
  [900, 'docked', 'drawer'],
  [1159, 'docked', 'drawer'],
  [1160, 'docked', 'docked'],
])('폭 %i', (w, left, right) => expect(panelLayoutFor(w)).toEqual({ left, right }))

/** 가운데 칸이 가려졌는지 함께 본다(네이티브 브라우저 페이지를 떼는 기준). */
function Cover() {
  const ref = useRef<HTMLDivElement>(null)
  return (
    <div ref={ref} data-testid="cover">
      {String(useCovered(ref, true))}
    </div>
  )
}

async function rig(width = 820) {
  setWidth(width)
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  render(
    <I18nProvider lang="en">
      <App store={store} version="0" renderTab={() => null} />
      <Cover />
    </I18nProvider>,
  )
  await act(() => new Promise((r) => setTimeout(r, 0)))
  return { store, fake }
}
const openLeft = () => fireEvent.click(screen.getByRole('button', { name: 'Open left panel' }))
const settle = () => act(() => new Promise((r) => setTimeout(r, 0)))

test('서랍은 닫힌 채 시작하고 헤더 버튼으로 연다', async () => {
  await rig()
  expect(screen.queryByRole('dialog')).toBeNull()
  openLeft()
  expect(screen.getByRole('dialog', { name: 'Left panel' })).toBeTruthy()
  fireEvent.keyDown(window, { key: 'Escape' })
  fireEvent.click(screen.getByRole('button', { name: 'Open right panel' }))
  expect(screen.getByRole('dialog', { name: 'Right panel' })).toBeTruthy()
})

test('터미널을 열면 닫히고, 패널 안의 탭을 바꾸면 그대로다', async () => {
  const { store } = await rig()
  openLeft()
  fireEvent.click(screen.getByRole('button', { name: 'Bots' }))
  expect(screen.getByRole('dialog')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Channels' }))
  fireEvent.click(screen.getByRole('button', { name: /zsh/ }))
  expect(store.get().tabs).toHaveLength(1)
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('헤더의 Needs you로 세션을 열어도 닫힌다', async () => {
  const { store, fake } = await rig()
  const session = summary({ status: 'attention' })
  act(() => fake.emit({ v: 1, type: 'agents.changed', hostId: 'h1', sessions: [session], available: ['claude'] }))
  openLeft()
  fireEvent.click(screen.getByRole('button', { name: /^Needs you/ }))
  expect(store.get().tabs).toHaveLength(1)
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('탭 메뉴는 화면 오른쪽 끝을 넘지 않는다', async () => {
  const { store } = await rig()
  act(() => store.attachTerminal('h1', 'term-1', 'zsh'))
  const width = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(180)
  fireEvent.contextMenu(screen.getByRole('tab', { name: /zsh/ }), { clientX: 750, clientY: 60 })
  expect(screen.getByRole('menu').style.left).toBe('632px')
  width.mockRestore()
})

test('이미 보던 터미널을 다시 눌러도 닫힌다', async () => {
  const { store } = await rig()
  act(() => store.attachTerminal('h1', 'term-1', 'zsh'))
  openLeft()
  const dialog = screen.getByRole('dialog')
  fireEvent.click([...dialog.querySelectorAll('button')].find((b) => /zsh/.test(b.textContent ?? ''))!)
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('바깥과 Escape로 닫힌다', async () => {
  await rig()
  openLeft()
  fireEvent.click(document.querySelector('[data-drawer-backdrop]')!)
  expect(screen.queryByRole('dialog')).toBeNull()
  openLeft()
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('연 채 넓어지면 막이 사라지고 패널은 제자리에 보인다', async () => {
  await rig()
  openLeft()
  setWidth(1440)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(document.querySelector('[data-drawer-backdrop]')).toBeNull()
  expect(document.querySelector('aside[data-region="left"]')).toBeTruthy()
  expect(document.querySelector('aside[data-region="right"]')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Open left panel' })).toBeNull()
  // 다시 좁아져도 저절로 열리지 않는다.
  setWidth(820)
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('서랍이 열리면 네이티브 페이지를 떼도록 가려짐으로 본다', async () => {
  await rig()
  expect(screen.getByTestId('cover').textContent).toBe('false')
  openLeft()
  await settle()
  expect(screen.getByTestId('cover').textContent).toBe('true')
})

test('서랍 위 대화 상자가 떠 있으면 Escape가 서랍을 닫지 않는다', async () => {
  await rig()
  openLeft()
  fireEvent.click(screen.getByRole('button', { name: 'Add space' }))
  expect(screen.getAllByRole('dialog')).toHaveLength(2)
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(screen.getByRole('dialog', { name: 'Left panel' })).toBeTruthy()
})

test('일반 폴더에서는 Git과 PR을 숨기고 파일만 읽는다', async () => {
  setWidth(1440)
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: [{ ...sampleTree[0]!, folderOnly: true }] } })
  const store = createPitterStore(fake.client)
  render(
    <I18nProvider lang="en">
      <App store={store} version="0" renderTab={() => null} />
    </I18nProvider>,
  )
  await settle()
  act(() => store.selectWorktree({ hostId: 'h1', worktreeId: 'wt-main' }))
  await settle()
  expect(screen.queryByRole('tab', { name: /^Git|^Checks/ })).toBeNull()
  expect(fake.reads).toContain('list:')
  expect(fake.reads.some((r) => r.startsWith('status:'))).toBe(false)
})

test('다른 워크트리를 선택하면 열린 파일 쓰기 창이 닫힌다', async () => {
  const { store } = await rig(1440)
  act(() => store.selectWorktree({ hostId: 'h1', worktreeId: 'wt-main' }))
  await settle()
  fireEvent.click(screen.getByRole('button', { name: /^New file/i }))
  expect(screen.getByRole('dialog')).toBeTruthy()
  act(() => store.selectWorktree({ hostId: 'h1', worktreeId: 'wt-tabs' }))
  await settle()
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('버전은 앱에서만 왼쪽 위에 보인다', async () => {
  await rig(1440)
  expect(screen.getByRole('img', { name: 'Pitter' })).toBeTruthy()
  expect(document.querySelector('[data-app-version]')).toBeNull()
  cleanup()
  vi.stubGlobal('pitter', { appVersion: '0' })
  await rig(1440)
  expect(document.querySelector('[data-app-version]')?.textContent).toBe('v0')
  vi.unstubAllGlobals()
})

test('묻는 창(alertdialog)이 뜨면 자리가 겹치지 않아도 페이지를 뗀다', async () => {
  const { rerender } = render(<Cover />)
  expect(screen.getByTestId('cover').textContent).toBe('false')
  rerender(
    <>
      <Cover />
      <div role="alertdialog" aria-modal="true" />
    </>,
  )
  await vi.waitFor(() => expect(screen.getByTestId('cover').textContent).toBe('true'))
})
