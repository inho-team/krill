import { beforeEach, expect, test } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { TreeRepo } from '@pitter/protocol'
import { createPitterStore, type Pane } from '../src/api/store.js'
import { asksBefore, setAsksBefore } from '../src/chrome/close-prompts.js'
import { TabRow } from '../src/chrome/TabRow.js'
import { ContextMenu } from '../src/chrome/ContextMenu.js'
import { EndTerminalGuard } from '../src/terminal/EndTerminalGuard.js'
import { connectedHost, fakeClient } from './fake-client.js'

const tree = (...ids: string[]): TreeRepo[] => [
  {
    id: 'r',
    name: 'krill',
    worktrees: [
      { id: 'wt', branch: 'main', isMain: true, displayName: 'main', terminals: ids.map((id) => ({ id, title: id })) },
    ],
  },
]
const flush = () => new Promise((r) => setTimeout(r, 0))
const pane = (terminalId: string): Pane => ({ hostId: 'h1', terminalId, title: '', worktreeId: 'wt' })

async function setup(storage?: Storage) {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: tree('a', 'b', 'c') } })
  const store = createPitterStore(fake.client, storage)
  store.start()
  await flush()
  const open = (id: string) => {
    store.attachTerminal('h1', id, id, 'wt')
    return store.get().activeTabId!
  }
  const names = () =>
    store.get().tabs.map((t) => (t.kind === 'terminal' ? t.panes[0]!.terminalId : t.kind) + (t.pinned ? '*' : ''))
  return { fake, store, open, names }
}
beforeEach(() => {
  cleanup()
  localStorage.clear()
  setAsksBefore('pinned', true)
  setAsksBefore('running', true)
})

test('pinned tabs gather at the front and cannot be dragged across that boundary', async () => {
  const { store, open, names } = await setup()
  const [a, b, c] = [open('a'), open('b'), open('c')]
  store.pinTab(c, true)
  expect(names()).toEqual(['c*', 'a', 'b'])
  store.pinTab(b, true)
  expect(names()).toEqual(['c*', 'b*', 'a'])
  store.moveTab(a, c, false)
  expect(names()).toEqual(['c*', 'b*', 'a'])
  store.moveTab(b, c, false)
  expect(names()).toEqual(['b*', 'c*', 'a'])
  store.pinTab(b, false)
  expect(names()).toEqual(['c*', 'b', 'a'])
})

test('closing several tabs keeps the pinned ones, and closing a single pinned tab asks first', async () => {
  const { store, open, names } = await setup()
  const [a, b, c] = [open('a'), open('b'), open('c')]
  store.pinTab(a, true)
  store.closeTabs([a, b])
  expect(names()).toEqual(['a*', 'c'])
  store.requestClose(c)
  expect(names()).toEqual(['a*'])
  store.requestClose(a)
  expect(names()).toEqual(['a*'])
  store.answerPinned(false)
  expect(names()).toEqual(['a*'])
  store.requestClose(a)
  store.answerPinned(true)
  expect(names()).toEqual([])
  await store.reopenTab()
  expect(names()).toEqual(['a*'])
})

test('ending the terminal of a pinned tab asks only about the pin, and ends at once if asking is turned off', async () => {
  const { fake, store, open } = await setup()
  const a = open('a')
  store.pinTab(a, true)
  const closes = () => fake.sent.filter((m) => m.type === 'terminal.close').length
  render(<EndTerminalGuard store={store} />)
  await store.endTerminal(pane('a'))
  expect(await screen.findByRole('dialog')).toBeTruthy()
  expect(store.get().ending).toBeUndefined()
  fireEvent.click(screen.getByRole('checkbox'))
  const buttons = screen.getAllByRole('button')
  fireEvent.click(buttons.at(-1)!)
  expect(closes()).toBe(1)
  expect(asksBefore('pinned')).toBe(false)
  store.pinTab(open('b'), true)
  setAsksBefore('running', false)
  await store.endTerminal(pane('b'))
  expect(closes()).toBe(2)
})

test('pins and colors survive a restart, and those of closed tabs are not kept', async () => {
  const first = await setup(localStorage)
  const [, b, c] = [first.open('a'), first.open('b'), first.open('c')]
  first.store.pinTab(c, true)
  first.store.colorTab(b, '#ef4444')
  first.store.pinTab(b, true)
  expect(first.names()).toEqual(['c*', 'b*', 'a'])
  const second = await setup(localStorage)
  expect(second.names()).toEqual(['c*', 'b*', 'a'])
  expect(second.store.get().tabs[1]!.color).toBe('#ef4444')
  second.store.closeTab(second.store.get().tabs[0]!.id)
  const third = await setup(localStorage)
  expect(third.names()).toEqual(['b*', 'a'])
  third.open('c')
  expect(third.names()).toEqual(['b*', 'a', 'c'])
})

test('drops saved marks that are corrupted', async () => {
  localStorage.setItem(
    'pitter.tabs.marks.v1',
    JSON.stringify([['t|h1|a', { color: 'url(x)' }], ['t|h1|b', { pinned: 1 }], 3, ['t|h1|c', { pinned: true }]]),
  )
  const { open, names, store } = await setup(localStorage)
  open('a')
  open('b')
  open('c')
  expect(names()).toEqual(['c*', 'a', 'b'])
  expect(store.get().tabs[1]!.color).toBeUndefined()
})

test('the middle button does not close a pinned tab, and its color shows as a dot', async () => {
  const { store, open } = await setup()
  const [a, b] = [open('a'), open('b')]
  store.pinTab(a, true)
  store.colorTab(a, '#22c55e')
  const closed: string[] = []
  const { container } = render(
    <TabRow
      tabs={store.get().tabs}
      activeTabId={b}
      onActivate={() => {}}
      onClose={(id) => closed.push(id)}
      onNewTab={() => {}}
      menu={null}
    />,
  )
  const at = (id: string) => container.querySelector(`[data-tab="${id}"]`)!
  expect(at(a).querySelector('[data-tab-color]')).toBeTruthy()
  expect(at(b).querySelector('[data-tab-color]')).toBeNull()
  for (const id of [a, b]) fireEvent(at(id), new MouseEvent('auxclick', { button: 1, bubbles: true, cancelable: true }))
  expect(closed).toEqual([b])
})

test('picking from the color row closes the menu, and picking none removes the color', () => {
  const picks: (string | undefined)[] = []
  let done = 0
  render(
    <ContextMenu
      x={0}
      y={0}
      items={[{ label: 'x', run: () => {} }]}
      color={{ value: '#3b82f6', pick: (c) => picks.push(c) }}
      onPicked={() => done++}
      onDismiss={() => {}}
    />,
  )
  const swatches = screen.getAllByRole('menuitemradio')
  expect(swatches.map((s) => s.getAttribute('aria-checked')).indexOf('true')).toBe(1)
  fireEvent.click(swatches[4]!)
  fireEvent.click(swatches[0]!)
  expect(picks).toEqual(['#ef4444', undefined])
  expect(done).toBe(2)
})
