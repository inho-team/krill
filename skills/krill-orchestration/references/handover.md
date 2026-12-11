# Handover and takeover

Review the `repeated_failure` escalation and `worker-show --dispatch <id>` before retrying. Inspect the recent failure reports and check output, the recorded workdir, and the base commit.

A failed report, launch failure, stop, or fence check failure counts toward handover. A bounced check also counts. Handover applies when `[orch] handover_after` in the Krill home config is reached (default 2), or the same check key fails twice in a row. The handover blocks ordinary retries for fenced or slotted tasks. For tasks with neither, repeated failure is advisory and ordinary retries remain available below the three-failed-dispatch limit.

When the current slot has `on_repeat = "promote"` and a higher slot exists, the CLI sets `promote_allowed` so the escalation can offer promotion. Use the latest failed dispatch ID and a fresh request ID. Promotion defaults to the next slot. The dispatch uses the requested placement, so use `new` or a different worktree path for a fenced task.

```sh
krill --json orchestration worker-start --task 12 --retry-of 7 --promote --worktree new
```

A handover permits one promotion. If that dispatch fails, take over, cancel the task, or ask for a user decision.

Use `send --type escalation --reason <reason>` to report a blocker. Valid reasons are `blocked` (the default), `fence_violation`, `repeated_failure`, and `question_unanswerable`.

The coordinator can take over a failed or ready task. Stop its active worker before taking over. Takeover uses the coordinator terminal and never closes that terminal on settlement. Work in the returned dispatch's `workdir`. Use `--workdir <path>` to override the previous worker's directory. If there is no previous directory, Krill uses the coordinator terminal's directory.

```sh
krill --json orchestration task-takeover --task 12
krill orchestration send --type worker_done --task-id 12 --dispatch-id 8 \
  --subject 'Task finished' --body 'I fixed the failure and verified the result.' --outcome succeeded
```

Use the takeover dispatch ID in the report. Krill reuses the previous worker's base commit when available, so uncommitted changes in the worker's worktree are part of the work being handed over. Without a recorded base, Krill uses the chosen worktree's HEAD and warns about uncommitted changes already present when takeover starts. Verification includes uncommitted changes with either base.

For fenced takeovers, Krill skips path restrictions, records test and package violations as warnings, and runs the completion commands. A failing command fails the takeover without a bounce. Takeover dispatches do not count toward worker retry limits.

| Error | Action |
| --- | --- |
| `handover_required` | Take over or use an eligible higher slot if promotion is still available. |
| `promote_unavailable` | Check the dispatch status and slot configuration. Take over when there is no available promotion. |
| `invalid_params` at the dispatch failure limit | Review the failures and take over or resolve the task with the user. |
