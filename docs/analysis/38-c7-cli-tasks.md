# C7 handing over tasks (`krill task`) results

The design is `docs/superpowers/specs/2026-12-20-krill-cli-tasks-design.md` and the plan is `docs/superpowers/plans/2026-12-20-krill-cli-tasks.md`.

## Checking the assumptions (conformance tests)

`KRILL_CONFORMANCE_HOST=<device> pnpm --filter @krill/orca-client conformance cli-tasks`

| Checked | Local Mac | Remote Mac | Windows host |
| --- | --- | --- | --- |
| Branches off from the commit of the calling worktree | Yes | Yes | Yes |
| The same request returns the worktree already made, and an unknown request does not make a new one | Yes | Yes | Yes |
| The setup script runs as the repository settings say | Yes | Yes | Yes |
| Reads a 1,500-line answer to its last line | Yes | Yes | Could not check |
| A closed chat disappears from the list, and asking directly finds it open nowhere | Yes | Yes | Could not check |

- On the Windows host Claude was signed out, so the first message was rejected with `rejected_before_turn`, and Codex gave no answer. Only the checks that need an answer could not be done.
- orca does not include in the result that it ran the setup script. Only a skipped one can be known, so only that is reported.

## What was built

| Command | What it does |
| --- | --- |
| `krill task start` | Hands over a task in the current worktree, a chosen worktree or a new worktree |
| `krill task list`, `show` | Shows the status and last news of tasks handed over |
| `krill task send` | Answers a question or hands over a follow-up |
| `krill task wait` | Waits when news cannot be received in a chat. Only `끝냄` ("done") has exit code 0 |
| `krill task drop` | Stops waiting for the result. The agent and worktree are left as they are |

The `krill-team` skill explains the order and rules for using these commands.

## Done differently from the plan

- The result of the setup script is reported only when it did not run. orca does not return that it ran.
- If a turn ends with an error, the error text is included in the news. The side that handed over the task learns the reason at once, such as an expired sign-in.
- If there is undelivered news and new news arises, only the new one is sent.
- Before deciding that the session was closed, the last answer is read once. The result of a chat that answered and closed right away is not lost.
- If the server answers `task start --retry`, only that message is shown.
- Before making a worktree, it checks that the agent exists on that device.
- A message that orca rejected is sent again with a new request ID. orca repeats the same rejection for a rejected ID.
- A session counts as closed only if it stays unseen for 10 seconds after the status list arrives and asking orca directly also finds it open nowhere.

## Fixed in review

A new reviewer reviewed the whole branch once. For every fix, a failing test was written first.

| Problem | After the fix |
| --- | --- |
| At the moment of handing over a follow-up, the answer from the previous turn was reported as finishing the new task | Nothing is decided while it is unknown whether the new message was accepted |
| News and first messages rejected once kept being rejected | They are sent again with a new request ID at growing intervals |
| A chat briefly missing from the list was reported as closed | It waits and then checks directly with orca |
| Closing the chat for a turn already reported sent the news again | The status is left as is and nothing is reported |
| A wrong agent name left an empty worktree | It is rejected before creating one |
| How to continue a task whose start was interrupted was not shown | `list`, `show` and `wait` show `--retry` |

## Confirmed with the installed build (2026-12-20)

A new Claude chat was made in the test repository and instructed only in everyday language. The installed build was this branch merged with remote main (browser fixes, screen module, agent status display).

| Checked | Result |
| --- | --- |
| Splitting two tasks between a Claude in a new worktree and a Claude on the remote Mac | It picked `krill-team`, handed them over and ended its turn. News came once for each, and it checked the commits and run results itself and summarized them. 0 `orca` commands |
| The assignee edits files and commits | It did not ask for permission. It did not push or merge |
| The assignee asks a question first | The question and the done news came once each, and it sent the answer the user had given beforehand |
| Quitting the app during the work and starting it after the work ends | The news came exactly once, a few seconds after starting |
| Closing the chat that handed over the task and reopening it after the work ends | While closed it stayed as `아직 채팅에 알리지 못했다` ("not reported to the chat yet"), and the news came once on reopening |

In the first try, with the test repository hidden in orca, the task on the remote Mac was refused with `워크트리가 없다` ("no worktree"). krill does not show hidden repositories. The agent then used `orca` lookup commands to find the cause, and asked the user instead of handing the task over. The table above is the result after unhiding the repository and checking again.
