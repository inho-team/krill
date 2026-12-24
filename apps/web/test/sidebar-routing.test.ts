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

test('다른 저장소에 속한 검색 결과도 부모 아래에 한 번만 둔다', () => {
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
test('활성 도구와 접힌 열은 표시 폭 계산에 반영한다', () => {
  expect(visibleTools(150, ['files', 'git', 'checks', 'tickets'], 'tickets')).toEqual(['tickets'])
  expect(fitWidths({ left: 480, right: 720 }, 1160, { left: true, right: false })).toEqual({ left: 480, right: 551 })
  expect(fitWidths({ left: 480, right: 720 }, 1160, { left: false, right: true })).toEqual({ left: 480, right: 720 })
  expect(workspaceKey({ hostId: 'a:b', worktreeId: 'c' })).not.toBe(workspaceKey({ hostId: 'a', worktreeId: 'b:c' }))
})
test.each([50, 1000])('%i개 워크트리에서 선택한 항목만 찾는다', (count) => {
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
