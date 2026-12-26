// Fake values modeled on the shape of real agent.list responses. Real titles, answers and paths are not committed.
const row = {
  orcaSessionId: 'sess-1',
  kind: 'chat',
  agent: 'claude',
  state: 'working',
  worktreeId: 'repo-1::/p/krill',
  workspace: 'krill',
  repo: 'krill',
  hostId: 'local',
  paneKey: 'tab-1:leaf-1',
  title: 'Query design',
  lastAssistantMessage: 'Reading',
  updatedAt: 5,
}
const { repo: _repo, ...noRepo } = row

export const openAgentRow = row
export const openAgentsFixture = {
  agents: [
    row,
    { ...row, orcaSessionId: 'sess-2', kind: 'terminal', agent: 'codex', state: 'blocked' },
    { ...row, orcaSessionId: 'sess-3', kind: 'terminal', agent: 'codex', state: 'waiting' },
    { ...row, orcaSessionId: 'sess-4', kind: 'terminal', agent: 'codex', state: 'done' },
    {
      ...noRepo,
      orcaSessionId: null,
      kind: 'terminal',
      agent: null,
      state: 'done',
      title: null,
      lastAssistantMessage: null,
    },
  ],
  truncated: false,
  hostScope: { hostIds: ['local'], omittedHostIds: [] },
}
