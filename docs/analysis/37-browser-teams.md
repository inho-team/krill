# Browser members and tickets (stage 5) results

- Date: 2026-12-20
- Design: [krill browser design](../superpowers/specs/2026-12-19-krill-browser-design.md) sections 8 and 9, plan: [stage 5 plan](../superpowers/plans/2026-12-20-krill-browser-5-teams.md)
- Checked on: the local Mac, Electron 45.8.2, orca 1.4.310. Only test pages, a temporary user data folder, and worktrees and chats of a test repository were used.

## What was built

- **Opening a space from a ticket:** a space made with `--ticket` appears in the ticket window (desktop and phone) and opens when pressed. If the text was edited, it is saved first. Ticket rows with a space, and rows of the sessions and members that made one, get a globe icon.
- **News of a hand-back:** if the agent does not listen within 5 seconds after a hand-back or an answer to a request, a message is sent to the chat that made the space. It contains only the space name and id and how to use `krill browser wait`.
- **Sending page elements:** after choosing an element with the button at the end of the address bar, it shows what to say, the chat to send to, the picture and the text to send. The text is sent exactly as shown. It works only in the krill window on the Mac.

## Confirmed

| Item | Result |
| --- | --- |
| Completion criterion: open a space from a ticket, and the agent receives a chosen element and changes it | A real Claude chat made a space with `KRL-1`, handed it over and ended its turn → the space was opened from the ticket window, taken over and handed back → about 5 seconds later a message came and the agent continued → when a button was chosen and sent, it identified the color in the picture and changed only that button in `index.html` |
| Presses while choosing | Do not reach the page. It also works in cross-origin iframes and scrolled pages |
| Debugger on my tabs | Attached only while choosing, and detached on choosing, cancelling or closing the tab |
| Passwords | The value is not in the text, and there is no picture if a field that shows it as text is included |
| Remote access port | Has no routes for choosing or sending (404) |

## Found and fixed in testing

| Problem | Fix |
| --- | --- |
| The highlight color used while choosing sometimes remained in the picture (2 of 25) | After turning off the highlight, it waits for a repaint before capturing. After the fix all 75 were clean |
| If a password field without an `autocomplete` mark is changed to visible, its value gets into the text and picture | The field's name, id, placeholder and label are also checked to mask secret fields |
| If the ticket changed elsewhere while its window was open, just opening the space saved the old values back | It does not save if nothing was edited; otherwise only the edited fields are applied to the current ticket |
| Cancelling on a hung page left the debugger attached and choosing in other tabs could not start | Cancelling waits up to 1 second for an answer and then detaches. A new choice waits up to 2 seconds for the previous one |
| After choosing, focus could remain on the detached page | When a page that was receiving input is detached, focus goes to the krill window |
| Closing an agent's last page rarely crashed the whole app (a Chromium check in `observer_list.h`) | The transparent window is no longer destroyed when a space closes; it is hidden and reused. In a phone control test with event handling deliberately slowed, 7 of 9 batches crashed with the original code and all 9 survived with the fix. All 7 crashes came right after the window was destroyed, and in most of those whose logs were examined the page was in the middle of handling input |
| The first click when choosing sometimes had no effect and pressed the real page instead (4 of 10 with a real mouse) | Chromium's element inspection picks the element seen when the mouse moves, and for a page that was detached and reattached macOS sometimes sends no movement. While choosing, the app blocks all presses and releases (including the right button and double clicks) and sends the movement and press at that spot directly to the inspection. After the fix, all 15 tries with a real mouse chose on the first click and the page received nothing |

## Limits to know

- News of a hand-back cannot be sent to an agent running in a terminal instead of a chat. The agent then has to listen with `wait`.
- If the agent is busy with something else, the news is delivered after that turn ends.
- An orca that cannot receive chat pictures (without `agent-session.attachments.v1`) needs the picture left out. The screen says so.
- Secret values are recognized only in input fields whose type, name, id, placeholder or label marks them as a password, one-time code or card. A value written as text in the page, or a password visible in an iframe inside the chosen element, is not recognized. Check the text and picture before sending.
