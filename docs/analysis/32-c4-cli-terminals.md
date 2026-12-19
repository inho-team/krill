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
- 맥에서 `node`가 돌면 `agentStatus`가 6.5초 걸렸다. 프로세스 표를 읽었으면 2초까지만 기다린다.
- Windows PowerShell은 Ctrl+C 직후에 보낸 글을 가끔 버리고 Enter만 받았다(이 순서로 한 적합성 시험 6번 가운데 3번). 프롬프트가 돌아온 뒤 입력하게 스킬에 적었다.

## 검토에서 고친 것

- 근거를 주지 않는 orca의 프로그램 이름을 믿고 "에이전트 없음"으로 봤다. 이제 모르는 것으로 보고 막는다. Windows에서는 이름이 에이전트이면 막는다.
- 에이전트 확인이 길어지면 명령이 포기한 뒤에 입력될 수 있었다. 확인에 15초 제한을 두고 넘으면 입력하지 않는다.
- 생성 중 orca가 오류를 주면 요청 ID가 나오지 않아, 새로 만들면 둘이 될 수 있었다.
- 글만 들어가고 Enter가 실패한 경우를 입력이 안 된 것으로 알렸다.

## 시험

| 시험 | 결과 |
| --- | --- |
| 생성·재시도·읽기·입력·Ctrl+C·닫기·에이전트 확인 적합성(macbook·macmini·fileserver) | 통과 |
| `pnpm check` 항목 | 통과. main을 합친 뒤 protocol 42, cli 151, orca-client 169, server 376, web 316, desktop 64, browser 37, daemon 92 |
| 설치한 앱으로 실제 확인 | 아직 |
| Claude 실제 확인 | 아직 |
| Codex 실제 확인 | 아직(사용 한도, 12월 22일 08:13 이후) |

## 남은 것

- 확인과 입력 사이의 짧은 틈에 시작된 에이전트는 막지 못한다.
- 생성 응답을 잃었고 그 터미널이 이미 닫혔으면 `--retry`가 새로 만들어 명령을 다시 실행한다.
- Ctrl+Z로 멈춰 둔 에이전트는 알아보지 못한다.
- 이미 닫힌 터미널도 같은 요청 ID로 `--retry`하면 "열었다"고 답한다.
- `--json` 출력은 U+0080~U+009F 제어 문자를 그대로 낸다(ESC는 이스케이프된다). 다른 조회 명령도 같다.
- krill 데몬의 Windows 터미널은 목록에 나오지 않고 다룰 수 없다. 스킬에 적었다.
