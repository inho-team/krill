# B6 tickets and kanban implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Create krill's own tickets (KRL-n), view and move them in the right panel list, the kanban board and the mobile list and board, and give work to the assigned member as a ticket.

**Architecture:** Tickets are kept in the same SQLite `docs` table as the B4 teams (kind `ticket`). Every screen sees the same list through REST and WS `tickets.changed`. Extra text such as "Needs you" is not stored but computed from the state of the assigned member. Giving work to a member is B4 `openMember` + sending the first message (ticket prompt).

**Tech Stack:** zod(protocol), Hono·node:sqlite(server), React 19(web), vitest·Playwright.

**Spec:** `docs/superpowers/specs/2026-12-18-krill-design.md` (later bundle "tickets and kanban"), mockup `docs/analysis/01-design-mockup.md` sections 2.3, 4.0.5, 4.7, 5.5 and 5.10.

## Global Constraints

- The web UI does not know orca formats. Tickets are krill's own state, so orca is not called.
- Text in both English and Korean (i18n en/ko). Code comments in Korean.
- Phones (device cookie) can also create and edit tickets.
- `pnpm check` passes before committing. Commits `area(scope): Korean summary`.

## Decided here (not in the mockup, or questions of section 7.2)

- Keys are `KRL-{n}`; n goes up from 1 and is not reused after deletion.
- 4 states: `todo`, `progress`, `review`, `done` (kanban columns). The right panel and mobile list group in the order In progress → To do → Review → Done (the mockup's list has no Review group, but it shows if there are any).
- Tags are free text (up to 24 characters). GUI, Editor, Windows, Wiki and Release have the mockup colors, the rest are gray.
- Extra text on a card: `Needs you` if the assigned member is in Needs you, otherwise the ticket link (`link`) text if there is one (for example `PR #52`).
- Badge of the Tickets tab on the right = number of tickets that are not Done (Q4).
- The header Needs you pill opens a session as in B4. The kanban `Needs you` filter shows only cards whose assigned member is in Needs you.
- The mobile Tickets header has a kanban button (44×44) (Q4). The mobile filter `My agents` = tickets assigned to members.
- Moving cards in the kanban: drag and drop (desktop) + choosing the state in the ticket dialog or sheet (mobile and keyboard).
- Ticket details are not in the mockup, so a dialog (desktop) and a sheet (mobile) are built: title, description, tags, assignee, state, link, `Start with {member}`, delete (pressed twice).
- `Start with {member}`: moves the ticket to In progress, opens that member's tab and sends the ticket prompt (`KRL-40 · title` + blank line + description). To the member's session if it is alive, otherwise to a new session (with the instructions in the first message).
- Deleting a member makes that member's tickets unassigned.
- Automatic pickup (Tickets to pick up) and workflow integration are in the workflow bundle.

## Review Focus

- When two screens create tickets at the same time, keys do not collide.
- When a member is deleted, that member's tickets show as Unassigned (on both screens).
- If another screen deletes the same ticket during a drag and drop, it is reported rather than failing silently.
- Very long titles and descriptions (limits: title 200, description 8000 characters), an empty title (refused).
- Creating and moving tickets from a phone (device cookie).

---

### Task 1: protocol — ticket types

**Files:** Create `packages/protocol/src/ticket.ts`, test `packages/protocol/test/ticket.test.ts`; Modify `packages/protocol/src/index.ts`, `messages.ts`.

**Produces:** `TICKET_STATUSES`, `TICKET_KEY_PREFIX = 'KRL'`, `TicketInput`, `TicketPatch`, `Ticket {id,number,title,body,tag,status,assigneeId|null,link,order,createdAt,updatedAt}`, `ticketKey(t)`, `TicketsSnapshot {tickets}`, `TicketServerMessage {type:'tickets.changed', tickets}`, `ticketNote(t, members, sessions): 'need' | string | undefined`, `ticketPrompt(t): string`, `sortTickets(list)`(order, number).

- [ ] Tests: schema (empty title refused, 200 character limit, strict), ticketKey, ticketNote (need first, link), ticketPrompt → implement → commit.

### Task 2: server — storage, REST, WS

**Files:** Create `packages/server/src/tickets.ts`, `tickets-routes.ts`, test `test/tickets.test.ts`; Modify `http.ts`, `external.ts`, `index.ts`, `ws.ts`, `teams.ts` (member deletion notice).

**Produces:** `TicketsService` (snapshot, create, patch, delete, unassign(memberId)), 'tickets' event. Routes `GET/POST /api/v1/tickets`, `PATCH/DELETE /api/v1/tickets/:id` (400/404). A snapshot when a WS connects.

- [ ] Tests: numbers go up on creation and deleted numbers are not used, only existing members as assignee, unassigned when a member is deleted, 404 and 400, WS snapshot, creating with a phone cookie → implement → commit.

### Task 3: web — client, store, fake data

**Files:** Modify `apps/web/src/api/client.ts`, `store.ts`, `mock.ts`, `test/fake-client.ts`; test `test/store-tickets.test.ts`.

**Produces:** state `tickets`; actions `createTicket`, `patchTicket`, `deleteTicket`, `startTicket(id): 'started' | 'no-assignee' | 'no-worktree'`.

- [ ] Tests: list read at startup and `tickets.changed`, startTicket (draft tab → the prompt in the first send, live session → sent to that session, state progress) → implement → commit.

### Task 4: desktop — Tickets panel, kanban, ticket dialog

**Files:** Create `apps/web/src/ticket/TicketsPanel.tsx`, `KanbanDialog.tsx`, `TicketDialog.tsx`, `tags.ts`; Modify `App.tsx`, i18n, icons; test `test/tickets-ui.test.tsx`.

- [ ] Tests: panel groups, order and meta (key, tags, assignee dot), badge count, 4 kanban columns, filters, changing state by drag and drop, creating a new ticket, dialog Start → implement → commit.

### Task 5: mobile — Tickets screen, board, sheet

**Files:** Create `apps/web/src/mobile/TicketsScreen.tsx`, `TicketSheet.tsx`, `BoardScreen.tsx`; Modify `MobileApp.tsx`, `SpacesScreen.tsx`, `TeamsScreen.tsx` (turning on the bottom tab Tickets); test `test/mobile-tickets.test.tsx`.

- [ ] Tests: 3 filter chips, group header `In progress · 2`, pressing a card changes the state in the sheet, kanban button → board (column width 300) → implement → commit.

### Task 6: e2e and documents

- [ ] mock e2e: panel dimensions, kanban drag and drop, new ticket, mobile Tickets and board.
- [ ] Real e2e (local Mac): create a member and ticket → Start → an answer in the test worktree → clean up.
- [ ] `pnpm check`, mockup comparison captures, `docs/analysis/17-b6-tickets.md` → commit.
