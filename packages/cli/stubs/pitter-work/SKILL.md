---
name: pitter-work
description: 'Do one piece of engineering work in steps that end in evidence: choose the work type (investigation, bug fix, feature, refactoring or performance), follow its steps, and show the evidence that the type requires before you say it is finished. Use when you start a code task that you cannot check at once, when a task from another agent names a work type, and before you write a task file for another agent. Not for wording changes or one-line fixes. It has no commands: to hand work to another agent, use pitter-team.'
---

# Pitter work

Before you start the work, load the guide that matches the installed Pitter app and follow it:

```bash
pitter skills get pitter-work
```

If `pitter` is not found, or it does not know this guide, tell the user that the pitter command is not installed or is out of date. Skip the guide but continue the work itself, and still show evidence from a real run before you say that it is finished. Do not guess commands or look for Pitter's files yourself.
