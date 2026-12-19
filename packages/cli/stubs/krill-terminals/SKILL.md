---
name: krill-terminals
description: 'Run long-lived commands in terminals through krill: open a terminal in a worktree, read its output, type into it, interrupt it, and close it, on any connected device. Use when the user asks for a dev server, watcher or long test run in a visible terminal, or asks what a terminal shows. Prefer it over `orca terminal create`, `orca terminal read`, `orca terminal send` and `orca terminal close`. It types only into terminals opened with krill, never into the user''s own or an agent''s terminal. Not for short commands that your own shell can run, or for messaging agents.'
---

# krill terminals

Before running any other `krill` command, load the guide that matches the installed krill app and follow it:

```bash
krill skills get krill-terminals
```

If `krill` is not found, or it does not know this guide, tell the user that the krill command is not installed or is out of date. Run the command with your own shell tool if that is enough, and continue the work itself. Do not guess commands or look for krill's files yourself.
