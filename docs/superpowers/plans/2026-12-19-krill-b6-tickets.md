# B6 티켓·칸반 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** krill 고유 티켓(KRL-n)을 만들고, 오른쪽 패널 목록·칸반 보드·모바일 목록·보드에서 보고 옮기고, 담당 팀원에게 티켓으로 일을 시킨다.

**Architecture:** 티켓은 B4 팀과 같은 SQLite `docs` 표(kind `ticket`)에 둔다. REST와 WS `tickets.changed`로 모든 화면이 같은 목록을 본다. "Needs you" 같은 추가 문구는 저장하지 않고 담당 팀원 상태에서 계산한다. 팀원에게 시키기는 B4 `openMember` + 첫 메시지(티켓 프롬프트) 보내기다.

**Tech Stack:** zod(protocol), Hono·node:sqlite(server), React 19(web), vitest·Playwright.

**Spec:** `docs/superpowers/specs/2026-12-18-krill-design.md`(이후 묶음 "티켓·칸반"), 시안 `docs/analysis/01-design-mockup.md` 2.3·4.0.5·4.7·5.5·5.10절.

## Global Constraints

- 웹 UI는 orca 형식을 모른다. 티켓은 krill 고유 상태라 orca를 부르지 않는다.
- 문구는 영어·한국어 둘 다(i18n en/ko). 코드 주석은 한국어.
- 폰(기기 쿠키)도 티켓을 만들고 고친다.
- 커밋 전 `pnpm check` 통과. 커밋 `영역(범위): 한국어 요약`.

## 정한 것(시안에 없거나 7.2절 질문)

- 키는 `KRL-{n}`, n은 1부터 올라가고 지워도 다시 쓰지 않는다.
- 상태 4개: `todo`·`progress`·`review`·`done`(칸반 열). 오른쪽 패널·모바일 목록은 In progress → To do → Review → Done 순서 묶음(시안은 Review 묶음이 목록에 없지만 있으면 보인다).
- 태그는 자유 글자(최대 24자). GUI·Editor·Windows·Wiki·Release는 시안 색, 나머지는 회색.
- 카드 추가 문구: 담당 팀원이 Needs you면 `Needs you`, 아니면 티켓 링크(`link`)가 있으면 그 글자(예 `PR #52`).
- 오른쪽 Tickets 탭 배지 = Done이 아닌 티켓 수(Q4).
- 헤더 Needs you 알약은 B4대로 세션을 연다. 칸반 `Needs you` 필터는 담당 팀원이 Needs you인 카드만.
- 모바일 Tickets 머리에 칸반 버튼(44×44)을 둔다(Q4). 모바일 필터 `My agents` = 팀원에게 배정된 티켓.
- 칸반에서 카드 옮기기: 끌어 놓기(데스크톱) + 티켓 대화상자·시트의 상태 고르기(모바일·키보드).
- 티켓 상세는 시안에 없어 대화상자(데스크톱)·시트(모바일)를 만든다: 제목, 설명, 태그, 담당, 상태, 링크, `Start with {팀원}`, 삭제(두 번 누름).
- `Start with {팀원}`: 티켓을 In progress로 옮기고 그 팀원 탭을 열어 티켓 프롬프트(`KRL-40 · 제목` + 빈 줄 + 설명)를 보낸다. 팀원 세션이 살아 있으면 그 세션에, 없으면 새 세션(첫 메시지에 지시문)으로.
- 팀원을 지우면 그 팀원의 티켓은 미배정이 된다.
- 자동 집어 가기(Tickets to pick up)·워크플로우 연동은 워크플로우 묶음에서.

## Review Focus

- 두 화면이 동시에 티켓을 만들면 키가 겹치지 않는다.
- 팀원을 지우면 그 팀원 티켓이 Unassigned로 보인다(두 화면 모두).
- 끌어 놓기 도중 다른 화면이 같은 티켓을 지우면 조용히 실패하지 않고 알린다.
- 아주 긴 제목·설명(제목 200, 설명 8000자 제한), 빈 제목(거절).
- 폰(기기 쿠키)으로 티켓 만들기·옮기기.

---

### Task 1: protocol — 티켓 타입

**Files:** Create `packages/protocol/src/ticket.ts`, test `packages/protocol/test/ticket.test.ts`; Modify `packages/protocol/src/index.ts`, `messages.ts`.

**Produces:** `TICKET_STATUSES`, `TICKET_KEY_PREFIX = 'KRL'`, `TicketInput`, `TicketPatch`, `Ticket {id,number,title,body,tag,status,assigneeId|null,link,order,createdAt,updatedAt}`, `ticketKey(t)`, `TicketsSnapshot {tickets}`, `TicketServerMessage {type:'tickets.changed', tickets}`, `ticketNote(t, members, sessions): 'need' | string | undefined`, `ticketPrompt(t): string`, `sortTickets(list)`(order, number).

- [ ] 시험: 스키마(빈 제목 거절, 200자 제한, strict), ticketKey, ticketNote(need 우선, link), ticketPrompt → 구현 → 커밋.

### Task 2: server — 저장·REST·WS

**Files:** Create `packages/server/src/tickets.ts`, `tickets-routes.ts`, test `test/tickets.test.ts`; Modify `http.ts`, `external.ts`, `index.ts`, `ws.ts`, `teams.ts`(팀원 삭제 알림).

**Produces:** `TicketsService`(snapshot, create, patch, delete, unassign(memberId)), 'tickets' 이벤트. 라우트 `GET/POST /api/v1/tickets`, `PATCH/DELETE /api/v1/tickets/:id`(400/404). WS 연결 때 스냅샷.

- [ ] 시험: 만들기 번호 증가·지운 번호 안 씀, 담당은 있는 팀원만, 팀원 삭제 시 미배정, 404·400, WS 스냅샷, 폰 쿠키로 만들기 → 구현 → 커밋.

### Task 3: web — 클라이언트·store·가짜 데이터

**Files:** Modify `apps/web/src/api/client.ts`, `store.ts`, `mock.ts`, `test/fake-client.ts`; test `test/store-tickets.test.ts`.

**Produces:** state `tickets`; actions `createTicket`, `patchTicket`, `deleteTicket`, `startTicket(id): 'started' | 'no-assignee' | 'no-worktree'`.

- [ ] 시험: 시작 때 목록 읽기·`tickets.changed`, startTicket(초안 탭 → 첫 보내기에 프롬프트, 살아 있는 세션 → 그 세션에 보내기, 상태 progress) → 구현 → 커밋.

### Task 4: 데스크톱 — Tickets 패널·칸반·티켓 대화상자

**Files:** Create `apps/web/src/ticket/TicketsPanel.tsx`, `KanbanDialog.tsx`, `TicketDialog.tsx`, `tags.ts`; Modify `App.tsx`, i18n, icons; test `test/tickets-ui.test.tsx`.

- [ ] 시험: 패널 묶음·순서·메타(키·태그·담당 점), 배지 수, 칸반 4열·필터·끌어 놓기로 상태 바꿈, 새 티켓 만들기, 대화상자 Start → 구현 → 커밋.

### Task 5: 모바일 — Tickets 화면·보드·시트

**Files:** Create `apps/web/src/mobile/TicketsScreen.tsx`, `TicketSheet.tsx`, `BoardScreen.tsx`; Modify `MobileApp.tsx`, `SpacesScreen.tsx`·`TeamsScreen.tsx`(하단 탭 Tickets 켜기); test `test/mobile-tickets.test.tsx`.

- [ ] 시험: 필터 칩 3개, 묶음 머리 `In progress · 2`, 카드 누르면 시트에서 상태 바꾸기, 칸반 버튼 → 보드(열 폭 300) → 구현 → 커밋.

### Task 6: e2e·문서

- [ ] mock e2e: 패널 수치, 칸반 끌어 놓기, 새 티켓, 모바일 Tickets·보드.
- [ ] 실제 e2e(맥북): 팀원·티켓 만들기 → Start → 시험 워크트리에서 답 → 정리.
- [ ] `pnpm check`, 시안 대조 캡처, `docs/analysis/17-b6-tickets.md` → 커밋.
