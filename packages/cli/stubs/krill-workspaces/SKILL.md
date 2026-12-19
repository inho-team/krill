---
name: krill-workspaces
description: 'Look up the devices, worktrees and agent sessions connected to krill through the krill CLI. Use when the user asks which agents are running or need attention, what is happening on another device or worktree, or which krill worktree you are in. Read only: it cannot message agents, read terminals or create worktrees.'
---

# krill workspaces

Before running any other `krill` command, load the guide that matches the installed krill app and follow it:

```bash
krill skills get krill-workspaces
```

If `krill` is not found, or it does not know this guide, tell the user that the krill command is not installed or is out of date. Skip the lookup but continue the work itself if it does not depend on the answer. Do not guess commands or look for krill's files yourself.
