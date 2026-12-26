import { expect, test } from 'vitest'
import { UnexpectedOrcaResponse } from '../src/expect-shape.js'
import {
  QuickList,
  parseProjectGroups,
  parseRepos,
  parseTerminals,
  parseTerminalsPage,
  parseWorktrees,
} from '../src/listing.js'
import { repoListFixture, terminalListFixture, worktreeListFixture } from './fixtures/listing.js'

test('저장소 목록: 이름은 displayName, 없으면 폴더 이름. 숨김을 읽는다', () => {
  expect(parseRepos(repoListFixture)).toEqual([
    { id: 'repo-1', name: 'krill', badgeColor: '#737373', path: '/home/u/projects/krill', hidden: false },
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

// orca 1.4.295는 verdict를 주지 않는다(connected만). orca 자신도 verdict가 없으면 죽었다고 보지 않는다.
test('터미널 목록: verdict가 없거나 unverifiable이면 연결 여부로 판단한다', () => {
  const t = (over: Record<string, unknown>) => ({
    handle: 'h',
    worktreeId: 'w',
    title: 't',
    connected: true,
    writable: true,
    ...over,
  })
  const live = parseTerminals({
    terminals: [
      t({ handle: 'legacy-on' }),
      t({ handle: 'legacy-off', connected: false }),
      t({ handle: 'unverifiable', verdict: 'unverifiable' }),
      t({ handle: 'exited', verdict: 'exited', connected: false }),
    ],
  }).map((x) => [x.handle, x.live])
  expect(live).toEqual([
    ['legacy-on', true],
    ['legacy-off', false],
    ['unverifiable', true],
    ['exited', false],
  ])
})

test('터미널 목록이 잘렸는지 읽는다. 값이 없으면 잘리지 않았다', () => {
  expect(parseTerminalsPage({ ...terminalListFixture, truncated: true })).toEqual({
    terminals: parseTerminals(terminalListFixture),
    truncated: true,
  })
  expect(parseTerminalsPage({ terminals: [] })).toEqual({ terminals: [], truncated: false })
})

test('워크트리 목록: 부모와 즐겨찾기를 읽고, 없거나 null이면 넣지 않는다', () => {
  const [main, child] = worktreeListFixture.worktrees
  const { worktrees } = parseWorktrees({
    worktrees: [
      { ...main, parentWorktreeId: null, isPinned: false },
      { ...child, parentWorktreeId: main!.id, isPinned: true },
    ],
  })
  expect(worktrees[0]).not.toHaveProperty('parentId')
  expect(worktrees[0]).not.toHaveProperty('pinned')
  expect(worktrees[1]).toMatchObject({ parentId: main!.id, pinned: true })
})

test('워크트리 목록: 연결한 이슈와 PR 가운데 주소를 아는 것만 읽는다', () => {
  const [main, child] = worktreeListFixture.worktrees
  const { worktrees } = parseWorktrees({
    worktrees: [
      {
        ...main,
        linkedItems: [
          { provider: 'github', type: 'pr', number: 7, title: '고침', url: 'https://github.com/a/b/pull/7' },
          {
            provider: 'linear',
            type: 'issue',
            number: 3,
            identifier: 'ENG-3',
            url: 'https://linear.app/a/issue/ENG-3',
          },
          { provider: 'gitlab', type: 'mr', number: 9, url: 'https://gitlab.com/a/b/-/merge_requests/9' },
          { provider: 'github', type: 'issue', number: 1 },
          { provider: 'github', type: 'issue', number: 2, url: 'javascript:alert(1)' },
        ],
      },
      { ...child, linkedItems: null, linkedWorkItem: null },
    ],
  })
  expect(worktrees[0]!.links).toEqual([
    { kind: 'pr', key: '#7', url: 'https://github.com/a/b/pull/7', title: '고침' },
    { kind: 'issue', key: 'ENG-3', url: 'https://linear.app/a/issue/ENG-3' },
    { kind: 'pr', key: '!9', url: 'https://gitlab.com/a/b/-/merge_requests/9' },
  ])
  expect(worktrees[1]).not.toHaveProperty('links')
  // 여러 개를 두지 못하던 옛 orca.
  const old = {
    ...child,
    linkedWorkItem: {
      provider: 'github',
      type: 'issue',
      number: 4,
      title: '옛것',
      url: 'https://github.com/a/b/issues/4',
    },
  }
  expect(parseWorktrees({ worktrees: [old] }).worktrees[0]!.links).toMatchObject([{ kind: 'issue', key: '#4' }])
})

test('저장소 그룹: 저장소의 그룹 id와 그룹 목록을 읽는다', () => {
  const [repo] = repoListFixture.repos
  expect(parseRepos({ repos: [{ ...repo, projectGroupId: 'g1' }] })[0]!.groupId).toBe('g1')
  expect(parseRepos({ repos: [{ ...repo, projectGroupId: null }] })[0]).not.toHaveProperty('groupId')
  expect(
    parseProjectGroups({
      groups: [
        { id: 'g1', name: '업무', parentGroupId: null, tabOrder: 1 },
        { id: 'g2', name: '웹', parentGroupId: 'g1', tabOrder: 2 },
      ],
    }),
  ).toEqual([
    { id: 'g1', name: '업무' },
    { id: 'g2', name: '웹', parentId: 'g1' },
  ])
  expect(() => parseProjectGroups({ groups: [{ id: 'g1' }] })).toThrow(/projectGroup\.list/)
})

test('일반 폴더만 Git 도구에서 제외한다', () => {
  const repo = { id: 'f', path: '/test/f' }
  expect(parseRepos({ repos: [{ ...repo, kind: 'folder' }] })[0]?.folderOnly).toBe(true)
  expect(parseRepos({ repos: [{ ...repo, kind: 'git' }] })[0]?.folderOnly).toBeUndefined()
})
test('프로젝트 목록은 이미지의 로컬 파일 이름과 원격 주소를 노출하지 않는다', () => {
  const base = { id: 'p', path: '/work' }
  const src =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='
  const rows = parseRepos({
    repos: [
      { ...base, repoIcon: { type: 'image', source: 'upload', src, label: 'private.png' } },
      { ...base, id: 'q', repoIcon: { type: 'image', source: 'github', src: 'https://github.com/private.png' } },
    ],
  })
  expect(rows[0]?.repoIcon).toEqual({ type: 'image', source: 'upload', src })
  expect(rows[1]?.repoIcon).toBeUndefined()
  expect(JSON.stringify(rows)).not.toContain('private')
})

test('탭 제목과 사용자가 입력한 칸 제목을 구분한다', () => {
  const terminal = { handle: 'h', worktreeId: 'w', title: '셸', connected: true }
  expect(parseTerminals({ terminals: [{ ...terminal, paneTitle: '작업' }] })[0]).toMatchObject({
    title: '셸',
    paneTitle: '작업',
  })
  expect(parseTerminals({ terminals: [{ ...terminal, paneTitle: null }] })[0]).not.toHaveProperty('paneTitle')
})

test('빠른 명령의 저장소 범위와 입력 방식을 유지하고 불완전한 에이전트 요청은 거부한다', () => {
  const shell = {
    id: 'a',
    label: '명령',
    command: 'echo one',
    appendEnter: false,
    scope: { type: 'repo', repoId: 'r' },
  }
  const prompt = { id: 'b', label: '질문', action: 'agent-prompt', agent: 'codex', prompt: '확인' }
  expect(QuickList.parse({ terminalQuickCommands: [shell, prompt] })).toEqual([
    { id: 'a', value: { kind: 'shell', label: '명령', text: 'echo one', repoId: 'r', enter: false } },
    { id: 'b', value: { kind: 'agent', label: '질문', agent: 'codex', text: '확인' } },
  ])
  expect(QuickList.safeParse({ terminalQuickCommands: [{ ...shell, action: 'agent-prompt' }] }).success).toBe(false)
})

test('터미널의 탭과 분할 칸을 agent.list의 paneKey로 잇는다', () => {
  const t = { handle: 'term_1', worktreeId: 'w', tabId: 'tab' }
  const list = parseTerminals({ terminals: [{ ...t, leafId: 'leaf' }, t] })
  expect(list[0]?.paneKey).toBe('tab:leaf')
  expect(list[1]?.paneKey).toBeUndefined()
})
