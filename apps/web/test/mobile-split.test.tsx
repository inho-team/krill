import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, test } from 'vitest'
import { createPitterStore, shownPane, type TerminalTab } from '../src/api/store.js'
import { tabMenuItems } from '../src/chrome/tab-menu.js'
import { I18nProvider } from '../src/i18n/index.js'
import { SessionScreen } from '../src/mobile/SessionScreen.js'
import { connectedHost, fakeClient, sampleTree, summary } from './fake-client.js'

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))

async function rig() {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  store.start()
  await flush()
  act(() => store.attachTerminal('h1', 'term-1', 'zsh'))
  render(
    <I18nProvider lang="en">
      <SessionScreen
        store={store}
        onBack={() => {}}
        onNewTab={() => {}}
        renderTab={(tab) =>
          tab.kind === 'terminal' ? <div data-terminal={shownPane(tab)?.terminalId} /> : <div>{tab.kind}</div>
        }
      />
    </I18nProvider>,
  )
  return { fake, store }
}
type Rig = Awaited<ReturnType<typeof rig>>
const shown = () => [...document.querySelectorAll('[data-terminal]')].map((e) => e.getAttribute('data-terminal'))
const openMore = () => fireEvent.click(screen.getByRole('button', { name: 'More' }))
const more = (item: string) => {
  openMore()
  fireEvent.click(screen.getByRole('menuitem', { name: item }))
}
/** ⋮에서 나누고 서버가 새 터미널을 열어 준다. */
async function split({ fake }: Rig, terminalId: string) {
  more('Split right')
  const open = fake.sent.filter((m) => m.type === 'terminal.open').at(-1) as { reqId: string; worktreeId: string }
  expect(open.worktreeId).toBe('wt-main')
  act(() => fake.emit({ v: 1, type: 'terminal.opened', reqId: open.reqId, hostId: 'h1', terminalId }))
  await flush()
}
const panes = () => screen.queryAllByRole('button', { name: /^Pane \d/ })

test('칸이 하나면 칸 줄이 없고, 나누면 생기며 새 칸을 보인다', async () => {
  const r = await rig()
  expect(panes()).toHaveLength(0)
  await split(r, 'term-2')
  expect(panes()).toHaveLength(2)
  expect(shown()).toEqual(['term-2'])
})

test('칸을 고르면 그 터미널만 그린다', async () => {
  const r = await rig()
  await split(r, 'term-2')
  fireEvent.click(panes()[0]!)
  expect(shown()).toEqual(['term-1'])
  expect(panes()[0]!.getAttribute('aria-pressed')).toBe('true')
})

test('터미널 끝내기는 보고 있는 칸을 끝내고, 남은 칸을 보인다', async () => {
  const r = await rig()
  await split(r, 'term-2')
  fireEvent.click(panes()[0]!)
  more('Close terminal')
  await waitFor(() =>
    expect(r.fake.sent.filter((m) => m.type === 'terminal.close')).toMatchObject([{ terminalId: 'term-1' }]),
  )
  expect(shown()).toEqual(['term-2'])
  expect(panes()).toHaveLength(0)
})

test('목록에서 나뉜 칸의 터미널을 열면 그 칸을 보인다', async () => {
  const r = await rig()
  await split(r, 'term-2')
  act(() => r.store.attachTerminal('h1', 'term-1', 'zsh'))
  expect(r.store.get().tabs).toHaveLength(1)
  expect(shown()).toEqual(['term-1'])
})

test('에이전트 탭의 ⋮에도 데스크톱과 같은 항목이 있다', async () => {
  const { fake, store } = await rig()
  act(() => fake.emit({ v: 1, type: 'agents.changed', hostId: 'h1', sessions: [summary()], available: ['claude'] }))
  act(() => store.attachAgent('h1', 's1'))
  openMore()
  const items = screen.getAllByRole('menuitem').map((e) => e.textContent)
  expect(items).toEqual(['Open in terminal', 'Close session', 'Close tab'])
})

test('데스크톱 메뉴는 칸을 주지 않으면 마지막 칸을 끝낸다', async () => {
  const r = await rig()
  await split(r, 'term-2')
  fireEvent.click(panes()[0]!)
  act(() => tabMenuItems(r.store, r.store.get().tabs[0] as TerminalTab, (k) => k)[0]!.run())
  await waitFor(() =>
    expect(r.fake.sent.filter((m) => m.type === 'terminal.close')).toMatchObject([{ terminalId: 'term-2' }]),
  )
})
