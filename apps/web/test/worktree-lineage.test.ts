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

test('자식은 다른 저장소의 부모 아래에도 한 번만 나오고, 손자도 함께 옮겨 간다', () => {
  expect(
    shapes([repo('a', [wt('a1'), wt('a2', 'a1')]), repo('b', [wt('b1'), wt('b2', 'a2'), wt('b3', 'b2')])]),
  ).toEqual([
    { roots: [['a1', [['a2', [['b2', ['b3']]]]]]], moved: [] },
    { roots: ['b1'], moved: ['b2', 'b3'] },
  ])
})

test('다른 저장소를 거쳐 돌아온 손자는 다른 곳에 있다고 세지 않는다', () => {
  expect(shapes([repo('a', [wt('a1'), wt('a2', 'b1')]), repo('b', [wt('b1', 'a1')])])).toEqual([
    { roots: [['a1', [['b1', ['a2']]]]], moved: [] },
    { roots: [], moved: ['b1'] },
  ])
})

test('부모가 없거나 자기 자신이거나 순환이면 원래 저장소에 남는다', () => {
  expect(shapes([repo('a', [wt('x', 'gone'), wt('s', 's'), wt('p', 'q'), wt('q', 'p'), wt('r', 'p')])])).toEqual([
    { roots: ['x', 's', ['p', ['r']], 'q'], moved: [] },
  ])
})

test('워크트리 300개도 빠짐없이 한 번씩 나온다', () => {
  const chain = Array.from({ length: 300 }, (_, i) => wt(`w${i}`, i % 50 ? `w${i - 1}` : undefined))
  const seen: string[] = []
  const walk = (n: WorktreeNode): void => (seen.push(n.wt.id), n.children.forEach(walk))
  arrangeWorktrees([repo('a', chain.slice(0, 120)), repo('b', chain.slice(120))]).forEach((r) => r.roots.forEach(walk))
  expect(seen.toSorted()).toEqual(chain.map((w) => w.id).toSorted())
})

test('그룹은 첫 저장소 자리에 모이고 그룹 없는 저장소는 제자리에 둔다', () => {
  const groups = groupRepos(arrangeWorktrees([repo('a', []), repo('b', [], 'g'), repo('c', []), repo('d', [], 'g')]))
  expect(groups.map((g) => [g.group?.name, g.repos.map((r) => r.repo.id)])).toEqual([
    [undefined, ['a']],
    ['g', ['b', 'd']],
    [undefined, ['c']],
  ])
})

test('상태: 가장 급한 것을 고르고, 접었을 때만 자손의 확인 필요·진행 중을 더한다', () => {
  const [node] = arrangeWorktrees([repo('a', [wt('p'), wt('c', 'p'), wt('g', 'c')])])[0]!.roots
  const s = (worktreeId: string, status: 'attention' | 'working' | 'idle') => summary({ worktreeId, status })
  expect(worktreeStatus(node!, [s('p', 'idle'), s('p', 'working')], false)).toBe('working')
  expect(worktreeStatus(node!, [s('p', 'working'), s('g', 'attention')], false)).toBe('working')
  expect(worktreeStatus(node!, [s('p', 'working'), s('g', 'attention')], true)).toBe('attention')
  expect(worktreeStatus(node!, [s('g', 'idle')], true)).toBeUndefined()
})
