# Pitter 일 맡기기를 orca `orchestration` 수준으로 맞추는 계획

- 날짜: 2026-12-25
- 상태: 승인(사용자, 2026-12-25). 묶음별 설계는 따로 승인받는다
- 기준: orca 참고 소스 `stablyai/orca@2bff2a6317e7`의 `src/cli/specs/orchestration*.ts`, Pitter `packages/cli/src/tasks.ts`와 `packages/server/src/cli-tasks.ts`·`task-watch.ts`
- 관련: [일 맡기기 설계](../specs/2026-12-20-krill-cli-tasks-design.md), [일 맡기기 결과](../../analysis/38-c7-cli-tasks.md), [잔여 업무 장부](2026-12-24-pitter-remaining-work.md)

## 1. 전제

- **기록은 Pitter 서버가 갖는다.** orca `orchestration.*`을 감싸는 방법은 일 맡기기 설계에서 제외했고 그대로 둔다.
- **맞추는 대상은 기능이다.** 맡은 쪽은 지금처럼 마지막 답의 표시(`pitter: 끝냄`)로 보고한다. orca의 `worker_done` 보고 명령은 들이지 않는다.
- **orca 메서드는 묶음마다 먼저 확인한다.** `packages/orca-client`가 `agentSession.cancel`, `close`, `respondToApproval`, `respondToQuestion`, `setOption`, `worktree.rm`을 이미 부른다. 화면 경로에서만 썼고 작업 경로에서는 불러 보지 않았다. 묶음의 첫 작업에서 시험용 저장소로 확인한다.

## 2. 격차

| orca 기능 | orca 명령 | Pitter 지금 | 묶음 |
| --- | --- | --- | --- |
| 워커 멈춤과 회수 | `worker-stop`, `worker-abandon`, `worker-release`, `worker-keep-open` | `drop`(기다리기만 그만둔다) | O1 |
| 다시 맡기기, 추론 강도 | `worker-start --retry-of`, `--effort` | 없다 | O1 |
| 작업 순서 | `task-create --deps --parent`, `task-list --ready`, `task-update` | 없다 | O2 |
| 목표 단위 묶음 | `run-create`, `run-use`, `run-list`, `run-show` | 채팅별 목록만 있다 | O2 |
| 결정 게이트 | `gate-create`, `gate-resolve`, `gate-list` | 없다 | O3 |
| 권한 요청 답하기 | `approve`, `deny` | `사람을 기다림`으로 보이기만 한다 | O3 |
| 선택지 있는 질문 | `ask --options`, `reply` | 마지막 답의 `질문` 표시 | O3 |
| 여럿에게 보내기, 끼어들기 | `send --to @all`, `--interrupt`, `--delivery` | 작업 하나에 `send` | O4 |
| 소식함, 진행 메모 | `inbox`, `check`, `task-update --note` | 마지막 소식 하나 | O4 |
| 터미널 에이전트에게 맡기기 | `dispatch --to <터미널>`, `worker-start --terminal` | 채팅형만 된다 | O5 |
| 워커가 다시 맡기기 | 중첩 Run | 막혀 있다 | O5 |
| 화면 | orca 앱의 작업 표시 | 없다 | O6 |

## 3. 묶음

묶음마다 설계 승인, 적합성 시험, 구현, 설치본 실사용, 결과 문서(`docs/analysis/`)의 순서로 진행한다. 한 묶음을 써 본 뒤 다음 묶음을 시작한다.

| 묶음 | 내용 | 완료 기준 | 상태 |
| --- | --- | --- | --- |
| **O1** 멈춤과 정리 | `task stop`, `task close`, `task retry`, `--effort` | 맡긴 일 둘 중 하나를 멈추고 다시 맡겨 끝낸다. orca 창을 열지 않는다 | 구현하고 맥북·맥미니에서 확인함. 병합과 설치본 교체 전([설계](../specs/2026-12-25-pitter-task-stop-design.md), [결과](../../analysis/51-o1-task-stop.md)) |
| **O2** 순서와 묶음 | `task start --after`, 앞 일이 실패하면 뒤 일을 `막힘`으로, `task group`, 대기 중인 일을 DB에 저장 | 세 단계짜리 일(구현, 검수, 수정)을 한 번에 맡기고 차례를 끝낸다 | O1을 써 본 뒤 |
| **O3** 질문, 결정, 승인 | `task gate`, 권한 요청에서 멈춘 사실을 맡긴 채팅에 알리기, 선택지 있는 질문 | 워커의 질문이 메인 세션에 먼저 오고, 못 풀면 사용자에게 올라간다 | 써 본 뒤 정한다 |
| **O4** 메시지 | 묶음 전체에 보내기, 끼어들기, 지난 소식 보기 | 설계에서 정한다 | 써 본 뒤 정한다 |
| **O5** 터미널 에이전트와 중첩 | 터미널 에이전트에게 맡기기, Windows 데몬 터미널, 한 단계 중첩 | 설계에서 정한다 | 써 본 뒤 정한다 |
| **O6** 화면 | 데스크톱과 폰의 작업 목록·순서·상태, 화면에서 멈춤·닫기·게이트 답하기, 티켓·팀원 연결 | 설계에서 정한다 | 써 본 뒤 정한다 |

## 4. 정한 것(사용자, 2026-12-25)

- **승인 대리(O3):** 맡긴 에이전트는 워커의 권한 요청을 알림으로 받기만 한다. 허용은 사용자만 한다.
- **중첩(O5):** 한 단계만 푼다. 한 채팅이 동시에 맡기는 일 네 개 한도는 유지한다.
- **순서:** O1과 O2를 먼저 한다. O3부터는 써 본 뒤 정한다.

## 5. 들이지 않는 것

`reset`, `run-use --takeover-legacy`, `dispatch-capability` 토큰, `bot:` 주소. orca 내부 구조에 묶인 것이다.

## 6. 위험

| 위험 | 대응 |
| --- | --- |
| orca 메서드의 동작이 읽은 것과 다르다 | 묶음의 첫 작업에서 시험용 저장소로 불러 본다. 다르면 멈추고 설계를 고친다 |
| 다른 기기에 설치한 옛 명령이 새 상태를 읽지 못한다 | 서버가 버전 차이를 알리는 지금의 안내(`pitter update`)를 쓴다. 묶음마다 옛 명령으로 한 번 불러 본다 |
| 순서가 생기면 서버가 일을 스스로 시작한다 | O2 설계에서 한도, 멈춤, 앱을 다시 켠 뒤의 동작을 먼저 정한다 |
