# C2 krill 명령·스킬(기기·워크트리·세션 조회) 점검 결과

- 날짜: 2026-12-19
- 설계: [2026-12-19-krill-cli-lookup-design.md](../superpowers/specs/2026-12-19-krill-cli-lookup-design.md)
- 계획: [2026-12-19-krill-cli-lookup.md](../superpowers/plans/2026-12-19-krill-cli-lookup.md)
- 브랜치: `c2-cli-lookup`

## 만든 것

- **명령**: `krill host list`, `krill worktree list·current`, `krill session list·show`. 조회만 한다.
- **orca 조회**: `agent.list`로 채팅형과 터미널형 에이전트를 함께 읽는다.
- **여러 기기**: 동시에 읽고 기기마다 7초까지 기다린다. 읽지 못한 기기는 이유와 함께 결과에 남긴다.
- **스킬**: `krill-workspaces`(안내문과 본문).

## 시험

| 시험 | 결과 |
| --- | --- |
| `pnpm check` 항목 | 아직 |
| `agent.list` 적합성(macbook·macmini·fileserver) | 통과(읽기만) |
| orca 목록과 비교 | 아직 |
| Claude 실제 확인 | 아직 |
| Codex 실제 확인 | 아직(사용 한도) |
