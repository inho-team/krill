# B1b agent tab real-use check results

- Date: 2026-12-19
- Plan: [2026-12-19-krill-b1b-agent-tab.md](../superpowers/plans/2026-12-19-krill-b1b-agent-tab.md)
- Branch: `b1b-agent-tab`
- Installed build: `apps/desktop/dist/mac-arm64/krill.app` (281MB, adhoc signature), reinstalled to `/Applications/krill.app` on the local Mac

## What was built

- A connector that translates structured orca agent sessions (`agentSession.*`) into the krill format (`agent-session.ts` and `agent-items.ts` in `packages/orca-client`). The screen does not know the orca format.
- Server: a session status subscription per device (`AgentStatusWatcher`) and a relay that lets several screens share one session subscription (`AgentRelay`). For each itemId only the highest revision is kept.
- Screen: the agent tab (conversation list, tool cards, approval cards, composer, model menu, context ring, stop), the Agents panel on the left (sessions per device, status badges), Start agent and Attach in the + menu, the `Needs you` pill in the header, tab dot colors, and `Open in terminal` and `Close session` in the tab context menu.

## Conformance tests

`KRILL_CONFORMANCE_HOST=<device> [KRILL_CONFORMANCE_AGENT=codex] pnpm --filter @krill/orca-client conformance agent`

| Test | Local Mac (1.4.310) | Remote Mac (1.4.295) | Windows host (1.4.295) |
| --- | --- | --- | --- |
| `agentSession.agents` includes the test agent | Passed | Passed | Passed |
| Create with a first message and get an answer, then follow up | Passed | Passed | Failed (not signed in) |
| Stop a running turn | Passed | Passed | Passed |
| A tool approval card, if it appears, closes on rejection | Passed (no card appeared) | Passed (no card appeared) | Failed (not signed in) |
| Read the model list before a new session | Passed | Passed | Passed |

- **The approval card path could not be confirmed on a real device.** Both the local Mac and the remote Mac have permission settings that allow Bash automatically, so no card appeared. In orca, permissions are set when a session starts and cannot be changed with `agentSession.setOption`, so the test cannot change them. Translation (the `approval` item) and the response (`agentSession.respondToApproval`, fingerprint method `agentSession.respondTo:approval`) were confirmed only with unit tests.
- **Neither Claude Code nor Codex is signed in on the Windows host.** orca sends the status lines `Claude isn't signed in. Run claude auth login…` and `Codex isn't signed in. Run codex login.` The test now fails immediately on these messages. The user has to sign in on the Windows host before they can be used.

## e2e

`KRILL_E2E_HOST=<device> KRILL_E2E_AGENT=1 pnpm --filter @krill/web e2e agent`

This starts a real krill server and creates a Claude Code session in the test worktree. The server sends only sessions from the test worktree to the Agents panel (so real conversations do not appear on screen or in captures).

| Test | Local Mac | Remote Mac |
| --- | --- | --- |
| `starts claude and shows answer` (PONG) | Passed | Passed |
| `follow-up appears` (PING) | Passed | Passed |
| `stop button stops` | Passed | Passed |
| `agents panel lists the session` | Passed | Passed |
| `open in terminal opens a terminal tab` (`claude --resume <id>`) | Passed | Passed |

At the end the session is closed with `Close session` in the tab context menu (whether it closed was not checked separately), and the server deletes the test worktree (deletion logs confirmed for `krill-conf-60e42f` on the local Mac and `krill-conf-9c59f8` on the remote Mac). It was not run on the Windows host because no agent is signed in there.

Found by the e2e: the tab of a new session kept the name `claude`. Tab names now follow the orca session title once the session list arrives (`agent tab title follows the session title`).

## Mockup comparison (section 4.2)

`pnpm --filter @krill/web e2e agent-mock` (sample session from a fake API, 1440×900)

| Item | Mockup | krill |
| --- | --- | --- |
| Composer box | x 324–1035, y 740–848 | Within ±4 (at first y was 735 because of the default textarea padding; fixed) |
| User bubble | r12, `padding: 10px 14px`, background `var(--active)` | Same |
| Tool card | r8, `padding: 10px 12px` | Same |
| Composer | r18, `padding: 12px 10px 10px 16px` | Same |
| Conversation width | 760 at most | Same |

Differences from the mockup (decisions):

- The answer avatar, the placeholder and the stop label use the engine (`C`, `Claude Code`) instead of a member name. Members and teams come in a later bundle.
- The attach, permission and voice buttons are only drawn and cannot be pressed ("next bundle" tooltip).
- The model button reads `agentSession.options` once when the session opens and shows the model name (for example `Opus 5.5 Medium`). The status summary carries only the model id.

## Remaining risks (after B1c)

1. Approval cards not confirmed on a real device (above). Once there is a device set to ask for permission, conformance test 4 will confirm it as is.
2. Question (`question`) items are shown but cannot be answered. The orca method for answering questions is not connected yet.
3. The agent tab on phone screens is built in B1c.
4. Attachments (images), permissions and voice come in the next bundle.
5. The installed build was not started this time. The e2e ran with the same server code and the built screen (`dist`).
