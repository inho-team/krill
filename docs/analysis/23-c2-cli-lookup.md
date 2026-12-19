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
| `pnpm check` 항목 | 통과(protocol 34, cli 70, orca-client 73, server 200, web 214, desktop 22) |
| `agent.list` 적합성(macbook·macmini·fileserver) | 통과(읽기만) |
| orca 목록과 비교 | 통과. 빌드한 앱의 명령과 임시 서버로 `krill session list`와 `orca agent list`를 세 번 견줬다. 매번 64개였고 ID·상태·워크트리 차이는 0이었다 |
| 세 기기 함께 조회 | 통과(세션 64·0·2개, 워크트리 103개). `(나)`는 한 줄에만 붙었다 |
| `worktree current` | 본 체크아웃과 연결 워크트리의 하위 폴더에서 맞게 답했고, `/`에서는 실패했다 |
| 설치본과 orca 목록 비교 | 통과. 세 번 모두 64개, 차이 0 |
| Claude 실제 확인 | 설명을 고친 뒤 통과. 첫 설명으로는 새 세션이 다른 조회 스킬과 `orca` 명령을 골랐다. `orca` 조회보다 먼저 쓰라고 설명에 적은 뒤에는 새 세션 2개 가운데 2개가 `krill-workspaces`를 골라 `krill`만으로 자기 위치와 다른 세션을 맞게 답했다 |
| 숨은 워크트리 | 통과. 실제 `.claude/worktrees` 안에서 바깥 워크트리로 답하지 않고 실패했다 |
| Codex 실제 확인 | 아직(사용 한도, 12월 22일 08:13 이후) |

## 검토에서 고친 것

- orca가 목록에서 숨긴 워크트리(`.claude/worktrees` 등) 안에서 부르면 바깥 체크아웃을 내 위치로 답했다. 이제 실패하고 이유를 알린다.
- 숨긴 저장소를 `hidden`으로 읽었지만 orca가 주는 값은 `hiddenAt`이다. 화면의 저장소 목록도 같은 코드를 써서, 이제 orca에서 숨긴 저장소가 화면에서도 빠진다.
- `/clear`한 채팅은 목록에 첫 ID로 나와 `(나)`가 붙지 않았다. orca `agent.show`로 첫 ID를 물어 비교한다.
- 제목과 답변이 다른 줄이나 칸을 흉내 낼 수 있었다. 빈 `--worktree`가 전체 목록을 냈다.

## 남은 것

- `/clear`한 실제 채팅에서 `(나)`가 붙는지 확인. 시험 세션에 `/clear`를 명령으로 보낼 수 없었다(`agent_unavailable`).
- 없는 `--repo`나 `--worktree`를 넘겨도 "없다"로 끝난다. 실제로 비어 있는 경우와 구분되지 않는다.
- orca가 SSH로 연 워크트리도 그 orca가 도는 기기의 것으로 표시한다.
