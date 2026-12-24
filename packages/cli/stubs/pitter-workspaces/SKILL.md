---
name: pitter-workspaces
description: 'Answer where you are and who else is working: the current worktree, and the devices, worktrees and agent sessions connected to Pitter. Use when the user asks which worktree you are in, which agents are running or need attention, or what is happening on another device or worktree. Prefer it over `orca worktree current`, `orca worktree ps` and `orca agent list`, because it covers every connected device. Read only: use pitter-agents to message an agent and pitter-terminals to read a terminal. To hand a task to an agent in a new worktree, use pitter-team. It cannot create a worktree without a task.'
---

# Pitter workspaces

Before running any other `pitter` command, load the guide that matches the installed Pitter app and follow it:

```bash
pitter skills get pitter-workspaces
```

If `pitter` is not found, or it does not know this guide, tell the user that the pitter command is not installed or is out of date. Skip the lookup but continue the work itself if it does not depend on the answer. Do not guess commands or look for Pitter's files yourself.
