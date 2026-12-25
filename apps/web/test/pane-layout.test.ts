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
test('가로와 세로 경계가 섞인 배치에서 사라진 칸만 접는다', () => {
  const pos = locate(layout)
  expect(pos.panes.get('b')).toEqual({ x: 0, y: 0.4, w: 0.6, h: 0.6 })
  expect(restoreLayout(layout, ['a', 'c'])).toEqual({ ...layout, first: 'a' })
  expect(restoreLayout(layout, ['a', 'b'])).toEqual(layout.first)
  expect(restoreLayout({ ...layout, ratio: 2 }, ['a', 'c'])).toBeUndefined()
  expect(restoreLayout(layout, ['a', 'c', 'missing'])).toBeUndefined()
})
test('저장한 분할 비율과 선택을 복원하고 제목은 저장하지 않는다', () => {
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
          terminals: panes.map((p) => ({ id: p.terminalId, title: 'live', paneTitle: '호스트 제목' })),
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
  if (tab?.kind !== 'terminal') throw new Error('터미널을 복원하지 못했다.')
  expect(layoutOf(tab)).toEqual(layout)
  expect(shownPane(tab)?.terminalId).toBe('a')
  expect(shownPane(tab)?.paneTitle).toBe('호스트 제목')
  localStorage.clear()
})

test('같은 축의 세 칸을 삼등분하고 그 안의 세로 분할은 따로 맞춘다', () => {
  const tree = equalizeLayout({ direction: 'right', ratio: 0.75, first: layout, second: 'd' })
  const { panes } = locate(tree)
  for (const box of panes.values()) expect(box.w).toBeCloseTo(1 / 3)
  expect(panes.get('a')?.h).toBe(0.5)
  expect(panes.get('b')?.y).toBe(0.5)
  expect(panes.get('c')?.h).toBe(1)
  expect(panes.get('d')?.x).toBeCloseTo(2 / 3)
  expect(equalizeLayout(tree)).toEqual(tree)
})

test('칸을 옮기면 비어 있는 상위 분할을 접고 대상만 절반으로 나눈다', () => {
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

test('칸 경계까지의 상대 거리가 같으면 위와 아래를 먼저 고른다', () => {
  expect(nearestEdge(0.5, 0.5)).toBe('top')
  expect(nearestEdge(0.75, 0.75)).toBe('bottom')
  expect(nearestEdge(0.1, 0.2)).toBe('left')
  expect(nearestEdge(0.95, 0.6)).toBe('right')
})
