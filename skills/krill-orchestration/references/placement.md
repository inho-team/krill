# Worktree placement

Choose `worker-start --worktree` according to the worker's edit scope. All three placements start a new Krill terminal.

| Value | Where the worker starts |
| --- | --- |
| `current` | The calling working directory when the caller is your own Krill terminal. Otherwise it uses the selected coordinator terminal's recorded directory. This is the default. |
| A directory path | The existing local directory at that path. A relative path resolves from the CLI working directory. |
| `new` | A new managed worktree in the coordinator terminal's repository, named from the Dispatch ID. Krill uses the coordinator worktree's HEAD for fenced tasks and the repository's configured or default base otherwise. It records the coordinator's managed worktree as parent when available. |

Use `current` for shared work with non-overlapping edits, or a path to continue work in an existing checkout. Pass the directory itself to `worker-start`. To use a registered worktree's ID, look up its path with `krill --json worktree show id:<id>` first.

For fenced tasks, choose `new` or a path to a separate Git worktree. With `new`, Krill uses the coordinator worktree's HEAD. See [Contract fences and slots](fences.md) for omitted uncommitted changes and placement errors.

Use `new` to isolate edits in a registered repository. Krill runs configured worktree setup in a separate terminal, and worker launch can proceed before setup finishes. If a specific base or completed setup is required, create the worktree with `krill worktree create`, verify setup, then pass its directory. For independent work, use the repository's normal base. Only stack on a feature branch when asked.

Krill pre-sets project trust when using a directory path, a new worktree, or `current` in a managed worktree. Choose a checkout you intend the agent to trust. See the [Krill CLI worktree reference](../../krill-cli/references/worktree.md) for repository registration, setup, and base selection.
