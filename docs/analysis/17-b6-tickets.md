# B6 티켓·칸반 점검 결과

- 날짜: 2026-12-19
- 계획: [2026-12-19-krill-b6-tickets.md](../superpowers/plans/2026-12-19-krill-b6-tickets.md)
- 브랜치: `b6-tickets`

## 만든 것

- **티켓 저장**: krill 서버 SQLite `docs` 표(kind `ticket`). 키 `KRL-{n}`은 1부터 올라가고 지워도 다시 쓰지 않는다(`counter` 문서). REST `GET/POST /api/v1/tickets`, `PATCH/DELETE /api/v1/tickets/:id`, WS `tickets.changed`(연결 때 스냅샷 포함). 팀원을 지우면 그 팀원 티켓은 미배정이 된다. 폰(기기 쿠키)도 쓴다.
- **오른쪽 Tickets 탭**(시안 4.0.5절): In progress → To do → Review → Done 묶음, 제목 두 줄·키·태그 알약·담당 점(담당 팀원 상태 색). 탭 배지는 Done이 아닌 티켓 수. 칸반·새 티켓 버튼.
- **칸반 보드**(4.7절): 4열, All·Needs you 필터, 카드 끌어 놓기(열 끝 또는 다른 카드 위), 카드 추가 문구(담당이 Needs you면 `Needs you`, 아니면 링크 글자), `+ Add card`.
- **티켓 대화상자**(시안에 없음): 제목·설명·태그(제안 목록)·담당·상태·링크, `Start with {팀원}`, 두 번 눌러 삭제.
- **팀원에게 시키기**: `Start with`가 티켓을 저장하고 In progress로 옮긴 뒤 팀원 탭에 `KRL-n · 제목` + 설명을 보낸다. 세션이 살아 있으면 그 세션에, 없으면 새 세션(첫 메시지에 지시문)으로.
- **모바일 Tickets**(5.5·5.10절): 하단 탭 Tickets, 필터 All·My agents·Unassigned, `{상태} · {개수}` 묶음 카드, 티켓 시트(상태 네 칸 세그먼트), 머리의 칸반 버튼 → 전체 화면 보드(폭 300 열, 가로 넘김).

## 넣지 않은 것

| 시안 요소 | 이유 |
| --- | --- |
| 팀의 `Tickets to pick up` 자동 집어 가기 | 워크플로우 묶음에서 |
| 모바일 보드의 끌어 놓기 | 가로 넘김과 충돌. 시트의 상태 세그먼트로 옮긴다 |
| PR 링크 열기 | 링크는 글자로만 둔다 |

## 시험

| 시험 | 결과 |
| --- | --- |
| `pnpm check` | 통과(protocol 17, orca-client 67, server 88, web 160, desktop 7) |
| mock e2e | 19 통과(티켓 4 추가: 패널 수치·배지, 칸반 끌어 놓기·Needs you 필터, 새 티켓, 모바일 Tickets·시트·보드) |
| 실제 e2e `tickets.spec`(맥북) | 2 통과: 팀원·티켓 만들기 → Start with → 시험 워크트리에서 `KRL-1 · …`에 PONG 답, 티켓 In progress → 티켓·팀원 지우고 세션 닫기 |
| 실제 e2e 전체(맥북) | 41 통과 |

## 실측으로 고친 것

- 티켓 제목에 `Mac mini`·`Needs you`가 들어가 기존 e2e 선택자가 둘을 잡았다. 정확히 일치로 바꿨다.
- 폰 첫 화면이 Teams가 된 뒤 설정 mock e2e가 `Member settings` 버튼까지 잡았다. 정확히 일치로 바꿨다.
