import { expect, test } from 'vitest'
import { UnexpectedOrcaResponse } from '../src/expect-shape.js'
import { parseRepos, parseTerminals, parseWorktrees } from '../src/listing.js'
import { repoListFixture, terminalListFixture, worktreeListFixture } from './fixtures/listing.js'

test('저장소 목록: 이름은 displayName, 없으면 폴더 이름. 숨김을 읽는다', () => {
  expect(parseRepos(repoListFixture)).toEqual([
    { id: 'repo-1', name: 'krill', path: '/home/u/projects/krill', hidden: false },
    { id: 'repo-2', name: 'st', path: '/home/u/projects/st', hidden: true },
  ])
})

test('워크트리 목록: 브랜치에서 refs/heads/를 뗀다', () => {
  const { worktrees, truncated } = parseWorktrees(worktreeListFixture)
  expect(truncated).toBe(false)
  expect(worktrees[1]).toEqual({
    id: 'repo-1::/home/u/workspaces/krill/feat-tabs',
    repoId: 'repo-1',
    branch: 'feat/desktop-tabs',
    path: '/home/u/workspaces/krill/feat-tabs',
    isMain: false,
    displayName: 'feat-tabs',
  })
})

test('터미널 목록: live 여부를 읽는다', () => {
  expect(parseTerminals(terminalListFixture)).toEqual([
    { handle: 'term_1', worktreeId: 'repo-1::/home/u/projects/krill', title: 'zsh', live: true },
    { handle: 'term_2', worktreeId: 'repo-1::/home/u/projects/krill', title: 'old', live: false },
  ])
})

test('워크트리에 id가 없으면 worktree.list를 밝혀 실패한다', () => {
  const broken = { worktrees: [{ repoId: 'r', path: '/x', branch: 'main', isMainWorktree: true }] }
  expect(() => parseWorktrees(broken)).toThrow(UnexpectedOrcaResponse)
  expect(() => parseWorktrees(broken)).toThrow(/worktree\.list/)
})
