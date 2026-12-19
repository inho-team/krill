# C1 krill 명령·스킬(티켓) 점검 결과

- 날짜: 2026-12-19
- 설계: [2026-12-19-krill-cli-tickets-design.md](../superpowers/specs/2026-12-19-krill-cli-tickets-design.md)
- 계획: [2026-12-19-krill-cli-tickets.md](../superpowers/plans/2026-12-19-krill-cli-tickets.md)
- 브랜치: `c1-cli-tickets`

## 만든 것

- **명령**: `krill ticket list·show·create·update`, `krill skills list·get`. `--json`을 지원한다. 종료 코드는 0 성공, 1 실행 실패, 2 잘못된 사용법이다.
- **서버 경로**: 로컬 포트에만 `/cli/v1/tickets`를 둔다. 앱을 켤 때마다 명령 전용 토큰을 만들어 `cli.json`(0600)에 쓰고 끌 때 지운다. 이 토큰은 화면 API에 통하지 않고, 외부 포트에는 경로가 없다.
- **스킬**: 설치용 안내문(`packages/cli/stubs`)과 앱 버전에 맞는 본문(`packages/cli/src/skills`).
- **앱 포함**: 맥 설치본의 `Contents/Resources/cli`. 앱에 든 Node로 실행한다. Windows 앱은 서버가 없는 원격 창이라 넣지 않는다.

## 시험

| 시험 | 결과 |
| --- | --- |
| `pnpm check` 항목 | 통과(protocol 32, cli 42, orca-client 67, server 155, web 207, desktop 18) |
| Claude 실제 확인 | 통과. `KRL-n 처리해줘`만 보냈다. 스킬 → 본문 → 티켓 읽기 → In progress → 작업 → 다시 읽기 → Review 순서로 했고, 열어 둔 칸반이 새로고침 없이 따라왔다 |
| Codex 실제 확인 | **못 했다**. 세션이 사용 한도 초과로 시작 직후 끝났다. 티켓은 바뀌지 않았다 |
| Codex 샌드박스(`codex sandbox`) | 접속이 막히고 "권한을 올려 같은 명령을 다시 실행한다" 안내가 나온다 |

## 남은 것

- Codex로 같은 확인을 다시 한다.
- 시험한 Codex 세션에는 스킬 159개가 모두 설명 없이 이름만 전달됐다. `KRL-n`만 보고 `krill-tickets`를 고를지는 확인하지 못했다. 안 되면 `Start with` 프롬프트에 스킬 이름을 넣는 방법이 있다.
- 샌드박스 안에서는 Electron이 stderr에 `codesign_util.cc` 줄을 하나 더 낸다. stdout의 JSON에는 섞이지 않는다.
- 앱에 SIGTERM을 한 번 보내면 서버는 닫히지만 프로세스가 12초 뒤에도 남는다. 두 번째 신호에는 끝난다. 이번 변경 전 앱도 같다.

## 넣지 않은 것

다른 기기에서 사용, 티켓 댓글, 삭제, 담당 변경, Windows용 명령, 설정 화면의 설치 버튼.
