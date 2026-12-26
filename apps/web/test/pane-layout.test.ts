import { test, expect } from 'vitest'
import { equalizeLayout, locate, restoreLayout, layoutOf, movePane, nearestEdge } from '../src/terminal/pane-layout.js'
import { sessionLayout } from '../src/api/session-layout.js'
import { createPitterStore, shownPane } from '../src/api/store.js'
import { fakeClient, connectedHost, sampleTree } from './fake-client.js'

const layout = {
  direction: 'right' as const,
  ratio: 0.6,
  first: { direction: 'down' as const, ratio: 0.4, first: 'a', second: 'b' },
  second: 'c',
}
test('folds only missing panes in a layout with mixed horizontal and vertical borders', () => {
  const pos = locate(layout)
  expect(pos.panes.get('b')).toEqual({ x: 0, y: 0.4, w: 0.6, h: 0.6 })
  expect(restoreLayout(layout, ['a', 'c'])).toEqual({ ...layout, first: 'a' })
  expect(restoreLayout(layout, ['a', 'b'])).toEqual(layout.first)
  expect(restoreLayout({ ...layout, ratio: 2 }, ['a', 'c'])).toBeUndefined()
  expect(restoreLayout(layout, ['a', 'c', 'missing'])).toBeUndefined()
})
test('restores the saved split ratio and selection without saving titles', () => {
  localStorage.clear()
  const base = createPitterStore(fakeClient().client).get()
  const panes = ['a', 'b', 'c'].map((terminalId) => ({
    hostId: 'h1',
    terminalId,
    title: 'private',
    paneTitle: 'private-custom',
  }))
  sessionLayout(localStorage, () => 'unused').save({
    ...base,
    tabs: [{ kind: 'terminal', id: 'tabs', panes, sizes: [0.24, 0.36, 0.4], layout, shown: 'h1\u0000a' }],
    activeTabId: 'tabs',
  })
  expect(JSON.stringify(localStorage)).not.toContain('private')
  const tree = [
    {
      ...sampleTree[0]!,
      worktrees: [
        {
          ...sampleTree[0]!.worktrees[0]!,
          terminals: panes.map((p) => ({ id: p.terminalId, title: 'live', paneTitle: 'Host title' })),
        },
      ],
    },
  ]
  const state = sessionLayout(localStorage, () => 'restored').restore({
    ...base,
    hosts: [connectedHost()],
    trees: { h1: tree },
  })
  const tab = state.tabs[0]
  if (tab?.kind !== 'terminal') throw new Error('The terminal was not restored.')
  expect(layoutOf(tab)).toEqual(layout)
  expect(shownPane(tab)?.terminalId).toBe('a')
  expect(shownPane(tab)?.paneTitle).toBe('Host title')
  localStorage.clear()
})

test('divides three panes on one axis evenly and fits the vertical split inside separately', () => {
  const tree = equalizeLayout({ direction: 'right', ratio: 0.75, first: layout, second: 'd' })
  const { panes } = locate(tree)
  for (const box of panes.values()) expect(box.w).toBeCloseTo(1 / 3)
  expect(panes.get('a')?.h).toBe(0.5)
  expect(panes.get('b')?.y).toBe(0.5)
  expect(panes.get('c')?.h).toBe(1)
  expect(panes.get('d')?.x).toBeCloseTo(2 / 3)
  expect(equalizeLayout(tree)).toEqual(tree)
})

test('moving a pane folds the emptied parent split and halves only the target', () => {
  for (const edge of ['left', 'right', 'top', 'bottom'] as const) {
    const tree = movePane(layout, 'a', 'c', edge)
    const before = edge === 'left' || edge === 'top'
    expect(tree).toEqual({
      ...layout,
      first: 'b',
      second: {
        direction: edge === 'left' || edge === 'right' ? 'right' : 'down',
        ratio: 0.5,
        first: before ? 'a' : 'c',
        second: before ? 'c' : 'a',
      },
    })
    expect(restoreLayout(tree, ['a', 'b', 'c'])).toEqual(tree)
  }
  expect(movePane(layout, 'a', 'b', 'top')).toBe(layout)
  expect(movePane(layout, 'b', 'a', 'bottom')).toBe(layout)
  expect(movePane(layout, 'b', 'b', 'right')).toBe(layout)
  expect(movePane(layout, 'gone', 'b', 'right')).toBe(layout)
  expect(movePane(layout, 'a', 'gone', 'left')).toBe(layout)
})

test('when relative distances to the edges are equal, picks up and down first', () => {
  expect(nearestEdge(0.5, 0.5)).toBe('top')
  expect(nearestEdge(0.75, 0.75)).toBe('bottom')
  expect(nearestEdge(0.1, 0.2)).toBe('left')
  expect(nearestEdge(0.95, 0.6)).toBe('right')
})

test('detaching and merging tabs keeps the same pane memory without opening a shell or sending input', () => {
  const fake = fakeClient()
  const store = createPitterStore(fake.client)
  store.attachTerminal('h', 'a', 'a', 'w')
  store.attachTerminal('h', 'b', 'b', 'w')
  const [first, second] = store.get().tabs
  if (first?.kind !== 'terminal' || second?.kind !== 'terminal') throw new Error()
  const memory = store.terminalMemory(second.panes[0]!)
  const drop = { id: first.id, side: 'inside' as const, width: 800, height: 600 }
  expect(store.dropPane(second, 'b', drop, false)).toBe(true)
  expect(store.get().tabs).toHaveLength(2)
  expect(store.dropPane(second, 'b', drop, true)).toBe(true)
  const [merged] = store.get().tabs
  if (merged?.kind !== 'terminal') throw new Error()
  expect(merged.layout).toEqual({ direction: 'right', first: 'a', second: 'b', ratio: 0.5 })
  expect(shownPane(merged)?.terminalId).toBe('b')
  expect(store.dropPane(second, 'b', drop, true)).toBe(false)
  expect(store.dropPane(merged, 'b', { ...drop, side: 'before' }, true)).toBe(true)
  const [split, original] = store.get().tabs
  if (split?.kind !== 'terminal' || original?.kind !== 'terminal') throw new Error()
  expect(store.terminalMemory(split.panes[0]!)).toBe(memory)
  expect(original.sizes).toEqual([1])
  expect(shownPane(original)?.terminalId).toBe('a')
  expect(fake.sent).toEqual([])
})

test('does not merge panes into another device or worktree', () => {
  const store = createPitterStore(fakeClient().client)
  store.attachTerminal('h', 'a', 'a', 'w')
  store.attachTerminal('h', 'b', 'b', 'other')
  store.attachTerminal('remote', 'c', 'c', 'w')
  const tabs = store.get().tabs
  const target = tabs[0]!
  for (const t of tabs.slice(1)) {
    store.activate(t.id)
    if (t.kind !== 'terminal') throw new Error()
    expect(
      store.dropPane(t, t.panes[0]!.terminalId, { id: target.id, side: 'inside', width: 800, height: 600 }, true),
    ).toBe(false)
  }
  expect(store.get().tabs).toBe(tabs)
})
