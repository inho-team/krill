# Task DAGs

Create a run from the coordinator terminal when work spans several tasks. `run-current` returns the coordinator's current run as `result.run`, or `null`. `run-list` lists runs. Use the run ID explicitly when targeting a specific run.

```sh
krill --json orchestration run-create --objective 'Fix and validate search'
krill --json orchestration task-create --run 4 --task-title 'Reproduce' --spec-file reproduce.md
krill --json orchestration task-create --run 4 --task-title 'Implement' --spec-file implement.md --deps '[12]'
krill --json orchestration task-list --run 4 --ready
```

`task-create` takes `--spec <text>` or `--spec-file <path>` and returns `result.task.id`. Replace `12` with the actual prerequisite task ID. `--deps` takes a JSON array of numeric task IDs from the same run. Create prerequisites before dependents. A new task is pending while any prerequisite is incomplete. `task-list --ready` returns dispatchable tasks in `result.tasks`.

Start a ready task by ID. If no `--spec` or `--spec-file` is supplied to `worker-start`, it uses the saved task brief.

```sh
krill --json orchestration worker-start --task 12 --agent codex --worktree new --request-id reproduce-attempt-1
```

After a successful `worker_done`, list ready work again. Failed or stopped work leaves its dependents blocked. Read the report and resolve the failure before resuming the chain. If a successful assignment was diagnostic and found an issue, read its findings before dispatching any dependent whose brief assumes a clean result.

A worker may leave progress on its active task with `krill orchestration task-update --note 'Repro confirmed'`. The coordinator can target a task by adding `--id <task-id>`. Keep completion tied to the worker's report.
