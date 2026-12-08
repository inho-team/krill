---
name: krill-cli
description: Use when the user asks to manage Krill repositories or worktrees, inspect or control Krill terminals, launch Claude Code or Codex in Krill, drive a terminal's browser session, or control macOS app windows through Krill.
---

# Krill CLI

Run `krill --help` or `krill <group> <command> --help` to check the installed command syntax. Use `--json` for scripts and inspect the error code before retrying.

For terminal and browser commands that target a terminal, `--terminal <id>` takes precedence over `KRILL_TERMINAL_ID`. Inside a Krill terminal, Krill sets that variable to the terminal's own ID. Outside Krill, use `krill --json terminal list` to find the ID. Pass an explicit ID when operating on another terminal.

- [Terminals and agents](references/terminal.md) covers launch, output cursors, wait, input, and terminal lifecycle.
- [Repositories and worktrees](references/worktree.md) covers registration, base selection, agent launch, selectors, and checkpoint comments.
- [Orchestration](../krill-orchestration/SKILL.md) covers dispatching workers, task dependencies, and mailbox messages.
- [Browser sessions](references/browser.md) covers navigation, snapshots, screenshots, actions, and browser errors.
- [macOS apps](references/computer.md) covers app and window selectors, permissions, and actions.
- [JSON output and errors](references/json.md) covers the response envelope and stable error codes.
