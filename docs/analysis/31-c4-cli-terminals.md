# C4 krill 명령·스킬(터미널) 점검 결과

- 날짜: 2026-12-19
- 설계: [2026-12-19-krill-cli-terminals-design.md](../superpowers/specs/2026-12-19-krill-cli-terminals-design.md)
- 계획: [2026-12-19-krill-cli-terminals.md](../superpowers/plans/2026-12-19-krill-cli-terminals.md)
- 브랜치: `c4-cli-terminals`

## 만든 것

- **명령**: `krill terminal list`·`create`·`read`·`send`·`close`.
- **보호**: 입력과 닫기는 `krill terminal create`로 만든 터미널에만 된다. 거기서 에이전트가 돌거나, 도는지 확인하지 못하면 막는다.
- **다시 만들기**: `--retry`로 다시 부르면 살아 있는 터미널을 새로 만들지 않고 돌려준다.
- **스킬**: `krill-terminals`(안내문과 본문).

## 실제 orca에서 알게 된 것

- 한가한 맥 셸의 `foregroundProcess`는 `null`이다. 이름이 없다고 막으면 평범한 셸에 입력할 수 없다. 프로세스 표를 읽었다는 근거(`foregroundProcessEvidence`)로 판정한다.
- 맥북이 매우 바쁠 때 orca가 프로세스 표를 읽지 못했고, `sleep`이 도는데도 이름을 `zsh`로 답했다. 이때는 모르는 것으로 보고 다시 확인한다.
- 막 켠 Claude를 `agentStatus`는 두 번 연속 놓쳤지만 같은 때의 근거에는 있었다.

## 시험

| 시험 | 결과 |
| --- | --- |
| 생성·재시도·읽기·입력·Ctrl+C·닫기·에이전트 확인 적합성(macbook·macmini·fileserver) | 통과 |
| `pnpm check` 항목 | 통과(protocol 35, cli 151, orca-client 121, server 296, web 243, desktop 62, browser 37, daemon 65) |
| 설치한 앱으로 실제 확인 | 아직 |
| Claude 실제 확인 | 아직 |
| Codex 실제 확인 | 아직(사용 한도, 12월 22일 08:13 이후) |

## 남은 것

- 확인과 입력 사이의 짧은 틈에 시작된 에이전트는 막지 못한다.
- 생성 응답을 잃었고 그 터미널이 이미 닫혔으면 `--retry`가 새로 만들어 명령을 다시 실행한다.
- krill 데몬의 Windows 터미널은 다루지 않는다.
