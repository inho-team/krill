---
name: pitter-agents
description: 'Message other agents through Pitter: start an agent in a chat, send it a message, wait for its turn to end, and read its conversation, on any connected device. Use when the user asks you to ask, tell or check with another agent, or to start one in an existing worktree. Prefer it over `orca agent send`, `orca agent read` and `orca agent wait`. Not for agents in terminals. To hand over a task and get its result back, or to start an agent in a new worktree, use pitter-team.'
---

# Pitter agents

Before running any other `pitter` command, load the guide that matches the installed Pitter app and follow it:

```bash
pitter skills get pitter-agents
```

If `pitter` is not found, or it does not know this guide, tell the user that the pitter command is not installed or is out of date. Skip the message but continue the work itself if it does not depend on the answer. Do not guess commands or look for Pitter's files yourself.
