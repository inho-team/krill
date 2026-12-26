# B4 teams and Needs you check results

- Date: 2026-12-19
- Plan: [2026-12-19-krill-b4-teams.md](../superpowers/plans/2026-12-19-krill-b4-teams.md)
- Branch: `b4-teams`

## What was built

- **Storing teams and members**: `docs` table in the krill server SQLite (kind, id, JSON). REST `GET/POST /api/v1/teams`, `PATCH/DELETE /api/v1/teams/:id`, `POST /api/v1/members`, `PATCH/DELETE /api/v1/members/:id`. Changes are announced to every screen with WS `teams.changed` (phones included).
- **Member sessions**: the first time a member starts, the server puts the instructions before the first message (`composeFirstMessage`) and ties the new session to the member. A member's status is computed from the tied session (attention → Needs you, working → In progress, idle → Done, no session → Idle).
- **Agents tab** (mockup section 4.1): team → member rows (avatar 30, ★ lead, status badge, engine mark, one-line message, settings pencil). Pressing a row opens the live session; if there is none, it opens a draft tab for the member in the selected worktree (or the team's default space). Sessions not tied to a member appear under `Other sessions` by device, and members without a team under `No team`.
- **Needs you pill in the header**: pressing it opens the first session that needs help.
- **Member settings dialog** (section 4.6): name, role, teams (several team chips), personality, working style, traits, engine, model, instructions (filled from a template), and delete by pressing twice.
- **New team and team settings dialogs** (section 4.10): name, 4 colors, responsibility, member chips and ★ lead, default space, tickets to pick up, workflow card.
- **Mobile Teams** (sections 5.1, 5.9 and 5.14): the first screen. Usage card (opens settings), team header, member rows (avatar 40), member settings sheet (name, engine), new team sheet, `+ Add member`. The Teams and Spaces bottom tabs switch between them.

## Left out

| Mockup element | Reason |
| --- | --- |
| Team and member workflow buttons, `Edit workflow`, `Create and edit workflow` | In the workflows bundle. The buttons are shown but disabled (`Coming with workflows`) |
| Assigned tickets, actual behavior of `Tickets to pick up` | In the tickets bundle. Only the value is saved |
| LLM call for writing instructions automatically | Filled from a template |
| Caffeinate cup on the usage card | caffeinate is for the desktop app only |

## Tests

| Test | Result |
| --- | --- |
| `pnpm check` | Passed (protocol 14, orca-client 67, server 82, web 140, desktop 7) |
| mock e2e | 15 passed (3 added for teams: member row measurements and badges not covering the next button, creating members and teams in dialogs, mobile Teams and sheets) |
| Real e2e `teams.spec` (local Mac) | 2 passed: create a member and a team → start the member in the test worktree → Done with an answer, tab named after the member → delete the member and team and close the session |
| Full real e2e (local Mac) | 35 passed |

## Fixed after measuring

- When a member draft tab became a session, its name changed to the orca session title (the first message). Member tabs keep the member name.
- Members without a team disappeared from the desktop list. They now appear in the `No team` group.
- On the phone, on-screen alerts (80% usage and so on) covered the bottom tabs so they could not be tapped. On the phone they now appear above the bottom tabs (96).
- In a member row 260 wide, the `In progress` badge and engine mark covered the workflow button. The name now shrinks first.

## Mockup comparison

The Agents tab, member settings and new team (1440×900) and mobile Teams and member sheet (390×844) were captured and compared (captures are not committed).

## Final review changes

| Finding | Fix | Test |
| --- | --- | --- |
| No team snapshot arrives when the WS reconnects, so teams and members changed on another screen while disconnected stay stale | The server sends a `teams.changed` snapshot on connection | `a (re)connecting screen gets the current teams snapshot` |

Minor findings deferred to the next bundle: a snapshot in an HTTP response can overwrite a newer WS snapshot; an open dialog sends its whole stale membership list when saving; the Korean particle in the team-not-found error text and the error code on the WS path (`internal`); if a member is deleted after the session is created but before it is tied, the session and an error both arrive; pressing again quickly right after starting can create one more session; mobile inputs have no length limit; there is no server test for creating a team with a phone cookie; team documents read from storage are not validated.
