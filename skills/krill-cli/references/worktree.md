# Repositories and worktrees

## Repositories

| Command | What it does |
| --- | --- |
| `krill repo add <path>` | Registers the Git repository containing the path. Repeating the command for the same repository returns its existing record. |
| `krill repo list` | Lists registered repositories. |
| `krill repo show [repo]` | Shows the repository path, detected default branch, and configured worktree base, if set. |
| `krill repo set-base <base> [--repo <repo>]` | Saves a Git ref that resolves to a commit as the repository's base for future worktrees. |

Repo selectors accept `id:<id>`, `path:<path>`, `name:<name>`, or a bare name or path. Without a repo selector, `repo show`, `repo set-base`, and `worktree create` infer a registered repository from the working directory. Run `krill --json repo list` and use the ID to disambiguate.

## Create a worktree

```sh
krill --json worktree create fix-search --repo id:3 --request-id fix-search-create
```

Krill normalizes the requested name and uses it for both the worktree name and the new local branch. If the name, branch, or destination path is occupied, Krill tries `-2`, `-3`, and later suffixes. Read the actual name, branch, path, and ID from `result.worktree`. The default location is `~/krill/worktrees/<repo>/<name>`. The daemon's `KRILL_WORKTREES` environment variable can override the root.

The Git base is selected in this order.

1. The ref passed with `--base <ref>`.
2. The ref configured with `repo set-base`.
3. `origin/<default-branch>` if it resolves to a commit.
4. The local default branch.

An explicit or configured ref that cannot resolve to a commit fails creation. Krill tries to fetch the default branch from `origin` and reports fetch failures as warnings.

For independent work, omit `--parent` and use the repository's normal base. Check `repo show` before choosing a base if the repository may have a custom one. Use the current feature branch as the base only when asked to stack the work or branch from it. `--parent <selector>` records lineage. To stack on the parent's branch, also pass it explicitly with `--base`.

`--setup run` is the default. Krill reads the setup string from `krill.toml` in the registered repository and runs it with `sh -c` in a separate terminal in the new worktree. For example:

```toml
[worktree]
setup = "npm ci"
```

Use `--setup skip` to bypass setup. When `result.setup_terminal` is present, use the terminal ID to check setup output and exit status. Agent launch can happen before setup finishes. If the agent needs setup to finish first, verify setup before launching it separately.

Add `--agent claude` or `--agent codex` to launch in the new worktree. With an agent selected, use `--prompt <text>` or `--prompt-file <path>` to supply a prompt and `--model <model>` to choose a model. The terminal ID is in `result.agent_terminal` on success. If launch fails after creation, follow the error's `next` command to inspect the existing worktree.

Choose `--request-id <id>` when you may need to retry creation. For the same logical request, reuse the ID, caller, working directory, and arguments. If the CLI reports `request_unconfirmed`, use `worktree list` to check whether the worktree was created before retrying.

## Select and manage worktrees

| Selector | Matches |
| --- | --- |
| `id:<id>` | Krill's numeric worktree ID. |
| `path:<path>` | The worktree root path. Relative paths are resolved from the calling directory. |
| `branch:<branch>` | The exact local branch name. |
| `name:<name>` or bare `<name>` | The exact registered worktree name. |
| `current` | The innermost managed worktree containing the calling directory. |

On `selector_ambiguous`, run `krill --json worktree list` and use `id:<id>` or `path:<path>`. Quote selectors containing spaces. Inside a terminal started in a managed worktree, Krill sets `KRILL_WORKTREE` to its numeric ID. Use `id:$KRILL_WORKTREE` to refer to that original worktree even after changing directories, or use `current` to resolve the new location.

| Command | What it does |
| --- | --- |
| `krill worktree list [--repo <repo>]` | Lists all managed worktrees, or only those for the selected repo. |
| `krill worktree show <selector>` | Shows a worktree and its metadata. |
| `krill worktree current` | Shows the worktree containing the calling directory, like `show current`. |
| `krill worktree set <selector> [--comment <text>] [--status <text>] [--display-name <text>]` | Updates the supplied metadata fields. Display names are separate from registered names and Git branches. |
| `krill worktree rm <selector> [--force] [--delete-branch]` | Removes the worktree. The literal selector `current` is refused. |

Leave a short checkpoint comment when you reproduce an issue, finish a fix, validate it, hand work off, or hit a blocker. For example:

```sh
krill worktree set current --comment "Fix implemented, integration tests running"
```

Removal keeps the branch by default. `--force` allows Git to remove a dirty worktree and can discard local changes. `--delete-branch` force-deletes the local branch after removing the worktree. Check `branch_deleted` and any warnings in the result when requesting branch deletion.

## Launch an agent in an existing worktree

```sh
krill --json agent launch --agent codex --worktree id:17 --prompt "Investigate the search regression"
```

`--worktree <selector>` runs the agent from the selected worktree root and is mutually exclusive with `--cwd`. Both this form and `worktree create --agent` pre-set trust for that path before launching. For Claude, Krill updates the project entry in an existing `~/.claude.json` and leaves an absent file alone. For Codex, Krill adds a trusted project entry in its private `CODEX_HOME/config.toml` if the project has no entry. Use worktree agent launch only for a repository you intend the agent to trust.
