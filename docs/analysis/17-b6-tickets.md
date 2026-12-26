# B6 tickets and kanban check results

- Date: 2026-12-19
- Plan: [2026-12-19-krill-b6-tickets.md](../superpowers/plans/2026-12-19-krill-b6-tickets.md)
- Branch: `b6-tickets`

## What was built

- **Storing tickets**: `docs` table in the krill server SQLite (kind `ticket`). Keys `KRL-{n}` count up from 1 and are not reused after deletion (`counter` document). REST `GET/POST /api/v1/tickets`, `PATCH/DELETE /api/v1/tickets/:id`, WS `tickets.changed` (including a snapshot on connection). Deleting a member leaves that member's tickets unassigned. Phones (device cookie) can use it too.
- **Tickets tab on the right** (mockup section 4.0.5): In progress → To do → Review → Done groups, two-line title, key, tag pills, assignee dot (in the member's status color). The tab badge is the number of tickets not Done. Kanban and new ticket buttons.
- **Kanban board** (section 4.7): 4 columns, All and Needs you filters, dragging cards (to the end of a column or onto another card), extra card text (`Needs you` if the assignee needs you, otherwise the link text), `+ Add card`.
- **Ticket dialog** (not in the mockup): title, description, tags (suggestion list), assignee, status, link, `Start with {member}`, delete by pressing twice.
- **Assigning work to a member**: `Start with` saves the ticket, moves it to In progress and sends `KRL-n · title` + the description to the member tab: to the existing session if it is live, otherwise to a new session (with the instructions in the first message).
- **Mobile Tickets** (sections 5.5 and 5.10): Tickets bottom tab, All, My agents and Unassigned filters, `{status} · {count}` group cards, ticket sheet (four-part status segment), kanban button in the header → full-screen board (columns 300 wide, swipe sideways).

## Left out

| Mockup element | Reason |
| --- | --- |
| Automatic pickup for the team's `Tickets to pick up` | In the workflows bundle |
| Drag and drop on the mobile board | Conflicts with sideways swiping. Tickets are moved with the status segment in the sheet |
| Opening the PR link | The link stays as text only |

## Tests

| Test | Result |
| --- | --- |
| `pnpm check` | Passed (protocol 17, orca-client 67, server 89, web 163, desktop 7) |
| mock e2e | 19 passed (4 added for tickets: panel measurements and badge, kanban drag and drop and Needs you filter, new ticket, mobile Tickets, sheet and board) |
| Real e2e `tickets.spec` (local Mac) | 2 passed: create a member and a ticket → Start with → PONG answer to `KRL-1 · …` in the test worktree, ticket In progress → delete the ticket and member and close the session |
| Full real e2e (local Mac) | 41 passed |

## Fixed after measuring

- With a device name and `Needs you` in a ticket title, existing e2e selectors matched two elements. They now match exactly.
- After the first phone screen became Teams, the settings mock e2e also matched the `Member settings` button. It now matches exactly.

## Final review changes

| Finding | Fix | Test |
| --- | --- | --- |
| Pressing `Start with` while the member tab was still creating a session from its first message dropped the ticket prompt and only moved the ticket to In progress | If it cannot be sent, the status is not changed and a "still starting the session" notice appears | `startTicket says busy when the member tab is still creating its session` |
| If an open ticket was deleted on another screen, the dialog or sheet silently became "New ticket" and saving gave a 404 | It shows "Deleted on another screen" and blocks saving (the input stays) | `a ticket deleted elsewhere shows a notice and cannot be saved` |
| Dragging a card and dropping it back in place changed the order | Dropping a card on itself does nothing | `dropping a card on itself does not move it` |
| Changing only the status carried the order of the old column over, landing in the middle of the new one | The server puts it at the bottom of the new column | `changing only the status puts the ticket at the bottom of its new column` |

Minor findings deferred to the next bundle: raw 404 text (Korean particles, uuid); cancelling a drag outside a column leaves the dragged id behind; one Esc closes both the ticket dialog and the kanban; a long title without spaces overflows; the mobile sheet has no link input; an empty filter result still says there are no tickets, and its tone is inconsistent; a snapshot in a REST response can overwrite a newer WS snapshot.
