# Contract fences and slots

## Choose a slot

Run `krill orchestration slots` to view slots and kind mappings from `$KRILL_HOME/config.toml` (default `~/.krill/config.toml`). List `[[orch.slots]]` in ascending order. Each slot has a unique `name`, an `agent` (`claude` or `codex`), and optional `model`, `args`, and `on_repeat` (`handover` by default or `promote`).

| Grade | Kinds |
| --- | --- |
| 1 | `boilerplate`, `test` |
| 2 | `ui` |
| 3 | `logic`, `bugfix` |

Use `[orch.kinds]` to map a kind to a named slot. Otherwise grades 1 to 3 map to the lowest, middle, and highest slot, rounding up at the midpoint. `--slot` explicitly selects a slot. `worker-start --task` and `--retry-of` use the stored task kind unless you pass `--kind` for that dispatch. With no selected slot, supply `--agent`. With no slots configured, `--slot` is an error.

The launcher adds slot arguments after base agent arguments. Repeat `--slot-arg=<value>` to replace the slot arguments. If `--agent` names a different agent, the launcher omits the slot arguments, slot model, and dispatch slot metadata. An explicit `--model` always takes priority.

## Define the contract

Commit shared interfaces and add their paths with `run-contract --add <glob>`. Use `--list` to inspect the contract or `--remove <glob>` to remove an entry. Paths use gitignore-style patterns relative to the worktree root.

Supply repeatable `--allow`, `--deny`, and `--done-cmd` with `task-create` or with an inline task in `worker-start`. A fence activates when an allow pattern or a completion command is present. An empty allow list leaves all paths eligible subject to the deny rules. The run contract, task deny list, repository protections, and root `krill.toml` take precedence over the allow list.

At task creation the daemon snapshots `[orch]` from `krill.toml` at the coordinator's repository root. It uses `protected`, `test_patterns`, and `package_patterns`, plus `done_cmds` when the task has no explicit commands. Repository commands supply defaults to an already enabled fence. Verification commands run with user permissions. Use commands supplied by the coordinator or captured in the repository snapshot.

## Dispatch and verify

Use `--worktree new` or a path to a separate Git worktree. For `new`, Krill uses the coordinator worktree's HEAD, rejects dirty run contract files, and reports other skipped changes in `skipped_uncommitted` and `skipped_total`. An existing worktree uses its HEAD at launch.

Krill checks committed, uncommitted, and untracked changes against the dispatch base. A rename is checked as a deletion and an addition. Deleting matching test files or adding, changing, or deleting matching package manifests and lockfiles fails verification.

A fenced `worker_done` with outcome `succeeded` moves the dispatch to `verifying`. Krill runs the saved completion commands in order in the worker's worktree. Each command has a 600-second limit. The overall limit defaults to 1800 seconds and is capped at 3600 seconds. Set it with `--verify-timeout`. Set daemon concurrency with `[orch] max_parallel_checks` in the Krill home config (default 2).

Use `worker-show --dispatch <id>` for the checks. A failed check can return the dispatch to a live worker once. After a correction, send a new completion report with a fresh request ID if you set one explicitly. Wait while the checks run. See [Handover](handover.md) for failures that go to the coordinator.

| Error | Action |
| --- | --- |
| `fence_requires_worktree` | Use `new` or a path outside the coordinator's Git worktree. |
| `contract_dirty` | Inspect the reported paths and commit the intended contract changes before using `new`. |
| `fence_forbidden` | Ask the coordinator to set the contract or fence. |
