# krill B4 팀·팀원·Needs you Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 시안 4.0.3(Agents 탭 팀·팀원), 4.6(팀원 설정), 4.10(새 팀), 5.1(모바일 팀), 5.9(모바일 팀원 설정), 5.14(모바일 새 팀)와 헤더 Needs you를 실제 데이터로 만든다.

**Architecture:** 팀·팀원은 krill 고유 상태로 서버 SQLite에 둔다. 팀원을 시작하면 서버가 orca 에이전트 세션을 만들고(첫 메시지 앞에 팀원 지시문), 팀원↔세션을 묶어 둔다. 팀원 상태는 묶인 세션의 orca 상태에서 계산한다. 바뀌면 WebSocket `teams.changed`로 모든 화면(폰 포함)에 알린다.

**Tech Stack:** zod, Hono, node:sqlite, ws, React 19, vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-18-krill-design.md`(팀·팀원은 "이후 묶음"), 시안 `docs/analysis/01-design-mockup.md` 2.2·2.3·4.0.3·4.6·4.10·5.1·5.9·5.14절.

## Global Constraints

- 상태 배지: need `Needs you`(redbg/redtext), work `In progress`(tagamber/hash), done `Done`(tagblue/blue), idle `Idle`(taggray/text4).
- 팀원 아바타: 이름 첫 글자, 팀원색, 흰 글자. 기본 팀원색 6개 `#D0694A #4B76D1 #348F63 #8455C9 #5B6675 #B8507A`.
- 팀 색 4개: purple·blue·green·orange(`var(--purple)` `var(--blue)` `var(--green)` `#F07454`).
- 팀원은 여러 팀에 속할 수 있고 팀장은 ★. 팀장은 새 팀 대화상자에서 칩의 ★을 눌러 정한다(Q10 판단).
- 실사용 orca 세션을 시험이 건드리지 않는다. 실제 e2e는 시험 워크트리(`krill-conf-`)에서만 팀원 세션을 만든다.

## 판단(계획 단계)

- 상태 계산 `memberStatus(member, sessions)`: 묶인 세션이 없거나 사라졌으면 `idle`; 있으면 attention→`need`, working→`work`, idle·unknown→`done`.
- 팀원 한 줄 메시지: 세션의 `lastMessage` → `title` → 역할 순. 세션이 없으면 `Not started`.
- 팀원 행을 누르면: 세션이 살아 있으면 그 탭을 열고, 없으면 고른 워크트리(없으면 팀 기본 스페이스)에 그 팀원의 새 에이전트 탭을 연다(첫 보내기 때 세션 생성). 모바일도 같다(Q16: 누른 팀원의 세션으로).
- 세션이 시작될 때 orca에 보내는 첫 메시지: `지시문 + 빈 줄 + 사용자가 쓴 글`. 지시문이 비면 사용자 글만.
- `Auto-write`는 시안의 틀과 역할별 의무 문구로 화면에서 만든다(LLM 호출 없음). 역할 입력은 팀원 설정에 넣는다(Q8: 칩 대신 입력 한 줄).
- 워크플로우 버튼·`Edit workflow`·`Create and edit workflow`·`Tickets to pick up`·팀 워크플로우 카드: 값은 저장하고 버튼은 비활성(`Coming with workflows`). 워크플로우·티켓 묶음에서 연다.
- `+ Connect another engine` → 설정 Connected AI.
- Needs you 알약: 누르면 Needs you인 첫 세션 탭을 연다(Q9).
- 팀에 속하지 않은 orca 세션은 Agents 탭 아래 `Other sessions`에 기기별로 남긴다(지금 화면).
- 모바일 하단 탭 Teams를 연다. Tickets는 계속 다음 묶음 안내.

## Review Focus

- 팀원이 묶인 세션을 orca에서 닫거나 기기가 끊기면: 팀원은 `Idle`로 돌아가고, 다시 누르면 새 세션을 시작한다.
- 같은 팀원을 두 화면(맥·폰)이 동시에 시작: 마지막 묶음만 남고 둘 다 화면에 같은 결과가 보인다(teams.changed).
- 팀을 지우면 팀원은 남고 그 팀 소속만 빠진다. 팀원을 지우면 모든 팀의 멤버·팀장에서 빠진다.
- 이름에 한글·공백·이모지, 빈 이름(거절), 아주 긴 이름(64자 제한).
- 폰(기기 쿠키)도 팀·팀원을 만들고 고칠 수 있다.

---

### Task 1: 프로토콜 — 팀·팀원

Files: Create `packages/protocol/src/team.ts`, test `packages/protocol/test/team.test.ts`; Modify `index.ts`, `agent.ts`(agent.create에 `memberId?`), `messages.ts`(ServerMessage에 `teams.changed`).

Produces: `TEAM_COLORS`, `MEMBER_COLORS`, `Team`, `Member`, `TeamsSnapshot {teams, members}`, zod `TeamInput`·`TeamPatch`·`MemberInput`·`MemberPatch`, `memberStatus(m, sessions): 'need'|'work'|'done'|'idle'`, `memberSession(m, sessions): AgentSummary|undefined`, `composeFirstMessage(instructions, text)`.

- [ ] 시험: 입력 검증(빈 이름 거절, 65자 거절, 한글·이모지 허용, 모르는 필드 거절), 상태 계산 네 경우, 세션 사라짐 → idle, 첫 메시지 합치기. → 구현 → 커밋.

### Task 2: 서버 — 저장·REST·세션 묶기

Files: Create `packages/server/src/teams.ts`(TeamsService: SQLite `teams`·`members` 표, EventEmitter `teams`), `teams-routes.ts`, test `test/teams.test.ts`; Modify `store.ts`(db 노출 또는 표), `http.ts`, `ws.ts`(agent.create memberId → 지시문 붙이고 묶기, teams.changed 전송), `index.ts`, `external.ts`.

Produces: `GET /api/v1/teams → TeamsSnapshot`, `POST /api/v1/teams`, `PATCH/DELETE /api/v1/teams/:id`, `POST /api/v1/members`, `PATCH/DELETE /api/v1/members/:id`; 모두 TeamsSnapshot을 돌려준다.

- [ ] 시험: CRUD, 팀 삭제 시 팀원 유지, 팀원 삭제 시 팀 멤버·팀장에서 빠짐, 잘못된 입력 400, 없는 id 404, agent.create memberId → createAgentSession text에 지시문, member.session 저장과 teams.changed, 폰도 생성 가능. → 구현 → 커밋.

### Task 3: 웹 — 팀 상태

Files: Modify `apps/web/src/api/client.ts`(teams API), `store.ts`(teams·members 상태, teams.changed, `startMember`, `openMember`, sendAgent가 tab.memberId를 실어 보냄), `mock.ts`(시안 2.3 데이터), `test/fake-client.ts`; test `test/store-teams.test.ts`.

- [ ] 시험: 시작 시 팀 읽기, teams.changed 반영, openMember(세션 살아 있음 → attach, 없음 → 고른 워크트리에 agent 탭 memberId·engine·model·이름), 워크트리 없으면 팀 기본 스페이스, 둘 다 없으면 알림, 첫 보내기에 memberId. → 구현 → 커밋.

### Task 4: 웹 — Agents 탭 팀·팀원과 Needs you

Files: Modify `apps/web/src/chrome/AgentsPanel.tsx`, `Header.tsx`, `App.tsx`, i18n; test `test/agents-panel.test.tsx`.

- [ ] 시험: 팀 머리(이름·인원·접기), 팀원 행(아바타 첫 글자·배지 네 가지·엔진 표식·메시지 need면 빨강), 행 누르면 openMember, 연필 → 팀원 설정, `Other sessions`에 팀원 아닌 세션, Needs you 알약 누르면 첫 attention 세션 attach. → 구현 → 커밋.

### Task 5: 웹 — 팀원 설정·새 팀 대화상자

Files: Create `apps/web/src/team/MemberDialog.tsx`, `NewTeamDialog.tsx`, `autowrite.ts`; test `test/team-dialogs.test.tsx`.

- [ ] 시험: 새 팀원 저장(이름·팀·역할·엔진·성격·지시문), 기존 팀원 수정, 빈 이름이면 Save 비활성, Auto-write 결과가 시안 틀과 역할 문구, 한 번 쓰면 `Rewrite`, 엔진 목록에서 고르기, 팀원 지우기(확인 버튼 두 번); 새 팀 이름·색·owns·멤버 칩 토글·★ 팀장·기본 스페이스·워크플로우 카드 저장, Create and edit workflow 비활성. → 구현 → 커밋.

### Task 6: 모바일 — Teams 화면·시트

Files: Create `apps/web/src/mobile/TeamsScreen.tsx`, `MemberSheet.tsx`, `NewTeamSheet.tsx`; Modify `MobileApp.tsx`, `SpacesScreen.tsx`(하단 탭 공용으로), test `test/mobile.test.tsx`.

- [ ] 시험: 하단 탭 Teams 활성, 사용량 카드(누르면 설정), 팀 머리·팀원 행(40 아바타), 행 누르면 openMember 후 세션 화면, 연필 → 시트에서 이름·엔진 저장, + New team 시트에서 이름·멤버·워크플로우 카드로 생성. → 구현 → 커밋.

### Task 7: e2e·문서

- [ ] mock e2e: Agents 탭 팀원 행 크기(시안), 새 팀·새 팀원 만들기, 모바일 Teams.
- [ ] 실제 e2e(맥북): 팀·팀원 만들기 → 시험 워크트리에서 팀원 시작(짧은 질문) → 팀원 상태가 In progress/Done으로 바뀜 → 정리(팀·팀원 삭제, 세션 닫기).
- [ ] `pnpm check`, 시안 대조 캡처, `docs/analysis/16-b4-teams.md` → 커밋.
