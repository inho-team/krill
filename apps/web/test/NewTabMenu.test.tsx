import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { App } from '../src/App.js'
import { createPitterStore } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'
import { NewTabMenu } from '../src/terminal/NewTabMenu.js'
import { installBridge, removeBridge } from './browser-bridge.js'
import { connectedHost, fakeClient, sampleTree, summary } from './fake-client.js'

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))

test('only Terminal item is enabled', () => {
  render(
    <I18nProvider lang="en">
      <NewTabMenu onTerminal={() => {}} />
    </I18nProvider>,
  )
  const items = screen.getAllByRole('menuitem')
  expect(
    items
      .filter((i) => !i.hasAttribute('disabled') && i.getAttribute('aria-disabled') !== 'true')
      .map((i) => i.textContent),
  ).toEqual([expect.stringContaining('Terminal')])
  expect(items.length).toBeGreaterThan(1)
})

test('shows the work views and reports the chosen one', () => {
  const onView = vi.fn()
  render(
    <I18nProvider lang="ko">
      <NewTabMenu onTerminal={() => {}} onView={onView} />
    </I18nProvider>,
  )
  for (const name of ['작업 현장', '칸반 보드', '일정', '메일', '영상', '지식'])
    fireEvent.click(screen.getByRole('menuitem', { name }))
  expect(onView.mock.calls.flat()).toEqual(['work', 'board', 'calendar', 'mail', 'videos', 'knowledge'])
})

test('menu closes and new tab becomes active', async () => {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  render(
    <I18nProvider lang="en">
      <App store={store} version="0" renderTab={(tab) => <div data-testid={`body-${tab.id}`} />} />
    </I18nProvider>,
  )
  await flush()
  store.attachTerminal('h1', 'term-1', 'zsh')
  await flush()
  store.selectWorktree({ hostId: 'h1', worktreeId: 'wt-tabs' })
  await flush()
  fireEvent.click(screen.getByRole('button', { name: 'New tab' }))
  fireEvent.click(screen.getByRole('menuitem', { name: /Terminal/ }))
  expect(screen.queryByRole('menu')).toBeNull()
  const open = fake.sent.find((m) => m.type === 'terminal.open') as { reqId: string; worktreeId: string }
  expect(open.worktreeId).toBe('wt-tabs')
  await act(async () => {
    fake.emit({ v: 1, type: 'terminal.opened', reqId: open.reqId, hostId: 'h1', terminalId: 'term-9' })
  })
  await flush()
  const s = store.get()
  expect(s.tabs).toHaveLength(2)
  expect(s.activeTabId).toBe(s.tabs[1]!.id)
  const centerTabs = [...document.querySelectorAll('[data-tab] [role="tab"]')]
  expect(centerTabs.map((e) => e.getAttribute('aria-selected'))).toEqual(['false', 'true'])
})

test('start agent opens an agent tab on the selected worktree', async () => {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  render(
    <I18nProvider lang="en">
      <App store={store} version="0" renderTab={() => null} />
    </I18nProvider>,
  )
  await flush()
  await act(async () => {
    fake.emit({ v: 1, type: 'agents.changed', hostId: 'h1', sessions: [], available: ['codex', 'claude', 'opencode'] })
  })
  store.selectWorktree({ hostId: 'h1', worktreeId: 'wt-tabs' })
  await flush()
  fireEvent.click(screen.getByRole('button', { name: 'New tab' }))
  const names = screen.getAllByRole('menuitem').map((i) => i.textContent)
  expect(names).toEqual(
    expect.arrayContaining([expect.stringContaining('Claude Code'), expect.stringContaining('Codex')]),
  )
  expect(names.some((n) => n?.includes('Gemini'))).toBe(false)
  fireEvent.click(screen.getByRole('menuitem', { name: /Codex/ }))
  expect(store.get().tabs[0]).toMatchObject({ kind: 'agent', agent: 'codex', worktreeId: 'wt-tabs' })
  expect(screen.queryByRole('menu')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'New tab' }))
  fireEvent.click(screen.getByRole('menuitem', { name: /opencode/i }))
  expect(store.get().tabs[1]).toMatchObject({ kind: 'agent', agent: 'opencode', worktreeId: 'wt-tabs' })
  expect(screen.queryByRole('menu')).toBeNull()
})

test('Browser는 데스크톱 앱에서만 켜지고 새 탭을 연다', async () => {
  const open = async () => {
    const fake = fakeClient({ hosts: [connectedHost()] })
    const r = render(
      <I18nProvider lang="en">
        <App store={createPitterStore(fake.client)} version="0" renderTab={() => null} />
      </I18nProvider>,
    )
    await flush()
    fireEvent.click(screen.getByRole('button', { name: 'New tab' }))
    const item = screen.getByRole('menuitem', { name: /Browser/ }) as HTMLButtonElement
    return { fake, item, r }
  }
  const web = await open()
  expect(web.item.disabled).toBe(true)
  expect(web.item.title).toMatch(/Mac/)
  web.r.unmount()
  installBridge()
  const desktop = await open()
  await act(async () => fireEvent.click(desktop.item))
  expect(desktop.fake.browserCalls).toEqual(['open about:blank'])
  expect(screen.queryByRole('menu')).toBeNull()
  removeBridge()
})

test('메뉴에서 워크트리를 고르고 에이전트를 시작한다', async () => {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  render(
    <I18nProvider lang="ko">
      <App store={store} version="0" renderTab={() => null} />
    </I18nProvider>,
  )
  await flush()
  await act(async () => {
    fake.emit({ v: 1, type: 'agents.changed', hostId: 'h1', sessions: [], available: ['claude'] })
  })
  fireEvent.click(screen.getByRole('button', { name: '새 탭' }))
  // 워크트리를 고르기 전에는 에이전트가 없다고 하지 않는다.
  expect(screen.queryByText(/에이전트가 없어요/)).toBeNull()
  expect(screen.queryByRole('menuitem', { name: /Claude Code/ })).toBeNull()
  const pick = screen.getByLabelText<HTMLSelectElement>('에이전트를 시작할 워크트리')
  fireEvent.change(pick, { target: { value: JSON.stringify(['h1', 'wt-tabs']) } })
  fireEvent.click(screen.getByRole('menuitem', { name: /Claude Code/ }))
  expect(store.get().tabs[0]).toMatchObject({ kind: 'agent', agent: 'claude', worktreeId: 'wt-tabs' })
})

test('기다리는 채팅도 최근 순으로 보이고, 많으면 찾는다', () => {
  const chats = ['가', '나', '다', '라', '마', '바사'].map((title, i) => summary({ sessionId: `s${i}`, title }))
  const attached: string[] = []
  render(
    <I18nProvider lang="ko">
      <NewTabMenu onTerminal={() => {}} chats={chats} onAttach={(s) => attached.push(s.sessionId)} />
    </I18nProvider>,
  )
  expect(screen.queryByRole('menuitem', { name: /바사/ })).toBeNull()
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '바' } })
  expect(screen.queryByRole('menuitem', { name: /^가/ })).toBeNull()
  fireEvent.click(screen.getByRole('menuitem', { name: /바사/ }))
  expect(attached).toEqual(['s5'])
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '없는 이름' } })
  expect(screen.getByText('맞는 채팅이 없어요')).toBeTruthy()
})
