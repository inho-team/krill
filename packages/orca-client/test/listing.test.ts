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

test('repository list: the name is displayName, or the folder name without it. Reads hidden', () => {
  expect(parseRepos(repoListFixture)).toEqual([
    { id: 'repo-1', name: 'krill', badgeColor: '#737373', path: '/home/u/projects/krill', hidden: false },
    { id: 'repo-2', name: 'st', path: '/home/u/projects/st', hidden: true },
  ])
})

test('worktree list: strips refs/heads/ from the branch', () => {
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

test('terminal list: reads whether it is live', () => {
  expect(parseTerminals(terminalListFixture)).toEqual([
    { handle: 'term_1', worktreeId: 'repo-1::/home/u/projects/krill', title: 'zsh', live: true },
    { handle: 'term_2', worktreeId: 'repo-1::/home/u/projects/krill', title: 'old', live: false },
  ])
})

test('fails naming worktree.list if a worktree has no id', () => {
  const broken = { worktrees: [{ repoId: 'r', path: '/x', branch: 'main', isMainWorktree: true }] }
  expect(() => parseWorktrees(broken)).toThrow(UnexpectedOrcaResponse)
  expect(() => parseWorktrees(broken)).toThrow(/worktree\.list/)
})

// orca 1.4.295 does not give a verdict (only connected). orca itself does not consider a terminal dead without a verdict.
test('terminal list: judged by the connection if the verdict is missing or unverifiable', () => {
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

test('reads whether the terminal list was truncated. Without a value it was not', () => {
  expect(parseTerminalsPage({ ...terminalListFixture, truncated: true })).toEqual({
    terminals: parseTerminals(terminalListFixture),
    truncated: true,
  })
  expect(parseTerminalsPage({ terminals: [] })).toEqual({ terminals: [], truncated: false })
})

test('worktree list: reads the parent and favorite, and leaves them out if missing or null', () => {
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

test('worktree list: reads only linked issues and PRs whose address is known', () => {
  const [main, child] = worktreeListFixture.worktrees
  const { worktrees } = parseWorktrees({
    worktrees: [
      {
        ...main,
        linkedItems: [
          { provider: 'github', type: 'pr', number: 7, title: 'Fix', url: 'https://github.com/a/b/pull/7' },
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
    { kind: 'pr', key: '#7', url: 'https://github.com/a/b/pull/7', title: 'Fix' },
    { kind: 'issue', key: 'ENG-3', url: 'https://linear.app/a/issue/ENG-3' },
    { kind: 'pr', key: '!9', url: 'https://gitlab.com/a/b/-/merge_requests/9' },
  ])
  expect(worktrees[1]).not.toHaveProperty('links')
  // Older orca versions that could not hold several.
  const old = {
    ...child,
    linkedWorkItem: {
      provider: 'github',
      type: 'issue',
      number: 4,
      title: 'Old one',
      url: 'https://github.com/a/b/issues/4',
    },
  }
  expect(parseWorktrees({ worktrees: [old] }).worktrees[0]!.links).toMatchObject([{ kind: 'issue', key: '#4' }])
})

test("repository groups: reads the repository's group id and the group list", () => {
  const [repo] = repoListFixture.repos
  expect(parseRepos({ repos: [{ ...repo, projectGroupId: 'g1' }] })[0]!.groupId).toBe('g1')
  expect(parseRepos({ repos: [{ ...repo, projectGroupId: null }] })[0]).not.toHaveProperty('groupId')
  expect(
    parseProjectGroups({
      groups: [
        { id: 'g1', name: 'Work', parentGroupId: null, tabOrder: 1 },
        { id: 'g2', name: 'Web', parentGroupId: 'g1', tabOrder: 2 },
      ],
    }),
  ).toEqual([
    { id: 'g1', name: 'Work' },
    { id: 'g2', name: 'Web', parentId: 'g1' },
  ])
  expect(() => parseProjectGroups({ groups: [{ id: 'g1' }] })).toThrow(/projectGroup\.list/)
})

test('leaves only plain folders out of the Git tools', () => {
  const repo = { id: 'f', path: '/test/f' }
  expect(parseRepos({ repos: [{ ...repo, kind: 'folder' }] })[0]?.folderOnly).toBe(true)
  expect(parseRepos({ repos: [{ ...repo, kind: 'git' }] })[0]?.folderOnly).toBeUndefined()
})
test('the project list does not expose local image file names and remote addresses', () => {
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

test('distinguishes the tab title from the pane title the user entered', () => {
  const terminal = { handle: 'h', worktreeId: 'w', title: 'Shell', connected: true }
  expect(parseTerminals({ terminals: [{ ...terminal, paneTitle: 'Task' }] })[0]).toMatchObject({
    title: 'Shell',
    paneTitle: 'Task',
  })
  expect(parseTerminals({ terminals: [{ ...terminal, paneTitle: null }] })[0]).not.toHaveProperty('paneTitle')
})

test('keeps the repository scope and input mode of quick commands, and rejects incomplete agent requests', () => {
  const shell = {
    id: 'a',
    label: 'Command',
    command: 'echo one',
    appendEnter: false,
    scope: { type: 'repo', repoId: 'r' },
  }
  const prompt = { id: 'b', label: 'Question', action: 'agent-prompt', agent: 'codex', prompt: 'check' }
  expect(QuickList.parse({ terminalQuickCommands: [shell, prompt] })).toEqual([
    { id: 'a', value: { kind: 'shell', label: 'Command', text: 'echo one', repoId: 'r', enter: false } },
    { id: 'b', value: { kind: 'agent', label: 'Question', agent: 'codex', text: 'check' } },
  ])
  expect(QuickList.safeParse({ terminalQuickCommands: [{ ...shell, action: 'agent-prompt' }] }).success).toBe(false)
})

test('joins terminal tabs and split panes with the paneKey of agent.list', () => {
  const t = { handle: 'term_1', worktreeId: 'w', tabId: 'tab' }
  const list = parseTerminals({ terminals: [{ ...t, leafId: 'leaf' }, t] })
  expect(list[0]?.paneKey).toBe('tab:leaf')
  expect(list[1]?.paneKey).toBeUndefined()
})
