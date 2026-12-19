# B7 워크플로우 점검 결과

- 날짜: 2026-12-19
- 계획: [2026-12-19-krill-b7-workflows.md](../superpowers/plans/2026-12-19-krill-b7-workflows.md)
- 브랜치: `b7-workflows`

## 만든 것

- **워크플로우 저장**: krill 서버 SQLite `docs` 표(kind `workflow`, `workflowRun`). 소유자(팀 또는 팀원) 하나에 워크플로우 하나. 처음 열 때 틀로 만든다(팀 `release`·`review`·`blank`, 팀원 `routine`). REST `GET /api/v1/workflows`, `POST /ensure`, `PUT/DELETE /:id`, `POST /:id/on`, `POST /:id/run`, `POST /api/v1/runs/:id/decide|cancel`, WS `workflows.changed`·`workflow.notice`. 팀·팀원을 지우면 그 워크플로우도 지운다.
- **노드 20종**(트리거·에이전트·사람·흐름·동작 다섯 묶음). 실행할 수 없는 `trigger.pr`·`trigger.webhook`은 "Coming soon"으로 두고, 들어 있으면 켜거나 시험 실행할 수 없다.
- **실행기**: 트리거에서 선을 따라간다. 갈래(`human.*`, Condition, Loop)는 결과 라벨이 같은 선으로, 합류는 앞 경로가 다 끝난 뒤 한 번만. 에이전트 단계는 팀원 세션(없으면 새 세션)에 보내고 `working`을 본 뒤 `idle`이 되면 끝(기본 제한 30분). 같은 팀원의 단계는 차례로. Git·PR·shell은 앞 에이전트 단계의 팀원에게 맡긴다. Wait, HTTP POST, 폰 알림, 티켓 바꾸기, 사람 확인(Approve·Reject)까지 실행한다. 서버가 다시 켜지면 돌던 실행은 실패로 닫는다. 워크플로우마다 끝난 실행 20개만 남긴다.
- **데스크톱 편집기**(시안 4.8절): 팔레트(Nodes·Variables), 캔버스(끌어 옮기기·포트 끌어 잇기·팔레트에서 끌어 놓기, 방향 따라 꺾이는 선), 속성 칸(종류별 입력·잇기·갈래 라벨·삭제), 범위 세그먼트·소유자 고르기·On·Test run·Save, 아래 Recent runs(결정 버튼·Cancel run).
- **모바일**(5.9절): 단계 목록, 결정 카드, Test·On, `+ Add step` 시트.

## 넣지 않은 것

| 시안 요소 | 이유 |
| --- | --- |
| PR 열림·Webhook 트리거 | 받을 통로가 아직 없다(Cloudflare 묶음 뒤) |
| 모바일 캔버스 편집 | 작은 화면에서는 단계 목록과 덧붙이기만 |
| 실행 중 노드 진행 애니메이션 | 단계 배지 색으로만 보인다 |

## 시험

| 시험 | 결과 |
| --- | --- |
| `pnpm check` | 통과(protocol 26, orca-client 67, server 123, web 181, desktop 7) |
| mock e2e | 21 통과(워크플로우 2 추가: 편집기 끌어 놓기·저장, 모바일 단계·결정) |
| 실제 e2e `workflows.spec`(맥북) | 통과: 팀원·팀 만들기 → Manual → Assign(PONG) → Phone alert → Test run → 알림·Done, 팀원 세션에 PONG 답 → 정리 |
| 실제 e2e 전체(맥북) | 42 통과, 2 실패. `terminal.spec` 큰 출력 시험은 다시 돌리면 통과(흔들림). `git.spec`은 입력 끝과 Enter가 빠져 세 번 연속 실패하는데, origin/main에서도 같아 이번 묶음 이전 문제다 |

## 실측으로 고친 것

- 에이전트 단계가 바로 끝났다. 세션 상태가 `working` → `undefined`(watcher 목록에서 잠깐 빠짐)로 바뀌어 "working 아님 = 끝"이 잘못 맞았다. `idle`만 끝으로 본다.
- "Manual run"이 팔레트의 "Add Manual run"과 함께 잡혀 선택자를 정확히 일치로 바꿨다. 고친 편집기는 Esc를 두 번 눌러야 닫혀 정리 단계를 고쳤다.

## 최종 리뷰 반영

| 지적 | 고친 내용 | 시험 |
| --- | --- | --- |
| 갈래 하나가 바로 끝나면 다른 갈래가 시작되기 전에 실행이 닫혔다 | 가장 바깥 `complete`에서만 끝났는지 본다 | 리뷰 1 |
| 합류가 직전 노드만 봐서 긴 갈래보다 먼저, 두 번 돌았다 | 앞 경로 조상 전체가 끝날 때까지 미룬다 | 리뷰 2 |
| 두 워크플로우가 티켓 상태를 끝없이 주고받았다 | 워크플로우가 낸 사건의 사슬을 2단계로 제한 | 리뷰 3 |
| 같은 팀원 단계 둘이 한 세션에 동시에 가서 첫 idle에 둘 다 끝났다. Schedule 실행이 겹쳤다 | 팀원 단계는 차례로 보낸다(제한 시간은 보낼 때부터). 돌던 실행이 있으면 Schedule을 건너뛴다 | 리뷰 4 두 개 |
| 보관 한도가 기다리는 실행까지 지웠다 | 끝난 실행 중 오래된 것부터 지운다 | 리뷰 5 |
| 고친 채 소유자·범위를 바꾸면 확인 없이 버렸다 | Discard changes를 먼저 묻는다 | 리뷰 6 |

다음 묶음으로 미룬 작은 지적: 보내기 전부터 working이던 에이전트는 제한 시간까지 기다릴 수 있다, 대기 노드가 두 번 실행될 수 있는 경합, 사람 확인 노드 둘이 함께 기다리면 `need` 하나를 덮어쓴다, Wait 노드에 다시 들어가면 옛 타이머가 남는다, attention 시간도 제한 시간에 들어간다, 캔버스 끌기에 pointer capture가 없다, 저장 중 고친 내용이 저장 완료 때 사라진다, 모바일 `+ Add step`이 닿지 않는 노드 뒤에 붙을 수 있다.

판단으로 둔 것: Cancel은 이미 보낸 에이전트 작업을 멈추지 않는다(세션은 사용자 것). Daily는 서버 지역 시각이고 잠든 동안 놓친 분은 건너뛴다. shell 종료 코드로 갈래를 나누지 않는다. 사라진 세션은 제한 시간이 닫는다. 없는 실행에 decide는 400.
