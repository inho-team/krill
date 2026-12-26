import type { TreeRepo, TreeWorktree } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { arrangeWorktrees, groupRepos, worktreeStatus, type WorktreeNode } from '../src/chrome/worktree-lineage.js'
import { summary } from './fake-client.js'

const wt = (id: string, parentId?: string): TreeWorktree => ({
  id,
  branch: id,
  isMain: false,
  displayName: id,
  terminals: [],
  ...(parentId ? { parentId } : {}),
})
const repo = (id: string, worktrees: TreeWorktree[], group?: string): TreeRepo => ({
  id,
  name: id,
  worktrees,
  ...(group ? { group: { id: group, name: group } } : {}),
})
type Shape = string | [string, Shape[]]
const shape = (n: WorktreeNode): Shape => (n.children.length ? [n.wt.id, n.children.map(shape)] : n.wt.id)
const shapes = (repos: TreeRepo[]) =>
  arrangeWorktrees(repos).map((r) => ({ roots: r.roots.map(shape), moved: r.moved.map((w) => w.id) }))

test('a child appears only once under a parent in another repository, and grandchildren move with it', () => {
  expect(
    shapes([repo('a', [wt('a1'), wt('a2', 'a1')]), repo('b', [wt('b1'), wt('b2', 'a2'), wt('b3', 'b2')])]),
  ).toEqual([
    { roots: [['a1', [['a2', [['b2', ['b3']]]]]]], moved: [] },
    { roots: ['b1'], moved: ['b2', 'b3'] },
  ])
})

test('a grandchild that comes back through another repository is not counted as being elsewhere', () => {
  expect(shapes([repo('a', [wt('a1'), wt('a2', 'b1')]), repo('b', [wt('b1', 'a1')])])).toEqual([
    { roots: [['a1', [['b1', ['a2']]]]], moved: [] },
    { roots: [], moved: ['b1'] },
  ])
})

test('stays in its own repository when the parent is missing, is itself or forms a cycle', () => {
  expect(shapes([repo('a', [wt('x', 'gone'), wt('s', 's'), wt('p', 'q'), wt('q', 'p'), wt('r', 'p')])])).toEqual([
    { roots: ['x', 's', ['p', ['r']], 'q'], moved: [] },
  ])
})

test('all 300 worktrees appear exactly once', () => {
  const chain = Array.from({ length: 300 }, (_, i) => wt(`w${i}`, i % 50 ? `w${i - 1}` : undefined))
  const seen: string[] = []
  const walk = (n: WorktreeNode): void => (seen.push(n.wt.id), n.children.forEach(walk))
  arrangeWorktrees([repo('a', chain.slice(0, 120)), repo('b', chain.slice(120))]).forEach((r) => r.roots.forEach(walk))
  expect(seen.toSorted()).toEqual(chain.map((w) => w.id).toSorted())
})

test("groups gather at the first repository's place, and ungrouped repositories stay where they are", () => {
  const groups = groupRepos(arrangeWorktrees([repo('a', []), repo('b', [], 'g'), repo('c', []), repo('d', [], 'g')]))
  expect(groups.map((g) => [g.group?.name, g.repos.map((r) => r.repo.id)])).toEqual([
    [undefined, ['a']],
    ['g', ['b', 'd']],
    [undefined, ['c']],
  ])
})

test('state: picks the most urgent, and adds descendants that need attention or are running only when collapsed', () => {
  const [node] = arrangeWorktrees([repo('a', [wt('p'), wt('c', 'p'), wt('g', 'c')])])[0]!.roots
  const s = (worktreeId: string, status: 'attention' | 'working' | 'idle') => summary({ worktreeId, status })
  expect(worktreeStatus(node!, [s('p', 'idle'), s('p', 'working')], false)).toBe('working')
  expect(worktreeStatus(node!, [s('p', 'working'), s('g', 'attention')], false)).toBe('working')
  expect(worktreeStatus(node!, [s('p', 'working'), s('g', 'attention')], true)).toBe('attention')
  expect(worktreeStatus(node!, [s('g', 'idle')], true)).toBeUndefined()
})
