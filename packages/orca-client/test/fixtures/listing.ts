// Fake values modeled on the shape of real orca 1.4.310 responses (out/observed/, not committed).
// Real responses contain a lot of personal info, such as work paths, terminal titles and remote addresses, so they are not committed as is.
export const repoListFixture = {
  repos: [
    {
      id: 'repo-1',
      path: '/home/u/projects/krill',
      displayName: 'krill',
      badgeColor: '#737373',
      kind: 'git',
      gitRemoteIdentity: { canonicalKey: 'github.com/example/krill' },
    },
    { id: 'repo-2', path: '/home/u/projects/st', kind: 'git', hiddenAt: 1760000000000 },
  ],
  repoIconIds: {},
}

export const worktreeListFixture = {
  worktrees: [
    {
      id: 'repo-1::/home/u/projects/krill',
      repoId: 'repo-1',
      path: '/home/u/projects/krill',
      head: 'abc',
      branch: 'refs/heads/main',
      isMainWorktree: true,
      displayName: 'krill',
      isArchived: false,
    },
    {
      id: 'repo-1::/home/u/workspaces/krill/feat-tabs',
      repoId: 'repo-1',
      path: '/home/u/workspaces/krill/feat-tabs',
      head: 'def',
      branch: 'refs/heads/feat/desktop-tabs',
      isMainWorktree: false,
      displayName: 'feat-tabs',
      isArchived: false,
    },
  ],
  totalCount: 2,
  truncated: false,
}

export const terminalListFixture = {
  terminals: [
    {
      handle: 'term_1',
      worktreeId: 'repo-1::/home/u/projects/krill',
      title: 'zsh',
      connected: true,
      writable: true,
      verdict: 'live',
      executionHostId: 'local',
    },
    {
      handle: 'term_2',
      worktreeId: 'repo-1::/home/u/projects/krill',
      title: 'old',
      connected: false,
      writable: false,
      verdict: 'exited',
      executionHostId: 'local',
    },
  ],
}
