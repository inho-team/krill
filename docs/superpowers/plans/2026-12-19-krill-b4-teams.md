# krill B4 teams, members and Needs you Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build mockup sections 4.0.3 (Agents tab teams and members), 4.6 (member settings), 4.10 (new team), 5.1 (mobile teams), 5.9 (mobile member settings) and 5.14 (mobile new team), and the header Needs you, with real data.

**Architecture:** Teams and members are krill's own state, kept in the server SQLite. Starting a member makes the server create an orca agent session (with the member's instructions before the first message) and bind member↔session. A member's state is computed from the orca state of the bound session. When it changes, every screen (phones included) is told through WebSocket `teams.changed`.

**Tech Stack:** zod, Hono, node:sqlite, ws, React 19, vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-18-krill-design.md` (teams and members are a "later bundle"), mockup `docs/analysis/01-design-mockup.md` sections 2.2, 2.3, 4.0.3, 4.6, 4.10, 5.1, 5.9 and 5.14.

## Global Constraints

- State badges: need `Needs you` (redbg/redtext), work `In progress` (tagamber/hash), done `Done` (tagblue/blue), idle `Idle` (taggray/text4).
- Member avatar: first letter of the name, member color, white letter. 6 default member colors `#D0694A #4B76D1 #348F63 #8455C9 #5B6675 #B8507A`.
- 4 team colors: purple, blue, green, orange (`var(--purple)` `var(--blue)` `var(--green)` `#F07454`).
- A member can belong to several teams, and the team lead has ★. The lead is chosen by pressing ★ on a chip in the new team dialog (call on Q10).
- Tests do not touch orca sessions in real use. The real e2e creates member sessions only in test worktrees (`krill-conf-`).

## Calls (at the planning stage)

- State computation `memberStatus(member, sessions)`: `idle` if there is no bound session or it is gone; otherwise attention→`need`, working→`work`, idle and unknown→`done`.
- One-line member message: in the order of the session's `lastMessage` → `title` → role. `Not started` if there is no session.
- Pressing a member row: opens the tab if the session is alive; otherwise opens a new agent tab for that member in the selected worktree (the team's default space if none) (the session is created at the first send). The same on mobile (Q16: to the session of the member pressed).
- First message sent to orca when a session starts: `instructions + blank line + what the user wrote`. Only the user's text if the instructions are empty.
- `Auto-write` is made on screen from the mockup's template and duty text per role (no LLM call). The role input goes in the member settings (Q8: one input line instead of chips).
- Workflow button, `Edit workflow`, `Create and edit workflow`, `Tickets to pick up` and the team workflow card: values are stored and the buttons are disabled (`Coming with workflows`). They open in the workflow and ticket bundles.
- `+ Connect another engine` → settings Connected AI.
- Needs you pill: pressing it opens the tab of the first session in Needs you (Q9).
- orca sessions that belong to no team stay in `Other sessions` below the Agents tab, by device (the current screen).
- The mobile bottom tab Teams is opened. Tickets keeps the next bundle notice.

## Review Focus

- When a session bound to a member is closed in orca or the device disconnects: the member goes back to `Idle`, and pressing it again starts a new session.
- Two screens (Mac and phone) start the same member at the same time: only the last binding remains, and both screens show the same result (teams.changed).
- Deleting a team keeps its members and only removes their membership of that team. Deleting a member removes it from the members and leads of every team.
- Names with Hangul, spaces and emoji; an empty name (refused); a very long name (64 character limit).
- Phones (device cookie) can also create and edit teams and members.

---

### Task 1: protocol — teams and members

Files: Create `packages/protocol/src/team.ts`, test `packages/protocol/test/team.test.ts`; Modify `index.ts`, `agent.ts` (`memberId?` on agent.create), `messages.ts` (`teams.changed` in ServerMessage).

Produces: `TEAM_COLORS`, `MEMBER_COLORS`, `Team`, `Member`, `TeamsSnapshot {teams, members}`, zod `TeamInput`·`TeamPatch`·`MemberInput`·`MemberPatch`, `memberStatus(m, sessions): 'need'|'work'|'done'|'idle'`, `memberSession(m, sessions): AgentSummary|undefined`, `composeFirstMessage(instructions, text)`.

- [ ] Tests: input checks (empty name refused, 65 characters refused, Hangul and emoji allowed, unknown fields refused), four cases of state computation, session gone → idle, joining the first message. → Implement → commit.

### Task 2: server — storage, REST, binding sessions

Files: Create `packages/server/src/teams.ts` (TeamsService: SQLite tables `teams` and `members`, EventEmitter `teams`), `teams-routes.ts`, test `test/teams.test.ts`; Modify `store.ts` (exposing the db or tables), `http.ts`, `ws.ts` (agent.create memberId → prepend instructions and bind, send teams.changed), `index.ts`, `external.ts`.

Produces: `GET /api/v1/teams → TeamsSnapshot`, `POST /api/v1/teams`, `PATCH/DELETE /api/v1/teams/:id`, `POST /api/v1/members`, `PATCH/DELETE /api/v1/members/:id`; all return a TeamsSnapshot.

- [ ] Tests: CRUD, members kept when a team is deleted, a deleted member removed from team members and leads, wrong input 400, unknown id 404, agent.create memberId → instructions in the createAgentSession text, member.session stored and teams.changed, phones can create too. → Implement → commit.

### Task 3: web — team state

Files: Modify `apps/web/src/api/client.ts` (teams API), `store.ts` (teams and members state, teams.changed, `startMember`, `openMember`, sendAgent carries tab.memberId), `mock.ts` (data of mockup section 2.3), `test/fake-client.ts`; test `test/store-teams.test.ts`.

- [ ] Tests: teams read at startup, teams.changed applied, openMember (session alive → attach, none → an agent tab in the selected worktree with memberId, engine, model and name), the team's default space if there is no worktree, a notice if neither exists, memberId on the first send. → Implement → commit.

### Task 4: web — teams and members in the Agents tab, and Needs you

Files: Modify `apps/web/src/chrome/AgentsPanel.tsx`, `Header.tsx`, `App.tsx`, i18n; test `test/agents-panel.test.tsx`.

- [ ] Tests: team header (name, number of people, collapse), member row (first letter in the avatar, four badges, engine mark, red message if need), pressing a row runs openMember, pencil → member settings, sessions that are not members in `Other sessions`, pressing the Needs you pill attaches the first attention session. → Implement → commit.

### Task 5: web — member settings and new team dialogs

Files: Create `apps/web/src/team/MemberDialog.tsx`, `NewTeamDialog.tsx`, `autowrite.ts`; test `test/team-dialogs.test.tsx`.

- [ ] Tests: saving a new member (name, team, role, engine, personality, instructions), editing an existing member, Save disabled for an empty name, the Auto-write result has the mockup template and role text, `Rewrite` after writing once, choosing from the engine list, deleting a member (confirm button twice); saving a new team's name, color, owns, member chip toggles, ★ lead, default space and workflow card, Create and edit workflow disabled. → Implement → commit.

### Task 6: mobile — Teams screen and sheets

Files: Create `apps/web/src/mobile/TeamsScreen.tsx`, `MemberSheet.tsx`, `NewTeamSheet.tsx`; Modify `MobileApp.tsx`, `SpacesScreen.tsx` (bottom tabs made shared), test `test/mobile.test.tsx`.

- [ ] Tests: bottom tab Teams active, usage card (opens settings when pressed), team header and member rows (40 avatar), pressing a row runs openMember and then shows the session screen, pencil → name and engine saved in the sheet, creating with name, members and workflow card in the + New team sheet. → Implement → commit.

### Task 7: e2e and documents

- [ ] mock e2e: member row size in the Agents tab (mockup), creating a new team and new member, mobile Teams.
- [ ] Real e2e (local Mac): create a team and member → start the member in a test worktree (short question) → the member's state changes to In progress/Done → clean up (delete the team and member, close the session).
- [ ] `pnpm check`, mockup comparison captures, `docs/analysis/16-b4-teams.md` → commit.
