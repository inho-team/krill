// 실제 agent.list 응답의 모양을 따라 만든 가짜 값. 실제 제목·답변·경로는 커밋하지 않는다.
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
  title: '조회 설계',
  lastAssistantMessage: '읽는 중',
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
