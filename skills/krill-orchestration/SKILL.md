---
name: krill-orchestration
description: Use when coordinating work across Krill worker agents or when a Krill dispatch preamble gives you a Task ID and Dispatch ID. Covers worker launch, task dependencies, contract fences, handover, user decisions, and coordinator and worker messages.
---

# Krill orchestration

Run from your own Krill terminal. Commands that need a caller use `KRILL_TERMINAL_ID` or the explicit `--terminal <id>` override. Keep that identity when retrying. Use `--json` to inspect `result` and `error`. Use the current command help with `krill orchestration <command> --help`.

## Coordinator recipe

For a standalone task, `worker-start` can create the task and, if needed, the run. Name the target, edit boundaries, deliverable, and evidence in the brief. Use `--spec-file <path>` for a longer brief.

```sh
krill agent installed
krill --json orchestration worker-start --agent codex --worktree current \
  --request-id search-investigation-1 --spec 'Investigate the search regression and report the cause.'
```

`worker-start` reads the selected agent's `args` from `$KRILL_HOME/config.toml` (default `~/.krill/config.toml`). When unset, Claude starts with `--dangerously-skip-permissions` and Codex with `--dangerously-bypass-approvals-and-sandbox`. To keep the agent's normal permission controls for this worker, pass `--no-agent-args`. Repeat `--agent-arg=<value>` to replace the configured list. Retry a request with the same effective arguments.

Record `result.task_id` and `result.dispatch_id`. Start independent workers on separate worktrees when their edits could overlap. After dispatching available work, end your turn and wait for the mailbox pointer. Krill sends pointers to eligible agent terminals. If you need to wait in the CLI, run a single `krill --json orchestration check --wait`. It consumes messages and returns when mail arrives or the wait times out. Never poll `check` or run it in a watch script. To inspect unread mail without consuming it, use `peek`. Use `inbox --after <sequence>` to review message history.

When a pointer arrives, run the `check` command it names. Read `result.messages` in sequence order. Answer a `question` with its `sequence` using `reply`. Use `send` to steer a worker and `worker-read` to inspect its output. Never steer through the worker terminal.

```sh
krill orchestration reply --id 25 --body 'Use the existing fixture.'
krill orchestration send --to dispatch:7 --type note --subject 'Scope' --body 'Leave the public API unchanged.'
krill --json orchestration worker-read --dispatch 7 --limit 50
```

Run `worker-read` without a cursor for a fresh rendered view of an agent's terminal (`result.source` is `screen`). For line-oriented output, pass `result.next_cursor` to `worker-read --cursor` to page the raw text stream (`result.source` is `stream`). For multiline messages, `send` and `reply` accept `--body-file <path>` in place of `--body`. Recipient addresses are `dispatch:<id>` for a worker, `run:<id>` for a run's coordinator, and `term:<id>` for a terminal. A worker can omit `--to` to reach its own coordinator.

`worker_done` reports an outcome. A successful report on a fenced task starts verification before settlement. Read `payload.outcome` on the delivered report. Successful tasks can unblock dependents. If a report is missing, inspect the dispatch with `worker-show` and follow the recovery reference. A terminal normally closes about two minutes after settlement. Choose `--keep-open` at launch when it should stay open.

## Coordinator recipe for fenced work

1. Commit the shared types, APIs, or schemas. Add the paths to the run contract with `krill orchestration run-contract --add 'src/shared/**'`.
2. Run `krill orchestration slots` to review the mapping. Split the work into small tasks and assign a kind to each.
3. Dispatch to a separate worktree with explicit edit and verification criteria. With a slot configured for `ui`, run `krill orchestration worker-start --kind ui --allow 'src/ui/**' --done-cmd 'npm test' --worktree new --spec-file ui.md`. For an existing task, save the fence on `task-create` and pass `worker-start --task <id>`.
4. Read the failures when a handover escalation arrives. Use `krill orchestration task-takeover --task 12` to take over or use the higher-slot promotion when available. Review the workdir and base commit before editing.
5. Resolve questions within your authority. Group the remaining questions for the user with `krill orchestration decide --file decision.json`. If the run already has an open decision, use `decide --append <id> --file follow-up.json`.

## Dispatched worker recipe

Follow the brief and use the Task ID and Dispatch ID in your preamble. The coordinator receives your Krill messages. It does not see the conversation in your terminal.

1. If you need a decision, run `krill orchestration ask --question '<question>'` once and end your turn. When the answer pointer arrives, run the command it names.
2. If the coordinator must act to unblock you, send an escalation with the IDs from your preamble. The receipt points to `check --wait` for the coordinator's response.
3. Send one completion report describing what you did, what you found, and what remains. Use `succeeded` if you completed the assignment, even when you found problems. Use `failed` if you could not complete it.

```sh
krill orchestration send --type escalation --subject 'Blocked: missing fixture' \
  --body 'Where can I find the expected fixture?' --task-id 12 --dispatch-id 7
krill orchestration send --type worker_done --subject 'Search regression investigated' \
  --body 'I reproduced the failure. The query drops empty filters. A fix remains.' \
  --task-id 12 --dispatch-id 7 --outcome succeeded
```

After `worker_done`, end your turn and return to an idle prompt. Krill closes the terminal about two minutes later unless it was started with `--keep-open`. Do not start more work or poll. Use the new Task and Dispatch IDs if a new preamble arrives later.

- Follow the preamble's `CONTRACT` section and run the listed checks before reporting. Escalate a contract obstacle with `send --type escalation --reason fence_violation` and your task and dispatch IDs.
- Send questions and escalations to your coordinator. Omit `--to` to use the dispatch's coordinator route.
- If Krill wakes you with a check failure note, fix the reported issue within the fence and send a new `worker_done`.

## References

- [Task DAGs](references/task-dags.md) covers runs, task dependencies, and dispatching ready work.
- [Recovery](references/recovery.md) covers request receipts, the retry limit, and stopping workers.
- [Worktree placement](references/placement.md) covers `current`, directory paths, and `new`.
- [Contract fences and slots](references/fences.md) covers slot selection, contract paths, and verification.
- [Handover and takeover](references/handover.md) covers repeated failures, promotion, and coordinator takeover.
- [User decisions](references/decisions.md) covers decision files, linked tasks, and answers.
