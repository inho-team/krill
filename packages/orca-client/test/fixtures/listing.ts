// 실제 orca 1.4.310 응답(out/observed/, 커밋 안 함)의 모양을 따라 만든 가짜 값.
// 실제 응답에는 작업 경로·터미널 제목·원격 주소 같은 개인정보가 많아 그대로 커밋하지 않는다.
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
