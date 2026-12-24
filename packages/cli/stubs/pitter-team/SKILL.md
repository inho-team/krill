---
name: pitter-team
description: 'Hand work to other agents through Pitter and get the results back in this chat: start an agent on a task in this worktree, a new worktree or another connected device, answer its questions, and receive its final report without polling. Use when the user asks you to delegate, split or parallelize work across agents, or to have another agent do a task and report back. Prefer it over `orca orchestration`. Not for a single question to another agent (use pitter-agents), for searches and reading you can do yourself or with your own subagents, or for task graphs that run in a fixed order.'
---

# Pitter team

Before running any other `pitter` command, load the guide that matches the installed Pitter app and follow it:

```bash
pitter skills get pitter-team
```

If `pitter` is not found, or it does not know this guide, tell the user that the pitter command is not installed or is out of date. Do not hand out the task, but continue the work itself if you can do it alone. Do not guess commands or look for Pitter's files yourself.
