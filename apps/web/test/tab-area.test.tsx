import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { TreeRepo } from '@pitter/protocol'
import { beforeEach, expect, test } from 'vitest'
import { createPitterStore } from '../src/api/store.js'
import { TabArea } from '../src/chrome/TabArea.js'
import { groupIds } from '../src/chrome/tab-groups.js'
import { setDraggedTab } from '../src/chrome/tab-drag.js'
import { act } from '@testing-library/react'
import { connectedHost, fakeClient } from './fake-client.js'

const tree: TreeRepo[] = [
  {
    id: 'r',
    name: 'krill',
    worktrees: [
      {
        id: 'wt',
        branch: 'main',
        isMain: true,
        displayName: 'main',
        terminals: ['a', 'b', 'c'].map((id) => ({ id, title: id })),
      },
    ],
  },
]
const flush = () => new Promise((r) => setTimeout(r, 0))
async function setup(storage?: Storage) {
  const store = createPitterStore(fakeClient({ hosts: [connectedHost()], trees: { h1: tree } }).client, storage)
  store.start()
  await flush()
  return store
}
const open = (store: Awaited<ReturnType<typeof setup>>, id: string) => {
  store.attachTerminal('h1', id, id, 'wt')
  return store.get().activeTabId!
}
/** Terminals in each group. The visible one is marked with *. */
const shape = (store: Awaited<ReturnType<typeof setup>>) => {
  const { groups, tabs } = store.get()
  return groupIds(groups).map((g) =>
    tabs
      .filter((t) => groups.of[t.id] === g)
      .map((t) => (t.kind === 'terminal' ? t.panes[0]!.terminalId : '') + (groups.shown[g] === t.id ? '*' : '')),
  )
}
beforeEach(() => {
  cleanup()
  localStorage.clear()
  setDraggedTab(undefined)
})

test('split groups return to the same places and current tabs after the app restarts', async () => {
  const store = await setup(localStorage)
  const [a, , c] = [open(store, 'a'), open(store, 'b'), open(store, 'c')]
  store.splitTab(c, 'right')
  store.activate(a)
  expect(shape(store)).toEqual([['a*', 'b'], ['c*']])
  store.resizeGroups({ ...(store.get().groups.layout as object), ratio: 0.3 } as never)

  const again = await setup(localStorage)
  expect(shape(again)).toEqual([['a*', 'b'], ['c*']])
  expect(again.get().groups.layout).toMatchObject({ direction: 'right', ratio: 0.3 })
  // A restored place is used only once. A tab closed and reopened opens in the current group.
  again.closeTab(again.get().tabs.at(-1)!.id)
  expect(shape(again)).toEqual([['a*', 'b']])
  open(again, 'c')
  expect(shape(again)).toEqual([['a', 'b', 'c*']])
})

test('dropping next to a tab in another group moves it there, and closing a group closes its tabs', async () => {
  const store = await setup()
  const [a, b, c] = [open(store, 'a'), open(store, 'b'), open(store, 'c')]
  store.splitTab(c, 'bottom')
  store.moveTab(b, c, false)
  expect(shape(store)).toEqual([['a*'], ['b*', 'c']])
  expect(store.get().activeTabId).toBe(b)
  store.focusGroup(store.get().groups.of[a]!)
  expect(store.get().activeTabId).toBe(a)
  store.pinTab(c, true)
  store.closeGroup(store.get().groups.of[c]!)
  expect(shape(store)).toEqual([['c*'], ['a*']].toReversed())
  store.closeTab(c)
  expect(shape(store)).toEqual([['a*']])
})

test('moving does not recreate the tab content, and only valid drop places are shown', async () => {
  const store = await setup()
  const [a, b] = [open(store, 'a'), open(store, 'b')]
  const { container } = render(
    <TabArea
      store={store}
      covered={false}
      strip={(group) => <span data-testid="strip">{group ?? 'one'}</span>}
      renderPanel={(tab, visible, focused) => <input aria-label={tab.id} data-state={`${visible} ${focused}`} />}
    >
      {null}
    </TabArea>,
  )
  const body = screen.getByLabelText(b)
  act(() => store.splitTab(b, 'right'))
  expect(screen.getAllByTestId('strip')).toHaveLength(2)
  expect(screen.getByLabelText(b)).toBe(body)
  expect(screen.getByLabelText(a).dataset.state).toBe('true false')
  expect(body.dataset.state).toBe('true true')
  // When the left group takes focus, its tab becomes the current tab.
  fireEvent.focus(screen.getByLabelText(a))
  expect(store.get().activeTabId).toBe(a)

  act(() => setDraggedTab(b))
  const areas = [...container.querySelectorAll<HTMLElement>('.tab-area-drop')]
  for (const el of areas) el.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100)
  const over = (el: HTMLElement, clientX: number, clientY: number) => {
    fireEvent(el, new MouseEvent('dragover', { clientX, clientY, bubbles: true, cancelable: true }))
    return el.querySelector<HTMLElement>('[data-zone]')?.dataset.zone
  }
  expect(over(areas[0]!, 50, 50)).toBe('center')
  expect(over(areas[0]!, 50, 95)).toBe('bottom')
  // It is already on the right, and a group with a single tab cannot be split.
  expect(over(areas[0]!, 95, 50)).toBeUndefined()
  expect(over(areas[1]!, 5, 50)).toBeUndefined()
  fireEvent(areas[0]!, new MouseEvent('drop', { clientX: 50, clientY: 50, bubbles: true, cancelable: true }))
  expect(shape(store)).toEqual([['a', 'b*']])
  expect(container.querySelector('.tab-area-drop')).toBeNull()
  expect(screen.getByLabelText(b)).toBe(body)
})
