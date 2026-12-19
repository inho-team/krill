# B1b 에이전트 탭 실사용 점검 결과

- 날짜: 2026-12-19
- 계획: [2026-12-19-krill-b1b-agent-tab.md](../superpowers/plans/2026-12-19-krill-b1b-agent-tab.md)
- 브랜치: `b1b-agent-tab`
- 설치본: `apps/desktop/dist/mac-arm64/krill.app`(281MB, adhoc 서명)을 맥북 `/Applications/krill.app`에 다시 설치

## 만든 것

- orca 구조화 에이전트 세션(`agentSession.*`)을 krill 형식으로 번역하는 연결기(`packages/orca-client`의 `agent-session.ts`, `agent-items.ts`). 화면은 orca 형식을 모른다.
- 서버: 기기마다 세션 상태 구독(`AgentStatusWatcher`)과, 화면 여럿이 세션 구독 하나를 나눠 보는 중계(`AgentRelay`). 항목은 itemId마다 가장 큰 revision만 남긴다.
- 화면: 에이전트 탭(대화 목록·도구 카드·승인 카드·컴포저·모델 메뉴·컨텍스트 링·정지), 왼쪽 Agents 패널(기기별 세션, 상태 배지), + 메뉴의 Start agent·Attach, 헤더 `Needs you` 알약, 탭 점 색, 탭 문맥 메뉴의 `Open in terminal`·`Close session`.

## 적합성 시험

`KRILL_CONFORMANCE_HOST=<기기> [KRILL_CONFORMANCE_AGENT=codex] pnpm --filter @krill/orca-client conformance agent`

| 시험 | 맥북(1.4.310) | 맥미니(1.4.295) | 파일서버(1.4.295) |
| --- | --- | --- | --- |
| `agentSession.agents`에 시험 에이전트가 있다 | 통과 | 통과 | 통과 |
| 첫 메시지로 만들고 답을 받는다, 이어 보내기 | 통과 | 통과 | 실패(로그인 안 됨) |
| 도는 turn을 정지한다 | 통과 | 통과 | 통과 |
| 도구 승인 카드가 오면 거절로 닫힌다 | 통과(카드 안 옴) | 통과(카드 안 옴) | 실패(로그인 안 됨) |
| 새 세션 전 모델 목록을 읽는다 | 통과 | 통과 | 통과 |

- **승인 카드 경로는 실기에서 확인하지 못했다.** 맥북과 맥미니 모두 Bash를 자동 허용하는 권한 설정이라 카드가 오지 않았다. orca에서 권한은 세션 시작 설정이고 `agentSession.setOption`으로 바꿀 수 없어서 시험이 바꿀 수 없다. 번역(`approval` 항목)과 응답(`agentSession.respondToApproval`, 지문 메서드 `agentSession.respondTo:approval`)은 단위 시험으로만 확인했다.
- **파일서버는 Claude Code와 Codex 모두 로그인되어 있지 않다.** orca가 `Claude isn't signed in. Run claude auth login…`과 `Codex isn't signed in. Run codex login.` 상태 줄을 보낸다. 시험은 이 문장으로 바로 실패하게 했다. 사용자가 파일서버에서 로그인해야 쓸 수 있다.

## e2e

`KRILL_E2E_HOST=<기기> KRILL_E2E_AGENT=1 pnpm --filter @krill/web e2e agent`

실제 krill 서버를 띄우고 시험 워크트리에서 Claude Code 세션을 만든다. 서버는 시험 워크트리 세션만 Agents 패널에 내보낸다(실사용 대화가 화면·캡처에 나오지 않게).

| 시험 | 맥북 | 맥미니 |
| --- | --- | --- |
| `starts claude and shows answer`(PONG) | 통과 | 통과 |
| `follow-up appears`(PING) | 통과 | 통과 |
| `stop button stops` | 통과 | 통과 |
| `agents panel lists the session` | 통과 | 통과 |
| `open in terminal opens a terminal tab`(`claude --resume <id>`) | 통과 | 통과 |

끝나면 탭 문맥 메뉴의 `Close session`으로 세션을 닫고(닫힘 여부는 따로 확인하지 않음), 서버가 시험 워크트리를 지운다(맥북 `krill-conf-60e42f`, 맥미니 `krill-conf-9c59f8` 삭제 로그 확인). 파일서버는 에이전트 로그인이 없어 돌리지 않았다.

e2e에서 찾은 것: 새 세션 탭 이름이 `claude`로 남았다. 세션 목록이 오면 탭 이름을 orca 세션 제목으로 맞추게 고쳤다(`agent tab title follows the session title`).

## 시안 비교(4.2절)

`pnpm --filter @krill/web e2e agent-mock`(가짜 API 견본 세션, 1440×900)

| 항목 | 시안 | krill |
| --- | --- | --- |
| 컴포저 상자 | x 324–1035, y 740–848 | ±4 안(처음에는 textarea 기본 padding 때문에 y 735, 고침) |
| 사용자 말풍선 | r12, `padding: 10px 14px`, 바탕 `var(--active)` | 같음 |
| 도구 카드 | r8, `padding: 10px 12px` | 같음 |
| 컴포저 | r18, `padding: 12px 10px 10px 16px` | 같음 |
| 대화 폭 | 최대 760 | 같음 |

시안과 다른 점(판단):

- 답변 아바타와 플레이스홀더·정지 이름은 팀원 이름 대신 엔진(`C`, `Claude Code`)이다. 팀원·팀은 뒤 묶음이다.
- 첨부·권한·음성 버튼은 모양만 있고 누를 수 없다("다음 묶음" 툴팁).
- 모델 버튼은 세션을 열 때 `agentSession.options`를 한 번 읽어 모델 이름(예: `Opus 5.5 Medium`)을 쓴다. 상태 요약에는 모델 id만 온다.

## 남은 위험(B1c 이후)

1. 승인 카드 실기 미확인(위). 권한을 묻게 설정된 기기가 생기면 적합성 시험 4번이 그대로 확인한다.
2. 질문(`question`) 항목은 보이기만 하고 답할 수 없다. orca의 질문 응답 메서드는 아직 붙이지 않았다.
3. 휴대폰 화면의 에이전트 탭은 B1c에서 만든다.
4. 첨부(이미지)·권한·음성은 다음 묶음이다.
5. 설치본은 이번에 띄워 보지 않았다. e2e가 같은 서버 코드와 빌드된 화면(`dist`)으로 돌았다.
