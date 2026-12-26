import { test, expect } from 'vitest'
import type { TreeRepo } from '@pitter/protocol'
import { visibleTools, workspaceKey } from '../src/chrome/panel-routing.js'
import { fitWidths } from '../src/chrome/panel-widths.js'
import { workspaceList, revealKeys } from '../src/chrome/workspace-list.js'
import { summary } from './fake-client.js'

const repos: TreeRepo[] = [
  {
    id: 'one',
    name: 'delta',
    group: { id: 'g', name: 'Work' },
    worktrees: [
      { id: 'p', displayName: 'parent', branch: 'main', terminals: [], isMain: true },
      { id: 'x', displayName: 'alpha', branch: 'docs', terminals: [], isMain: false },
    ],
  },
  {
    id: 'two',
    name: 'other',
    worktrees: [{ id: 'c', displayName: 'child', parentId: 'p', branch: 'task/42', terminals: [], isMain: false }],
  },
]

test('places a search result from another repository under its parent only once', () => {
  const { list } = workspaceList(repos, [], 'mac', 'TASK/42', 'original')
  expect(list).toHaveLength(1)
  expect(list[0]?.roots).toHaveLength(1)
  expect(list[0]?.roots[0]?.children[0]?.wt.id).toBe('c')
  expect(revealKeys('mac', repos, 'c')).toEqual(['h:mac', 'g:mac:g', 'r:mac:one', 'w:mac:p'])
  expect(workspaceList(repos, [], 'mac', 'mac', 'name').list[0]?.roots[0]?.wt.id).toBe('x')
  expect(
    workspaceList(
      repos,
      [summary({ worktreeId: 'c', updatedAt: 50 }), summary({ worktreeId: 'x', updatedAt: 10 })],
      'mac',
      '',
      'recent',
    ).list[0]?.roots[0]?.wt.id,
  ).toBe('p')
  expect(repos[0]?.worktrees[0]?.id).toBe('p')
})
test('counts active tools and collapsed columns when computing the display width', () => {
  expect(visibleTools(150, ['files', 'git', 'checks', 'tickets'], 'tickets')).toEqual(['tickets'])
  expect(fitWidths({ left: 480, right: 720 }, 1160, { left: true, right: false })).toEqual({ left: 480, right: 551 })
  expect(fitWidths({ left: 480, right: 720 }, 1160, { left: false, right: true })).toEqual({ left: 480, right: 720 })
  expect(workspaceKey({ hostId: 'a:b', worktreeId: 'c' })).not.toBe(workspaceKey({ hostId: 'a', worktreeId: 'b:c' }))
})
test.each([50, 1000])('finds only the selected item among %i worktrees', (count) => {
  const tree = [
    {
      ...repos[0]!,
      worktrees: Array.from({ length: count }, (_, i) => ({
        ...repos[0]!.worktrees[0]!,
        id: String(i),
        displayName: 'item-' + i + '!',
      })),
    },
  ]
  expect(workspaceList(tree, [], 'mac', '', 'name').list[0]?.roots).toHaveLength(count)
  expect(workspaceList(tree, [], 'mac', 'item-42!', 'name').list[0]?.roots.map((n) => n.wt.id)).toEqual(['42'])
})

test('does not pin a child from another repository twice when it follows its pinned parent', () => {
  const rows = structuredClone(repos)
  rows[0]!.worktrees[0]!.pinned = true
  rows[1]!.worktrees[0]!.pinned = true
  const single = workspaceList(rows, [], 'mac', '', 'original', 'pinned')
  expect(single.pinned.map((n) => n.wt.id)).toEqual(['p'])
  expect(single.pinned[0]?.children[0]?.wt.id).toBe('c')
  expect(single.list[0]?.roots.map((n) => n.wt.id)).toEqual(['x'])
  expect(single.list[1]?.moved).toEqual([])
  expect(revealKeys('mac', rows, 'c', 'pinned')).toEqual(['h:mac', 'p:mac', 'pw:mac:p'])
  const both = workspaceList(rows, [], 'mac', 'TASK/42', 'name', 'both')
  expect(both.list[0]?.roots[0]?.children[0]?.wt.id).toBe('c')
  expect(both.pinned[0]?.children[0]?.wt.id).toBe('c')
  expect(revealKeys('mac', rows, 'c', 'both')).toEqual(['h:mac', 'g:mac:g', 'r:mac:one', 'w:mac:p'])
  expect(workspaceList(rows, [], 'mac', '', 'original').pinned).toEqual([])
})
test('moves a pinned child and its descendants to a separate list and sorts them', () => {
  const rows = structuredClone(repos)
  rows[0]!.worktrees[1]!.pinned = true
  rows[1]!.worktrees[0]!.pinned = true
  rows[1]!.worktrees.push({
    id: 'd',
    parentId: 'c',
    branch: 'four',
    displayName: 'child2',
    isMain: false,
    terminals: [],
  })
  const result = workspaceList(rows, [summary({ worktreeId: 'd', updatedAt: 100 })], 'mac', '', 'recent', 'pinned')
  expect(result.pinned.map((n) => n.wt.id)).toEqual(['c', 'x'])
  expect(result.list[0]?.roots[0]?.children).toEqual([])
  expect(revealKeys('mac', rows, 'd', 'pinned')).toEqual(['h:mac', 'p:mac', 'pw:mac:c'])
  expect(workspaceList(rows, [], 'mac', 'four', 'name', 'pinned').list).toEqual([])
})
